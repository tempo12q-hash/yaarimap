const path = require("path");
const fs = require("fs");
const http = require("http");
const crypto = require("crypto");
const express = require("express");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = Number(process.env.PORT) || 3000;
const MAX_ROOM_SIZE = Number(process.env.MAX_ROOM_SIZE) || 20;
const MAX_HISTORY = 2000;
const RETENTION_DAYS = Number(process.env.CHAT_RETENTION_DAYS) || 10;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "chats.json");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "1d" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

const ALLOWED_MIME = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "video/3gpp": ".3gp",
};

// Lightweight zero-dependency binary upload endpoint for photos & videos
app.post("/api/upload", (req, res) => {
  const rawType = String(req.headers["content-type"] || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const ext = ALLOWED_MIME[rawType];
  if (!ext) {
    return res.status(400).json({ ok: false, error: "Sirf photo (JPG/PNG/WEBP/GIF) ya video (MP4/WEBM/MOV) allowed hai." });
  }

  const contentLength = Number(req.headers["content-length"] || 0);
  if (contentLength > MAX_UPLOAD_BYTES) {
    return res.status(413).json({ ok: false, error: "File 20 MB se chhoti honi chahiye." });
  }

  const filename = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${ext}`;
  const filePath = path.join(UPLOAD_DIR, filename);
  const writeStream = fs.createWriteStream(filePath);

  let totalBytes = 0;
  let aborted = false;

  const cleanup = () => {
    if (aborted) return;
    aborted = true;
    writeStream.destroy();
    fs.unlink(filePath, () => {});
  };

  req.on("data", (chunk) => {
    if (aborted) return;
    totalBytes += chunk.length;
    if (totalBytes > MAX_UPLOAD_BYTES) {
      cleanup();
      return res.status(413).json({ ok: false, error: "File 20 MB se chhoti honi chahiye." });
    }
    writeStream.write(chunk);
  });

  req.on("end", () => {
    if (aborted) return;
    writeStream.end(() => {
      if (totalBytes === 0) {
        fs.unlink(filePath, () => {});
        return res.status(400).json({ ok: false, error: "Empty file." });
      }
      const mediaType = rawType.startsWith("video/") ? "video" : "image";
      res.json({
        ok: true,
        url: `/uploads/${filename}`,
        mediaType,
        mimeType: rawType,
        size: totalBytes,
      });
    });
  });

  req.on("error", () => {
    cleanup();
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Upload fail ho gaya." });
    }
  });
});

// In-memory store:
// roomCode -> {
//   members: Map<socketId, Member>,
//   messages: Message[],
//   joinedDeviceIds: Set<string>,
//   activeCall: { mode: 'audio'|'video', startedBy: string, startedByName: string, participants: Map<socketId, { id, name, color, mode }> } | null
// }
const rooms = new Map();

const AVATAR_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#4f46e5",
  "#65a30d",
  "#ea580c",
];

function sanitizeRoomCode(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "")
    .slice(0, 16);
}

function sanitizeName(raw) {
  return String(raw || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 24);
}

function sanitizeDeviceId(raw) {
  return String(raw || "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);
}

function sanitizeColor(raw, fallbackIndex = 0) {
  const val = String(raw || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(val)) return val;
  return AVATAR_COLORS[fallbackIndex % AVATAR_COLORS.length];
}

// Persistent 10-day chat storage (Group + Private DMs)
let saveTimer = null;

function pruneExpiredMessages(list, cutoff) {
  return list.filter((m) => (m && typeof m.timestamp === "number" ? m.timestamp >= cutoff : true));
}

function pruneExpiredUploads(cutoff) {
  try {
    const files = fs.readdirSync(UPLOAD_DIR);
    for (const file of files) {
      const fullPath = path.join(UPLOAD_DIR, file);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile() && stat.mtimeMs < cutoff) {
          fs.unlinkSync(fullPath);
        }
      } catch {}
    }
  } catch {}
}

function pruneAllRooms() {
  const cutoff = Date.now() - RETENTION_MS;
  for (const [code, room] of rooms.entries()) {
    room.messages = pruneExpiredMessages(room.messages, cutoff);
    for (const [key, list] of room.dmMessages.entries()) {
      const filtered = pruneExpiredMessages(list, cutoff);
      if (filtered.length === 0) room.dmMessages.delete(key);
      else room.dmMessages.set(key, filtered);
    }
    if (
      room.members.size === 0 &&
      room.messages.length === 0 &&
      room.dmMessages.size === 0
    ) {
      rooms.delete(code);
    }
  }
  pruneExpiredUploads(cutoff);
}

function savePersistedRoomsNow() {
  try {
    pruneAllRooms();
    const payload = {};
    for (const [code, room] of rooms.entries()) {
      if (room.messages.length === 0 && room.dmMessages.size === 0) continue;
      payload[code] = {
        messages: room.messages,
        dmMessages: Object.fromEntries(room.dmMessages.entries()),
        joinedDeviceIds: Array.from(room.joinedDeviceIds),
      };
    }
    const tmpFile = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(payload), "utf8");
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    console.error("Failed to save chat history:", err.message);
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    savePersistedRoomsNow();
  }, 800);
}

function loadPersistedRooms() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const cutoff = Date.now() - RETENTION_MS;
    let loadedCount = 0;

    for (const [code, data] of Object.entries(parsed || {})) {
      const messages = pruneExpiredMessages(
        Array.isArray(data?.messages) ? data.messages : [],
        cutoff
      );
      const dmMessages = new Map();
      for (const [key, list] of Object.entries(data?.dmMessages || {})) {
        const filtered = pruneExpiredMessages(Array.isArray(list) ? list : [], cutoff);
        if (filtered.length > 0) dmMessages.set(key, filtered);
      }
      if (messages.length === 0 && dmMessages.size === 0) continue;
      rooms.set(code, {
        members: new Map(),
        messages,
        dmMessages,
        joinedDeviceIds: new Set(
          Array.isArray(data?.joinedDeviceIds) ? data.joinedDeviceIds : []
        ),
        activeCall: null,
      });
      loadedCount++;
    }
    console.log(`Loaded ${loadedCount} room(s) with ${RETENTION_DAYS}-day chat retention.`);
  } catch (err) {
    console.error("Failed to load chat history:", err.message);
  }
}

function getOrCreateRoom(code) {
  if (!rooms.has(code)) {
    rooms.set(code, {
      members: new Map(),
      messages: [],
      dmMessages: new Map(),
      joinedDeviceIds: new Set(),
      activeCall: null,
    });
  }
  return rooms.get(code);
}

function getDmKey(a, b) {
  return [String(a || ""), String(b || "")].sort().join("::");
}

function pushDmMessage(room, key, msg) {
  if (!room.dmMessages.has(key)) {
    room.dmMessages.set(key, []);
  }
  const list = room.dmMessages.get(key);
  list.push(msg);
  if (list.length > MAX_HISTORY) {
    list.splice(0, list.length - MAX_HISTORY);
  }
  scheduleSave();
}

function findMemberByDeviceId(room, targetDeviceId) {
  for (const m of room.members.values()) {
    if (m.deviceId === targetDeviceId) return m;
  }
  return null;
}

function pushMessage(room, msg) {
  room.messages.push(msg);
  if (room.messages.length > MAX_HISTORY) {
    room.messages.splice(0, room.messages.length - MAX_HISTORY);
  }
  scheduleSave();
}

function serializeMembers(room) {
  return Array.from(room.members.values()).map((m) => ({
    id: m.id,
    deviceId: m.deviceId,
    name: m.name,
    color: m.color,
    sharingLocation: Boolean(m.location),
    location: m.location || null,
    joinedAt: m.joinedAt,
  }));
}

function serializeCall(room) {
  if (!room || !room.activeCall) return null;
  return {
    mode: room.activeCall.mode,
    startedBy: room.activeCall.startedBy,
    startedByName: room.activeCall.startedByName,
    participants: Array.from(room.activeCall.participants.values()),
  };
}

function cleanupRoomIfEmpty(code) {
  const room = rooms.get(code);
  if (
    room &&
    room.members.size === 0 &&
    room.messages.length === 0 &&
    room.dmMessages.size === 0
  ) {
    rooms.delete(code);
  }
}

function isValidCoords(lat, lng) {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

io.on("connection", (socket) => {
  let currentRoomCode = null;

  socket.on("room:join", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const roomCode = sanitizeRoomCode(payload.roomCode);
    const name = sanitizeName(payload.name);
    const deviceId = sanitizeDeviceId(payload.deviceId);
    const isSilentRejoin = Boolean(payload.silent);

    if (roomCode.length < 3) {
      return respond({ ok: false, error: "Room code kam se kam 3 characters ka hona chahiye." });
    }
    if (!name) {
      return respond({ ok: false, error: "Apna naam likhein." });
    }

    if (currentRoomCode && currentRoomCode !== roomCode) {
      leaveCurrentRoom(false);
    }

    const room = getOrCreateRoom(roomCode);

    if (!room.members.has(socket.id) && room.members.size >= MAX_ROOM_SIZE) {
      return respond({
        ok: false,
        error: `Yeh room full hai (max ${MAX_ROOM_SIZE} friends).`,
      });
    }

    const color = sanitizeColor(payload.color, room.members.size);
    const member = {
      id: socket.id,
      deviceId: deviceId || socket.id,
      name,
      color,
      location: null,
      joinedAt: Date.now(),
    };

    const alreadyJoinedBefore =
      isSilentRejoin || (deviceId && room.joinedDeviceIds.has(deviceId));

    room.members.set(socket.id, member);
    if (deviceId) {
      room.joinedDeviceIds.add(deviceId);
    }
    currentRoomCode = roomCode;
    socket.join(roomCode);

    // Only emit the "joined" system message the FIRST time this user joins the room
    if (!alreadyJoinedBefore) {
      const joinNotice = {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: "system",
        text: `${name} room mein join hue`,
        timestamp: Date.now(),
      };
      pushMessage(room, joinNotice);
      socket.to(roomCode).emit("chat:message", joinNotice);
    }

    io.to(roomCode).emit("room:members", {
      roomCode,
      maxSize: MAX_ROOM_SIZE,
      members: serializeMembers(room),
    });

    respond({
      ok: true,
      selfId: socket.id,
      roomCode,
      maxSize: MAX_ROOM_SIZE,
      members: serializeMembers(room),
      messages: room.messages,
      activeCall: serializeCall(room),
      self: {
        id: member.id,
        name: member.name,
        color: member.color,
      },
    });
  });

  socket.on("chat:send", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const text = String(payload.text || "").trim().slice(0, 1000);
    if (!text) return respond({ ok: false, error: "Message khali hai." });

    const message = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "text",
      senderId: member.id,
      senderName: member.name,
      senderColor: member.color,
      text,
      timestamp: Date.now(),
    };

    pushMessage(room, message);
    io.to(currentRoomCode).emit("chat:message", message);
    respond({ ok: true, id: message.id });
  });

  socket.on("chat:send-media", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const url = String(payload.url || "");
    const mediaType = payload.mediaType === "video" ? "video" : "image";
    const caption = String(payload.caption || "").trim().slice(0, 300);

    if (!/^\/uploads\/[a-zA-Z0-9._-]+$/.test(url)) {
      return respond({ ok: false, error: "Invalid media URL." });
    }

    const message = {
      id: `med-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "media",
      mediaType,
      url,
      caption,
      senderId: member.id,
      senderName: member.name,
      senderColor: member.color,
      timestamp: Date.now(),
    };

    pushMessage(room, message);
    io.to(currentRoomCode).emit("chat:message", message);
    respond({ ok: true, id: message.id });
  });

  socket.on("chat:share-location-pin", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    const accuracy = Number.isFinite(Number(payload.accuracy))
      ? Math.round(Number(payload.accuracy))
      : null;

    if (!isValidCoords(lat, lng)) {
      return respond({ ok: false, error: "Valid location nahi mili." });
    }

    const message = {
      id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "location",
      senderId: member.id,
      senderName: member.name,
      senderColor: member.color,
      lat,
      lng,
      accuracy,
      text: "Apni current location share ki",
      timestamp: Date.now(),
    };

    pushMessage(room, message);
    io.to(currentRoomCode).emit("chat:message", message);
    respond({ ok: true });
  });

  // ===== 1-ON-1 PRIVATE CHAT (WhatsApp style DM) =====
  socket.on("dm:open", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const targetDeviceId = sanitizeDeviceId(payload.peerDeviceId);
    if (!targetDeviceId || targetDeviceId === member.deviceId) {
      return respond({ ok: false, error: "Invalid friend." });
    }

    const key = getDmKey(member.deviceId, targetDeviceId);
    const history = room.dmMessages.get(key) || [];
    respond({ ok: true, peerDeviceId: targetDeviceId, messages: history });
  });

  socket.on("dm:send", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const targetDeviceId = sanitizeDeviceId(payload.peerDeviceId);
    if (!targetDeviceId || targetDeviceId === member.deviceId) {
      return respond({ ok: false, error: "Invalid friend." });
    }

    const text = String(payload.text || "").trim().slice(0, 1000);
    if (!text) return respond({ ok: false, error: "Message khali hai." });

    const key = getDmKey(member.deviceId, targetDeviceId);
    const message = {
      id: `dm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "text",
      isDm: true,
      senderId: member.id,
      senderDeviceId: member.deviceId,
      senderName: member.name,
      senderColor: member.color,
      recipientDeviceId: targetDeviceId,
      text,
      timestamp: Date.now(),
    };

    pushDmMessage(room, key, message);
    socket.emit("dm:message", message);
    const targetMember = findMemberByDeviceId(room, targetDeviceId);
    if (targetMember && targetMember.id !== socket.id) {
      io.to(targetMember.id).emit("dm:message", message);
    }
    respond({ ok: true, id: message.id });
  });

  socket.on("dm:send-media", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const targetDeviceId = sanitizeDeviceId(payload.peerDeviceId);
    const url = String(payload.url || "");
    const mediaType = payload.mediaType === "video" ? "video" : "image";
    const caption = String(payload.caption || "").trim().slice(0, 300);

    if (!targetDeviceId || targetDeviceId === member.deviceId) {
      return respond({ ok: false, error: "Invalid friend." });
    }
    if (!/^\/uploads\/[a-zA-Z0-9._-]+$/.test(url)) {
      return respond({ ok: false, error: "Invalid media URL." });
    }

    const key = getDmKey(member.deviceId, targetDeviceId);
    const message = {
      id: `dmm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "media",
      mediaType,
      url,
      caption,
      isDm: true,
      senderId: member.id,
      senderDeviceId: member.deviceId,
      senderName: member.name,
      senderColor: member.color,
      recipientDeviceId: targetDeviceId,
      timestamp: Date.now(),
    };

    pushDmMessage(room, key, message);
    socket.emit("dm:message", message);
    const targetMember = findMemberByDeviceId(room, targetDeviceId);
    if (targetMember && targetMember.id !== socket.id) {
      io.to(targetMember.id).emit("dm:message", message);
    }
    respond({ ok: true, id: message.id });
  });

  socket.on("dm:share-location-pin", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const targetDeviceId = sanitizeDeviceId(payload.peerDeviceId);
    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    const accuracy = Number.isFinite(Number(payload.accuracy))
      ? Math.round(Number(payload.accuracy))
      : null;

    if (!targetDeviceId || targetDeviceId === member.deviceId) {
      return respond({ ok: false, error: "Invalid friend." });
    }
    if (!isValidCoords(lat, lng)) {
      return respond({ ok: false, error: "Valid location nahi mili." });
    }

    const key = getDmKey(member.deviceId, targetDeviceId);
    const message = {
      id: `dml-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "location",
      isDm: true,
      senderId: member.id,
      senderDeviceId: member.deviceId,
      senderName: member.name,
      senderColor: member.color,
      recipientDeviceId: targetDeviceId,
      lat,
      lng,
      accuracy,
      text: "Apni current location share ki",
      timestamp: Date.now(),
    };

    pushDmMessage(room, key, message);
    socket.emit("dm:message", message);
    const targetMember = findMemberByDeviceId(room, targetDeviceId);
    if (targetMember && targetMember.id !== socket.id) {
      io.to(targetMember.id).emit("dm:message", message);
    }
    respond({ ok: true });
  });

  socket.on("chat:typing", (isTyping) => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!member) return;

    socket.to(currentRoomCode).emit("chat:typing", {
      id: member.id,
      name: member.name,
      isTyping: Boolean(isTyping),
    });
  });

  socket.on("location:update", (payload = {}) => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return;

    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    if (!isValidCoords(lat, lng)) return;

    const accuracy = Number.isFinite(Number(payload.accuracy))
      ? Math.round(Number(payload.accuracy))
      : null;

    const wasSharing = Boolean(member.location);
    member.location = {
      lat,
      lng,
      accuracy,
      updatedAt: Date.now(),
    };

    io.to(currentRoomCode).emit("room:members", {
      roomCode: currentRoomCode,
      maxSize: MAX_ROOM_SIZE,
      members: serializeMembers(room),
    });

    if (!wasSharing) {
      const notice = {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: "system",
        text: `${member.name} ne live location ON ki`,
        timestamp: Date.now(),
      };
      pushMessage(room, notice);
      io.to(currentRoomCode).emit("chat:message", notice);
    }
  });

  socket.on("location:stop", () => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member || !member.location) return;

    member.location = null;
    io.to(currentRoomCode).emit("room:members", {
      roomCode: currentRoomCode,
      maxSize: MAX_ROOM_SIZE,
      members: serializeMembers(room),
    });

    const notice = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "system",
      text: `${member.name} ne live location OFF ki`,
      timestamp: Date.now(),
    };
    pushMessage(room, notice);
    io.to(currentRoomCode).emit("chat:message", notice);
  });

  // WebRTC Group Audio / Video Call Signaling
  socket.on("call:join", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const mode = payload.mode === "video" ? "video" : "audio";
    const isNewCall = !room.activeCall;

    if (isNewCall) {
      room.activeCall = {
        mode,
        startedBy: member.id,
        startedByName: member.name,
        participants: new Map(),
      };
    }

    const existingPeers = Array.from(room.activeCall.participants.values()).filter(
      (p) => p.id !== socket.id
    );

    room.activeCall.participants.set(socket.id, {
      id: member.id,
      name: member.name,
      color: member.color,
      mode,
    });

    if (isNewCall) {
      const notice = {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: "system",
        text: `${member.name} ne ${mode === "video" ? "Video" : "Audio"} Call shuru ki`,
        timestamp: Date.now(),
      };
      pushMessage(room, notice);
      io.to(currentRoomCode).emit("chat:message", notice);
    }

    io.to(currentRoomCode).emit("call:state", serializeCall(room));
    socket.to(currentRoomCode).emit("call:peer-joined", {
      peer: {
        id: member.id,
        name: member.name,
        color: member.color,
        mode,
      },
    });

    respond({
      ok: true,
      peers: existingPeers,
      call: serializeCall(room),
    });
  });

  socket.on("call:signal", (payload = {}) => {
    if (!currentRoomCode || !payload.to) return;
    const room = rooms.get(currentRoomCode);
    if (!room || !room.members.has(socket.id) || !room.members.has(payload.to)) return;

    io.to(payload.to).emit("call:signal", {
      from: socket.id,
      signal: payload.signal,
    });
  });

  function leaveCall(room, code) {
    if (!room || !room.activeCall || !room.activeCall.participants.has(socket.id)) return;
    room.activeCall.participants.delete(socket.id);
    socket.to(code).emit("call:peer-left", { id: socket.id });

    if (room.activeCall.participants.size === 0) {
      room.activeCall = null;
    }
    io.to(code).emit("call:state", serializeCall(room));
  }

  socket.on("call:leave", () => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    leaveCall(room, currentRoomCode);
  });

  function leaveCurrentRoom(isExplicitLeave = false) {
    if (!currentRoomCode) return;
    const code = currentRoomCode;
    currentRoomCode = null;
    socket.leave(code);

    const room = rooms.get(code);
    if (!room) return;
    const member = room.members.get(socket.id);
    if (!member) return;

    leaveCall(room, code);
    room.members.delete(socket.id);

    if (isExplicitLeave) {
      if (member.deviceId) {
        room.joinedDeviceIds.delete(member.deviceId);
      }
      const leaveNotice = {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: "system",
        text: `${member.name} room se chale gaye`,
        timestamp: Date.now(),
      };
      pushMessage(room, leaveNotice);
      io.to(code).emit("chat:message", leaveNotice);
    }

    io.to(code).emit("chat:typing", { id: member.id, name: member.name, isTyping: false });
    io.to(code).emit("room:members", {
      roomCode: code,
      maxSize: MAX_ROOM_SIZE,
      members: serializeMembers(room),
    });

    cleanupRoomIfEmpty(code);
  }

  socket.on("room:leave", () => {
    leaveCurrentRoom(true);
  });

  socket.on("disconnect", () => {
    leaveCurrentRoom(false);
  });
});

loadPersistedRooms();
setInterval(() => {
  pruneAllRooms();
}, 30 * 60 * 1000).unref();

process.on("SIGTERM", () => {
  savePersistedRoomsNow();
  process.exit(0);
});
process.on("SIGINT", () => {
  savePersistedRoomsNow();
  process.exit(0);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`YaariMap server running on http://localhost:${PORT}`);
});
