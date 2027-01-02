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
const MAX_HISTORY = 5000;
// 0 = Keep forever until deleted (or set e.g. 30 for 30 days)
const RETENTION_DAYS =
  process.env.CHAT_RETENTION_DAYS !== undefined
    ? Math.max(0, Number(process.env.CHAT_RETENTION_DAYS) || 0)
    : 0;
const RETENTION_MS = RETENTION_DAYS > 0 ? RETENTION_DAYS * 24 * 60 * 60 * 1000 : 0;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "chats.json");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, rooms: rooms.size, retentionDays: RETENTION_DAYS });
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
  "audio/webm": ".webm",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/aac": ".aac",
  "audio/wav": ".wav",
};

app.post("/api/upload", (req, res) => {
  const rawType = String(req.headers["content-type"] || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const ext = ALLOWED_MIME[rawType];
  if (!ext) {
    return res.status(400).json({ ok: false, error: "Sirf photo, video ya voice note audio allowed hai." });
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
      const mediaType = rawType.startsWith("video/")
        ? "video"
        : rawType.startsWith("audio/")
        ? "audio"
        : "image";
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

// roomCode -> Room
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

function sanitizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 10) return "";
  // Normalize to last 10 digits for easy matching across +91 / 0 / plain numbers
  return digits.slice(-10);
}

function sanitizeReply(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").slice(0, 64);
  const senderName = sanitizeName(raw.senderName);
  const text = String(raw.text || "").trim().slice(0, 120);
  if (!id || !senderName) return null;
  return { id, senderName, text };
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

// Persistent chat storage (default: keep forever until deleted)
let saveTimer = null;

function pruneExpiredMessages(list, cutoff) {
  if (!cutoff) return list;
  return list.filter((m) => (m && typeof m.timestamp === "number" ? m.timestamp >= cutoff : true));
}

function pruneExpiredUploads(cutoff) {
  if (!cutoff) return;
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
  if (!RETENTION_MS) return;
  const cutoff = Date.now() - RETENTION_MS;
  for (const [code, room] of rooms.entries()) {
    room.messages = pruneExpiredMessages(room.messages, cutoff);
    for (const [key, list] of room.dmMessages.entries()) {
      const filtered = pruneExpiredMessages(list, cutoff);
      if (filtered.length === 0) room.dmMessages.delete(key);
      else room.dmMessages.set(key, filtered);
    }
  }
  pruneExpiredUploads(cutoff);
}

function savePersistedRoomsNow() {
  try {
    pruneAllRooms();
    const payload = {};
    for (const [code, room] of rooms.entries()) {
      payload[code] = {
        messages: room.messages,
        dmMessages: Object.fromEntries(room.dmMessages.entries()),
        joinedDeviceIds: Array.from(room.joinedDeviceIds),
        knownMembers: Object.fromEntries(room.knownMembers.entries()),
        pinnedMessage: room.pinnedMessage || null,
        meetupSpot: room.meetupSpot || null,
        expenses: room.expenses || [],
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
  }, 700);
}

function loadPersistedRooms() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const cutoff = RETENTION_MS ? Date.now() - RETENTION_MS : 0;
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
      rooms.set(code, {
        members: new Map(),
        knownMembers: new Map(Object.entries(data?.knownMembers || {})),
        messages,
        dmMessages,
        joinedDeviceIds: new Set(
          Array.isArray(data?.joinedDeviceIds) ? data.joinedDeviceIds : []
        ),
        activeCall: null,
        pinnedMessage: data?.pinnedMessage || null,
        meetupSpot: data?.meetupSpot || null,
        expenses: Array.isArray(data?.expenses) ? data.expenses : [],
      });
      loadedCount++;
    }
    const label = RETENTION_DAYS > 0 ? `${RETENTION_DAYS}-day` : "permanent (until deleted)";
    console.log(`Loaded ${loadedCount} room(s) with ${label} chat storage.`);
  } catch (err) {
    console.error("Failed to load chat history:", err.message);
  }
}

function getOrCreateRoom(code) {
  if (!rooms.has(code)) {
    rooms.set(code, {
      members: new Map(),
      knownMembers: new Map(),
      messages: [],
      dmMessages: new Map(),
      joinedDeviceIds: new Set(),
      activeCall: null,
      pinnedMessage: null,
      meetupSpot: null,
      expenses: [],
    });
  }
  return rooms.get(code);
}

function getDmKey(a, b) {
  return [String(a || ""), String(b || "")].sort().join("::");
}

function pushMessage(room, msg) {
  room.messages.push(msg);
  if (room.messages.length > MAX_HISTORY) {
    room.messages.splice(0, room.messages.length - MAX_HISTORY);
  }
  scheduleSave();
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

function findMessage(room, msgId, peerDeviceId, selfDeviceId) {
  if (peerDeviceId) {
    const key = getDmKey(selfDeviceId, peerDeviceId);
    const list = room.dmMessages.get(key) || [];
    return { list, msg: list.find((m) => m.id === msgId) || null, key };
  }
  return { list: room.messages, msg: room.messages.find((m) => m.id === msgId) || null, key: null };
}

function serializeMembers(room) {
  const onlineByDevice = new Map();
  for (const m of room.members.values()) {
    onlineByDevice.set(m.deviceId, m);
  }

  const out = [];
  for (const m of room.members.values()) {
    out.push({
      id: m.id,
      deviceId: m.deviceId,
      name: m.name,
      color: m.color,
      online: true,
      lastSeen: Date.now(),
      sharingLocation: Boolean(m.location),
      location: m.location || null,
      battery: typeof m.battery === "number" ? m.battery : null,
      joinedAt: m.joinedAt,
    });
  }

  // Also include offline known friends so WhatsApp-style Chats list stays intact
  for (const [devId, info] of room.knownMembers.entries()) {
    if (onlineByDevice.has(devId)) continue;
    out.push({
      id: null,
      deviceId: devId,
      name: info.name,
      color: info.color,
      online: false,
      lastSeen: info.lastSeen || null,
      sharingLocation: false,
      location: null,
      battery: null,
      joinedAt: info.joinedAt || null,
    });
  }

  return out;
}

function serializeDmSummaries(room, selfDeviceId) {
  const summaries = {};
  for (const [key, list] of room.dmMessages.entries()) {
    if (!list || list.length === 0) continue;
    const parts = key.split("::");
    if (parts.length !== 2) continue;
    if (parts[0] !== selfDeviceId && parts[1] !== selfDeviceId) continue;
    const peerDeviceId = parts[0] === selfDeviceId ? parts[1] : parts[0];
    const last = list[list.length - 1];
    summaries[peerDeviceId] = {
      text:
        last.deleted
          ? "Message deleted"
          : last.type === "media"
          ? last.mediaType === "video"
            ? "Video"
            : last.mediaType === "audio"
            ? "Voice note"
            : "Photo"
          : last.type === "location"
          ? "Location pin"
          : last.text || "",
      timestamp: last.timestamp,
      senderDeviceId: last.senderDeviceId || null,
    };
  }
  return summaries;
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

function emitMembers(roomCode, room) {
  io.to(roomCode).emit("room:members", {
    roomCode,
    maxSize: MAX_ROOM_SIZE,
    members: serializeMembers(room),
  });
}

function emitToDmParticipants(room, senderMember, targetDeviceId, event, payload) {
  io.to(senderMember.id).emit(event, payload);
  const targetMember = findMemberByDeviceId(room, targetDeviceId);
  if (targetMember && targetMember.id !== senderMember.id) {
    io.to(targetMember.id).emit(event, payload);
  }
}

io.on("connection", (socket) => {
  let currentRoomCode = null;

  socket.on("room:join", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const roomCode = sanitizeRoomCode(payload.roomCode);
    const name = sanitizeName(payload.name);
    const deviceId = sanitizeDeviceId(payload.deviceId) || socket.id;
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
    const existingOnline = findMemberByDeviceId(room, deviceId);
    if (!existingOnline && room.members.size >= MAX_ROOM_SIZE) {
      return respond({
        ok: false,
        error: `Yeh room full hai (max ${MAX_ROOM_SIZE} friends).`,
      });
    }

    const color = sanitizeColor(payload.color, room.knownMembers.size);
    const phone = sanitizePhone(payload.phone);
    const member = {
      id: socket.id,
      deviceId,
      name,
      color,
      phone,
      location: existingOnline?.location || null,
      battery: existingOnline?.battery ?? null,
      joinedAt: Date.now(),
    };

    const alreadyJoinedBefore = isSilentRejoin || room.joinedDeviceIds.has(deviceId);

    room.members.set(socket.id, member);
    room.joinedDeviceIds.add(deviceId);
    const prevKnown = room.knownMembers.get(deviceId);
    room.knownMembers.set(deviceId, {
      name,
      color,
      phone: phone || prevKnown?.phone || "",
      lastSeen: Date.now(),
      joinedAt: prevKnown?.joinedAt || Date.now(),
    });
    currentRoomCode = roomCode;
    socket.join(roomCode);

    if (!alreadyJoinedBefore) {
      const joinNotice = {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: "system",
        text: `${name} room mein join hue`,
        timestamp: Date.now(),
      };
      pushMessage(room, joinNotice);
      socket.to(roomCode).emit("chat:message", joinNotice);
    } else {
      scheduleSave();
    }

    emitMembers(roomCode, room);

    respond({
      ok: true,
      selfId: socket.id,
      deviceId,
      roomCode,
      maxSize: MAX_ROOM_SIZE,
      members: serializeMembers(room),
      messages: room.messages,
      dmSummaries: serializeDmSummaries(room, deviceId),
      pinnedMessage: room.pinnedMessage || null,
      meetupSpot: room.meetupSpot || null,
      expenses: room.expenses || [],
      activeCall: serializeCall(room),
      self: { id: member.id, deviceId, name: member.name, color: member.color, phone: member.phone || "" },
    });
  });

  // Update own mobile number
  socket.on("member:set-phone", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false });
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false });

    const phone = sanitizePhone(payload.phone);
    if (!phone) return respond({ ok: false, error: "Valid 10-digit mobile number daalein." });
    member.phone = phone;
    const known = room.knownMembers.get(member.deviceId) || { name: member.name, color: member.color, joinedAt: member.joinedAt };
    known.phone = phone;
    known.lastSeen = Date.now();
    room.knownMembers.set(member.deviceId, known);
    scheduleSave();
    emitMembers(currentRoomCode, room);
    respond({ ok: true, phone });
  });

  // Check which contact phone numbers are registered in this room or any room
  socket.on("contacts:check", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, results: [] });
    const room = rooms.get(currentRoomCode);
    if (!room) return respond({ ok: false, results: [] });

    const phoneMap = new Map();
    for (const [devId, info] of room.knownMembers.entries()) {
      if (info?.phone) {
        phoneMap.set(info.phone, {
          deviceId: devId,
          name: info.name,
          color: info.color,
          inRoom: true,
        });
      }
    }
    for (const m of room.members.values()) {
      if (m.phone) {
        phoneMap.set(m.phone, {
          deviceId: m.deviceId,
          name: m.name,
          color: m.color,
          inRoom: true,
          online: true,
        });
      }
    }

    const inputList = Array.isArray(payload.contacts) ? payload.contacts.slice(0, 100) : [];
    const results = inputList.map((c) => {
      const normalized = sanitizePhone(c?.phone);
      const match = normalized ? phoneMap.get(normalized) : null;
      return {
        name: sanitizeName(c?.name) || normalized || "Contact",
        rawPhone: String(c?.phone || "").trim().slice(0, 24),
        phone: normalized,
        registered: Boolean(match),
        member: match || null,
      };
    });

    respond({ ok: true, results });
  });

  // Group text message
  socket.on("chat:send", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const text = String(payload.text || "").trim().slice(0, 1500);
    if (!text) return respond({ ok: false, error: "Message khali hai." });

    const message = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "text",
      senderId: member.id,
      senderDeviceId: member.deviceId,
      senderName: member.name,
      senderColor: member.color,
      text,
      replyTo: sanitizeReply(payload.replyTo),
      reactions: {},
      readBy: [member.deviceId],
      timestamp: Date.now(),
    };

    pushMessage(room, message);
    io.to(currentRoomCode).emit("chat:message", message);
    respond({ ok: true, id: message.id });
  });

  // Group media (photo / video / voice note audio)
  socket.on("chat:send-media", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const url = String(payload.url || "");
    const mediaType =
      payload.mediaType === "video"
        ? "video"
        : payload.mediaType === "audio"
        ? "audio"
        : "image";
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
      senderDeviceId: member.deviceId,
      senderName: member.name,
      senderColor: member.color,
      replyTo: sanitizeReply(payload.replyTo),
      reactions: {},
      readBy: [member.deviceId],
      timestamp: Date.now(),
    };

    pushMessage(room, message);
    io.to(currentRoomCode).emit("chat:message", message);
    respond({ ok: true, id: message.id });
  });

  // Group Poll
  socket.on("chat:create-poll", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false, error: "Pehle room join karein." });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false, error: "Session expire ho gaya." });

    const question = String(payload.question || "").trim().slice(0, 200);
    const rawOptions = Array.isArray(payload.options) ? payload.options : [];
    const options = rawOptions
      .map((o) => String(o || "").trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 6)
      .map((text, idx) => ({ id: `opt-${idx}`, text, votes: [] }));

    if (!question || options.length < 2) {
      return respond({ ok: false, error: "Sawal aur kam se kam 2 options daalein." });
    }

    const message = {
      id: `poll-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "poll",
      senderId: member.id,
      senderDeviceId: member.deviceId,
      senderName: member.name,
      senderColor: member.color,
      question,
      options,
      reactions: {},
      timestamp: Date.now(),
    };

    pushMessage(room, message);
    io.to(currentRoomCode).emit("chat:message", message);
    respond({ ok: true, id: message.id });
  });

  socket.on("chat:vote-poll", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false });

    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false });

    const msg = room.messages.find((m) => m.id === payload.msgId && m.type === "poll");
    if (!msg) return respond({ ok: false });

    const optId = String(payload.optionId || "");
    let found = false;
    for (const opt of msg.options) {
      opt.votes = (opt.votes || []).filter((id) => id !== member.deviceId);
      if (opt.id === optId) {
        opt.votes.push(member.deviceId);
        found = true;
      }
    }
    if (!found) return respond({ ok: false });

    scheduleSave();
    io.to(currentRoomCode).emit("chat:message-updated", { peerDeviceId: null, message: msg });
    respond({ ok: true });
  });

  // Group location pin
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
      senderDeviceId: member.deviceId,
      senderName: member.name,
      senderColor: member.color,
      lat,
      lng,
      accuracy,
      text: "Apni current location share ki",
      reactions: {},
      readBy: [member.deviceId],
      timestamp: Date.now(),
    };

    pushMessage(room, message);
    io.to(currentRoomCode).emit("chat:message", message);
    respond({ ok: true });
  });

  // Reactions (Group & DM)
  socket.on("chat:react", (payload = {}) => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return;

    const emoji = String(payload.emoji || "").slice(0, 8);
    if (!emoji) return;
    const peerDeviceId = payload.peerDeviceId ? sanitizeDeviceId(payload.peerDeviceId) : null;
    const { msg } = findMessage(room, payload.msgId, peerDeviceId, member.deviceId);
    if (!msg || msg.deleted || msg.type === "system") return;

    msg.reactions = msg.reactions || {};
    const list = Array.isArray(msg.reactions[emoji]) ? msg.reactions[emoji] : [];
    const idx = list.indexOf(member.deviceId);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(member.deviceId);

    if (list.length === 0) delete msg.reactions[emoji];
    else msg.reactions[emoji] = list;

    scheduleSave();
    if (peerDeviceId) {
      emitToDmParticipants(room, member, peerDeviceId, "chat:message-updated", {
        peerDeviceId,
        message: msg,
      });
    } else {
      io.to(currentRoomCode).emit("chat:message-updated", { peerDeviceId: null, message: msg });
    }
  });

  // Edit message (sender only, Group & DM)
  socket.on("chat:edit", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false });
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false });

    const newText = String(payload.text || "").trim().slice(0, 1500);
    if (!newText) return respond({ ok: false, error: "Message khali hai." });
    const peerDeviceId = payload.peerDeviceId ? sanitizeDeviceId(payload.peerDeviceId) : null;
    const { msg } = findMessage(room, payload.msgId, peerDeviceId, member.deviceId);
    if (!msg || msg.deleted || msg.type !== "text") return respond({ ok: false });
    if (msg.senderDeviceId !== member.deviceId) return respond({ ok: false, error: "Sirf apna msg edit karein." });

    msg.text = newText;
    msg.edited = true;
    scheduleSave();
    if (peerDeviceId) {
      emitToDmParticipants(room, member, peerDeviceId, "chat:message-updated", {
        peerDeviceId,
        message: msg,
      });
    } else {
      io.to(currentRoomCode).emit("chat:message-updated", { peerDeviceId: null, message: msg });
    }
    respond({ ok: true });
  });

  // Delete message for everyone (sender only, Group & DM)
  socket.on("chat:delete", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false });
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false });

    const peerDeviceId = payload.peerDeviceId ? sanitizeDeviceId(payload.peerDeviceId) : null;
    const { msg } = findMessage(room, payload.msgId, peerDeviceId, member.deviceId);
    if (!msg || msg.type === "system") return respond({ ok: false });
    if (msg.senderDeviceId !== member.deviceId) return respond({ ok: false, error: "Sirf apna msg delete karein." });

    msg.deleted = true;
    msg.text = "Yeh message delete kar diya gaya";
    msg.url = null;
    msg.caption = "";
    msg.reactions = {};
    if (room.pinnedMessage && room.pinnedMessage.id === msg.id) {
      room.pinnedMessage = null;
      io.to(currentRoomCode).emit("room:pinned", null);
    }
    scheduleSave();
    if (peerDeviceId) {
      emitToDmParticipants(room, member, peerDeviceId, "chat:message-updated", {
        peerDeviceId,
        message: msg,
      });
    } else {
      io.to(currentRoomCode).emit("chat:message-updated", { peerDeviceId: null, message: msg });
    }
    respond({ ok: true });
  });

  // Pin / Unpin message in Group
  socket.on("chat:pin", (payload = {}) => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return;

    if (!payload.msgId) {
      room.pinnedMessage = null;
    } else {
      const msg = room.messages.find((m) => m.id === payload.msgId && !m.deleted);
      if (!msg) return;
      room.pinnedMessage = {
        id: msg.id,
        senderName: msg.senderName,
        text:
          msg.type === "media"
            ? msg.mediaType === "video"
              ? "Video"
              : msg.mediaType === "audio"
              ? "Voice note"
              : "Photo"
            : msg.type === "poll"
            ? `Poll: ${msg.question}`
            : msg.type === "location"
            ? "Location pin"
            : msg.text.slice(0, 120),
      };
    }
    scheduleSave();
    io.to(currentRoomCode).emit("room:pinned", room.pinnedMessage);
  });

  // Read receipt (blue tick)
  socket.on("chat:mark-read", (payload = {}) => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return;

    const peerDeviceId = payload.peerDeviceId ? sanitizeDeviceId(payload.peerDeviceId) : null;
    const list = peerDeviceId
      ? room.dmMessages.get(getDmKey(member.deviceId, peerDeviceId)) || []
      : room.messages;

    let changed = false;
    const updatedIds = [];
    for (let i = list.length - 1; i >= Math.max(0, list.length - 40); i--) {
      const m = list[i];
      if (!m || m.type === "system" || m.senderDeviceId === member.deviceId) continue;
      m.readBy = Array.isArray(m.readBy) ? m.readBy : [];
      if (!m.readBy.includes(member.deviceId)) {
        m.readBy.push(member.deviceId);
        updatedIds.push(m.id);
        changed = true;
      }
    }

    if (changed) {
      scheduleSave();
      if (peerDeviceId) {
        emitToDmParticipants(room, member, peerDeviceId, "chat:read-receipt", {
          peerDeviceId: member.deviceId,
          msgIds: updatedIds,
        });
      } else {
        io.to(currentRoomCode).emit("chat:read-receipt", {
          peerDeviceId: null,
          readerId: member.deviceId,
          msgIds: updatedIds,
        });
      }
    }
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

    const text = String(payload.text || "").trim().slice(0, 1500);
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
      replyTo: sanitizeReply(payload.replyTo),
      reactions: {},
      readBy: [member.deviceId],
      timestamp: Date.now(),
    };

    pushDmMessage(room, key, message);
    emitToDmParticipants(room, member, targetDeviceId, "dm:message", message);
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
    const mediaType =
      payload.mediaType === "video"
        ? "video"
        : payload.mediaType === "audio"
        ? "audio"
        : "image";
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
      replyTo: sanitizeReply(payload.replyTo),
      reactions: {},
      readBy: [member.deviceId],
      timestamp: Date.now(),
    };

    pushDmMessage(room, key, message);
    emitToDmParticipants(room, member, targetDeviceId, "dm:message", message);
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
      reactions: {},
      readBy: [member.deviceId],
      timestamp: Date.now(),
    };

    pushDmMessage(room, key, message);
    emitToDmParticipants(room, member, targetDeviceId, "dm:message", message);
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

  // Battery update
  socket.on("member:battery", (payload = {}) => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return;
    const level = Number(payload.level);
    if (!Number.isFinite(level) || level < 0 || level > 100) return;
    member.battery = Math.round(level);
    emitMembers(currentRoomCode, room);
  });

  // Meetup Spot on Map
  socket.on("meetup:set", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false });
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false });

    if (payload.clear) {
      room.meetupSpot = null;
      scheduleSave();
      io.to(currentRoomCode).emit("meetup:updated", null);
      return respond({ ok: true });
    }

    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    const title = String(payload.title || "Meetup Spot").trim().slice(0, 60);
    if (!isValidCoords(lat, lng)) return respond({ ok: false, error: "Invalid coordinates." });

    room.meetupSpot = {
      lat,
      lng,
      title: title || "Meetup Spot",
      setBy: member.name,
      updatedAt: Date.now(),
    };
    scheduleSave();
    io.to(currentRoomCode).emit("meetup:updated", room.meetupSpot);

    const notice = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "system",
      text: `📍 ${member.name} ne Meetup Spot set kiya: ${room.meetupSpot.title}`,
      timestamp: Date.now(),
    };
    pushMessage(room, notice);
    io.to(currentRoomCode).emit("chat:message", notice);
    respond({ ok: true });
  });

  // Split Bill / Trip Expense Tracker
  socket.on("expense:add", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    if (!currentRoomCode) return respond({ ok: false });
    const room = rooms.get(currentRoomCode);
    const member = room?.members.get(socket.id);
    if (!room || !member) return respond({ ok: false });

    const title = String(payload.title || "").trim().slice(0, 60);
    const amount = Number(payload.amount);
    if (!title || !Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
      return respond({ ok: false, error: "Sahi naam aur amount daalein." });
    }

    room.expenses.push({
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      amount: Math.round(amount * 100) / 100,
      paidBy: member.name,
      paidByDeviceId: member.deviceId,
      timestamp: Date.now(),
    });
    scheduleSave();
    io.to(currentRoomCode).emit("expenses:updated", room.expenses);
    respond({ ok: true });
  });

  socket.on("expense:delete", (payload = {}) => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    room.expenses = (room.expenses || []).filter((e) => e.id !== payload.id);
    scheduleSave();
    io.to(currentRoomCode).emit("expenses:updated", room.expenses);
  });

  // Live Location Updates (with speed)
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
    const speed =
      typeof payload.speed === "number" && Number.isFinite(payload.speed) && payload.speed >= 0
        ? Math.round(payload.speed * 3.6) // m/s -> km/h
        : null;

    const wasSharing = Boolean(member.location);
    member.location = { lat, lng, accuracy, speed, updatedAt: Date.now() };
    emitMembers(currentRoomCode, room);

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
    emitMembers(currentRoomCode, room);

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
      peer: { id: member.id, name: member.name, color: member.color, mode },
    });

    respond({ ok: true, peers: existingPeers, call: serializeCall(room) });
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
    leaveCall(rooms.get(currentRoomCode), currentRoomCode);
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

    const known = room.knownMembers.get(member.deviceId) || {
      name: member.name,
      color: member.color,
      joinedAt: member.joinedAt,
    };
    known.lastSeen = Date.now();
    room.knownMembers.set(member.deviceId, known);

    if (isExplicitLeave) {
      room.joinedDeviceIds.delete(member.deviceId);
      const leaveNotice = {
        id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: "system",
        text: `${member.name} room se chale gaye`,
        timestamp: Date.now(),
      };
      pushMessage(room, leaveNotice);
      io.to(code).emit("chat:message", leaveNotice);
    } else {
      scheduleSave();
    }

    io.to(code).emit("chat:typing", { id: member.id, name: member.name, isTyping: false });
    emitMembers(code, room);
  }

  socket.on("room:leave", () => leaveCurrentRoom(true));
  socket.on("disconnect", () => leaveCurrentRoom(false));
});

loadPersistedRooms();
if (RETENTION_MS > 0) {
  setInterval(() => pruneAllRooms(), 60 * 60 * 1000).unref();
}

process.on("SIGTERM", () => {
  savePersistedRoomsNow();
  process.exit(0);
});
process.on("SIGINT", () => {
  savePersistedRoomsNow();
  process.exit(0);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Rathore / YaariMap server running on http://localhost:${PORT}`);
});
