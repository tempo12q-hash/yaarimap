const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = Number(process.env.PORT) || 3000;
const MAX_ROOM_SIZE = Number(process.env.MAX_ROOM_SIZE) || 10;
const MAX_HISTORY = 200;

app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

// In-memory store: roomCode -> { members: Map<socketId, Member>, messages: Message[] }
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

function sanitizeColor(raw, fallbackIndex = 0) {
  const val = String(raw || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(val)) return val;
  return AVATAR_COLORS[fallbackIndex % AVATAR_COLORS.length];
}

function getOrCreateRoom(code) {
  if (!rooms.has(code)) {
    rooms.set(code, {
      members: new Map(),
      messages: [],
    });
  }
  return rooms.get(code);
}

function pushMessage(room, msg) {
  room.messages.push(msg);
  if (room.messages.length > MAX_HISTORY) {
    room.messages.splice(0, room.messages.length - MAX_HISTORY);
  }
}

function serializeMembers(room) {
  return Array.from(room.members.values()).map((m) => ({
    id: m.id,
    name: m.name,
    color: m.color,
    sharingLocation: Boolean(m.location),
    location: m.location || null,
    joinedAt: m.joinedAt,
  }));
}

function cleanupRoomIfEmpty(code) {
  const room = rooms.get(code);
  if (room && room.members.size === 0) {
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

    if (roomCode.length < 3) {
      return respond({ ok: false, error: "Room code kam se kam 3 characters ka hona chahiye." });
    }
    if (!name) {
      return respond({ ok: false, error: "Apna naam likhein." });
    }

    // Leave previous room if rejoining
    if (currentRoomCode && currentRoomCode !== roomCode) {
      leaveCurrentRoom();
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
      name,
      color,
      location: null,
      joinedAt: Date.now(),
    };

    room.members.set(socket.id, member);
    currentRoomCode = roomCode;
    socket.join(roomCode);

    const joinNotice = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "system",
      text: `${name} room mein join hue`,
      timestamp: Date.now(),
    };
    pushMessage(room, joinNotice);

    socket.to(roomCode).emit("chat:message", joinNotice);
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

  function leaveCurrentRoom() {
    if (!currentRoomCode) return;
    const code = currentRoomCode;
    currentRoomCode = null;
    socket.leave(code);

    const room = rooms.get(code);
    if (!room) return;
    const member = room.members.get(socket.id);
    if (!member) return;

    room.members.delete(socket.id);

    const leaveNotice = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "system",
      text: `${member.name} room se chale gaye`,
      timestamp: Date.now(),
    };
    pushMessage(room, leaveNotice);

    io.to(code).emit("chat:message", leaveNotice);
    io.to(code).emit("chat:typing", { id: member.id, name: member.name, isTyping: false });
    io.to(code).emit("room:members", {
      roomCode: code,
      maxSize: MAX_ROOM_SIZE,
      members: serializeMembers(room),
    });

    cleanupRoomIfEmpty(code);
  }

  socket.on("room:leave", () => {
    leaveCurrentRoom();
  });

  socket.on("disconnect", () => {
    leaveCurrentRoom();
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`YaariMap server running on http://localhost:${PORT}`);
});
