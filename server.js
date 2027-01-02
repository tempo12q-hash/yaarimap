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
const MAX_GROUP_SIZE = Number(process.env.MAX_ROOM_SIZE) || 20;
const MAX_HISTORY = 5000;
// Owner-only user directory access (comma-separated 10-digit numbers or OWNER_KEY)
const OWNER_PHONES = new Set(
  String(process.env.OWNER_PHONE || "8955359006")
    .split(",")
    .map((p) => p.replace(/\D/g, "").slice(-10))
    .filter((p) => p.length === 10)
);
const OWNER_KEY = String(process.env.OWNER_KEY || "").trim();

function isOwnerPhone(phone) {
  return Boolean(phone && OWNER_PHONES.has(sanitizePhone(phone)));
}

// ===== REAL SMS OTP CONFIGURATION =====
const FAST2SMS_API_KEY = String(process.env.FAST2SMS_API_KEY || "").trim();
const TWOFACTOR_API_KEY = String(process.env.TWOFACTOR_API_KEY || "").trim();
const TWILIO_ACCOUNT_SID = String(process.env.TWILIO_ACCOUNT_SID || "").trim();
const TWILIO_AUTH_TOKEN = String(process.env.TWILIO_AUTH_TOKEN || "").trim();
const TWILIO_FROM_NUMBER = String(process.env.TWILIO_FROM_NUMBER || "").trim();
const DEMO_OTP_MODE = String(process.env.DEMO_OTP_MODE || "").trim() === "1";

const OTP_EXPIRY_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_PER_WINDOW = 5;
const OTP_WINDOW_MS = 15 * 60 * 1000;

// phone -> { hash, expiresAt, attempts, lastSentAt, history: number[] }
const pendingOtps = new Map();

function hashSecret(val) {
  return crypto.createHash("sha256").update(String(val || "")).digest("hex");
}

function safeEqualHex(a, b) {
  try {
    const bufA = Buffer.from(String(a || ""), "hex");
    const bufB = Buffer.from(String(b || ""), "hex");
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function generateOtpProviderConfigured() {
  return Boolean(
    FAST2SMS_API_KEY ||
      TWOFACTOR_API_KEY ||
      (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_FROM_NUMBER) ||
      DEMO_OTP_MODE
  );
}

async function sendSmsOtp(phone10, otpCode) {
  const message = `Your RAJWADEE verification OTP is ${otpCode}. Do not share this code with anyone.`;

  if (FAST2SMS_API_KEY) {
    const res = await fetch("https://www.fast2sms.com/dev/bulkV2", {
      method: "POST",
      headers: {
        authorization: FAST2SMS_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        route: "q",
        message,
        language: "english",
        numbers: phone10,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.return === false) {
      throw new Error(data.message || "Fast2SMS OTP send failed.");
    }
    return { provider: "fast2sms" };
  }

  if (TWOFACTOR_API_KEY) {
    const url = `https://2factor.in/API/V1/${encodeURIComponent(TWOFACTOR_API_KEY)}/SMS/+91${encodeURIComponent(phone10)}/${encodeURIComponent(otpCode)}`;
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || String(data.Status || "").toLowerCase() !== "success") {
      throw new Error(data.Details || "2Factor OTP send failed.");
    }
    return { provider: "2factor" };
  }

  if (TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_FROM_NUMBER) {
    const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64");
    const body = new URLSearchParams({
      To: `+91${phone10}`,
      From: TWILIO_FROM_NUMBER,
      Body: message,
    });
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(TWILIO_ACCOUNT_SID)}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || "Twilio OTP send failed.");
    }
    return { provider: "twilio" };
  }

  if (DEMO_OTP_MODE) {
    console.log(`[DEMO_OTP_MODE] OTP for ${phone10}: ${otpCode}`);
    return { provider: "demo", demoOtp: otpCode };
  }

  throw new Error("SMS OTP provider set nahi hai. Render Environment mein FAST2SMS_API_KEY, TWOFACTOR_API_KEY, ya TWILIO_* set karein.");
}
// 0 = Keep forever until deleted
const RETENTION_DAYS =
  process.env.CHAT_RETENTION_DAYS !== undefined
    ? Math.max(0, Number(process.env.CHAT_RETENTION_DAYS) || 0)
    : 0;
const RETENTION_MS = RETENTION_DAYS > 0 ? RETENTION_DAYS * 24 * 60 * 60 * 1000 : 0;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "rathore-db.json");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "7d" }));

const DIRECT_APK_URL =
  process.env.DIRECT_APK_URL ||
  "https://github.com/tempo12q-hash/yaarimap/releases/latest/download/RAJWADEE.apk";

app.get("/download", (_req, res) => {
  res.redirect(302, DIRECT_APK_URL);
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    mode: "phone-contacts",
    users: users.size,
    groups: groups.size,
    retentionDays: RETENTION_DAYS,
  });
});

// Owner-only HTTP stats endpoint (requires OWNER_KEY env var for security)
app.get("/api/users", (req, res) => {
  const key = String(req.query.key || "").trim();
  if (!OWNER_KEY || !key || key !== OWNER_KEY) {
    return res.status(403).json({ ok: false, error: "Owner access only (set OWNER_KEY on Render)." });
  }
  const list = serializeAllUsers();
  res.json({ ok: true, count: list.length, users: list });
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
    return res
      .status(400)
      .json({ ok: false, error: "Sirf photo, video ya voice note audio allowed hai." });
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

// ===== IN-MEMORY + PERSISTENT STORE =====
// users: phone -> { phone, name, color, deviceId, contacts: string[], lastSeen, joinedAt }
const users = new Map();
// dms: dmKey -> Message[]
const dms = new Map();
// groups: groupId -> { id, name, members: string[], createdBy, messages: Message[], pinnedMessage, meetupSpot, expenses, createdAt }
const groups = new Map();
// globalMeetupSpot
let globalMeetupSpot = null;
// expenses (global shared list fallback when not inside a group)
let globalExpenses = [];

// Live runtime presence
// socketId -> { id, phone, location, battery }
const onlineSockets = new Map();
// phone -> Set<socketId>
const phoneToSockets = new Map();
// callKey -> { callKey, mode, targetType, targetId, title, startedByPhone, startedByName, participants: Map<socketId, {...}> }
const activeCalls = new Map();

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

function sanitizeName(raw) {
  return String(raw || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 28);
}

function sanitizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 10) return "";
  return digits.slice(-10);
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

function getDmKey(a, b) {
  return [String(a || ""), String(b || "")].sort().join("::");
}

function messagePreview(msg) {
  if (!msg) return "";
  if (msg.deleted) return "Message deleted";
  if (msg.type === "media") {
    return msg.mediaType === "video"
      ? "🎥 Video"
      : msg.mediaType === "audio"
      ? "🎤 Voice note"
      : "📷 Photo";
  }
  if (msg.type === "poll") return `📊 ${msg.question}`;
  if (msg.type === "location") return "📍 Location pin";
  return msg.text || "";
}

// ===== PERSISTENCE =====
let saveTimer = null;

function pruneList(list, cutoff) {
  if (!cutoff) return list;
  return list.filter((m) => (m && typeof m.timestamp === "number" ? m.timestamp >= cutoff : true));
}

function pruneAll() {
  if (!RETENTION_MS) return;
  const cutoff = Date.now() - RETENTION_MS;
  for (const [key, list] of dms.entries()) {
    const filtered = pruneList(list, cutoff);
    if (filtered.length === 0) dms.delete(key);
    else dms.set(key, filtered);
  }
  for (const grp of groups.values()) {
    grp.messages = pruneList(grp.messages || [], cutoff);
  }
  try {
    for (const file of fs.readdirSync(UPLOAD_DIR)) {
      const fullPath = path.join(UPLOAD_DIR, file);
      const stat = fs.statSync(fullPath);
      if (stat.isFile() && stat.mtimeMs < cutoff) fs.unlinkSync(fullPath);
    }
  } catch {}
}

function saveDbNow() {
  try {
    pruneAll();
    const payload = {
      users: Object.fromEntries(users.entries()),
      dms: Object.fromEntries(dms.entries()),
      groups: Object.fromEntries(groups.entries()),
      globalMeetupSpot,
      globalExpenses,
    };
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), "utf8");
    fs.renameSync(tmp, DATA_FILE);
  } catch (err) {
    console.error("Failed to save database:", err.message);
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveDbNow();
  }, 600);
}

function loadDb() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const cutoff = RETENTION_MS ? Date.now() - RETENTION_MS : 0;

    for (const [phone, u] of Object.entries(parsed?.users || {})) {
      if (!u || !phone) continue;
      users.set(phone, {
        phone,
        name: sanitizeName(u.name) || phone,
        color: sanitizeColor(u.color),
        deviceId: sanitizeDeviceId(u.deviceId),
        sessionTokenHash: typeof u.sessionTokenHash === "string" ? u.sessionTokenHash : "",
        contacts: Array.isArray(u.contacts) ? Array.from(new Set(u.contacts.map(sanitizePhone).filter(Boolean))) : [],
        lastSeen: Number(u.lastSeen) || Date.now(),
        joinedAt: Number(u.joinedAt) || Date.now(),
      });
    }
    for (const [key, list] of Object.entries(parsed?.dms || {})) {
      const filtered = pruneList(Array.isArray(list) ? list : [], cutoff);
      if (filtered.length > 0) dms.set(key, filtered);
    }
    for (const [gid, g] of Object.entries(parsed?.groups || {})) {
      if (!g || !gid) continue;
      groups.set(gid, {
        id: gid,
        name: sanitizeName(g.name) || "Group",
        members: Array.isArray(g.members) ? Array.from(new Set(g.members.map(sanitizePhone).filter(Boolean))) : [],
        createdBy: sanitizePhone(g.createdBy),
        messages: pruneList(Array.isArray(g.messages) ? g.messages : [], cutoff),
        pinnedMessage: g.pinnedMessage || null,
        meetupSpot: g.meetupSpot || null,
        expenses: Array.isArray(g.expenses) ? g.expenses : [],
        createdAt: Number(g.createdAt) || Date.now(),
      });
    }
    globalMeetupSpot = parsed?.globalMeetupSpot || null;
    globalExpenses = Array.isArray(parsed?.globalExpenses) ? parsed.globalExpenses : [];

    const label = RETENTION_DAYS > 0 ? `${RETENTION_DAYS}-day` : "permanent (until deleted)";
    console.log(`Loaded ${users.size} user(s), ${groups.size} group(s) [${label} storage].`);
  } catch (err) {
    console.error("Failed to load database:", err.message);
  }
}

// ===== PRESENCE & HELPERS =====
function getLiveStateForPhone(phone) {
  const sids = phoneToSockets.get(phone);
  if (!sids || sids.size === 0) {
    return { online: false, location: null, battery: null };
  }
  let location = null;
  let battery = null;
  for (const sid of sids) {
    const info = onlineSockets.get(sid);
    if (!info) continue;
    if (info.location && (!location || info.location.updatedAt > location.updatedAt)) {
      location = info.location;
    }
    if (typeof info.battery === "number") battery = info.battery;
  }
  return { online: true, location, battery };
}

function emitToPhone(phone, event, payload) {
  const sids = phoneToSockets.get(phone);
  if (!sids) return;
  for (const sid of sids) {
    io.to(sid).emit(event, payload);
  }
}

function getRelatedPhones(selfPhone) {
  const self = users.get(selfPhone);
  const set = new Set();
  if (!self) return set;

  // All saved contacts who are registered
  for (const p of self.contacts || []) {
    if (p !== selfPhone && users.has(p)) set.add(p);
  }
  // Anyone who has an existing DM conversation with self
  for (const key of dms.keys()) {
    const [a, b] = key.split("::");
    if (a === selfPhone && b && users.has(b)) set.add(b);
    else if (b === selfPhone && a && users.has(a)) set.add(a);
  }
  // Anyone sharing a group with self
  for (const grp of groups.values()) {
    if (grp.members.includes(selfPhone)) {
      for (const mp of grp.members) {
        if (mp !== selfPhone && users.has(mp)) set.add(mp);
      }
    }
  }
  // Also include anyone who added self to their contacts (WhatsApp-style mutual visibility)
  for (const u of users.values()) {
    if (u.phone !== selfPhone && (u.contacts || []).includes(selfPhone)) {
      set.add(u.phone);
    }
  }
  return set;
}

function serializeUserPublic(phone) {
  const u = users.get(phone);
  if (!u) return null;
  const live = getLiveStateForPhone(phone);
  return {
    phone: u.phone,
    name: u.name,
    color: u.color,
    online: live.online,
    lastSeen: live.online ? Date.now() : u.lastSeen,
    sharingLocation: Boolean(live.location),
    location: live.location || null,
    battery: live.battery,
  };
}

function serializeAllUsers() {
  return Array.from(users.values())
    .map((u) => ({
      ...serializeUserPublic(u.phone),
      joinedAt: u.joinedAt || null,
    }))
    .sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)) || (b.lastSeen || 0) - (a.lastSeen || 0));
}

function serializeContactsFor(selfPhone) {
  const related = getRelatedPhones(selfPhone);
  const list = [];
  for (const p of related) {
    const item = serializeUserPublic(p);
    if (item) list.push(item);
  }
  // Include self for map / UI convenience
  const selfPub = serializeUserPublic(selfPhone);
  if (selfPub) list.unshift(selfPub);
  return list;
}

function serializeDmSummariesFor(selfPhone) {
  const summaries = {};
  for (const [key, list] of dms.entries()) {
    if (!list || list.length === 0) continue;
    const [a, b] = key.split("::");
    if (a !== selfPhone && b !== selfPhone) continue;
    const peerPhone = a === selfPhone ? b : a;
    const last = list[list.length - 1];
    summaries[peerPhone] = {
      text: messagePreview(last),
      timestamp: last.timestamp,
      senderPhone: last.senderPhone || null,
    };
  }
  return summaries;
}

function serializeGroupSummary(grp) {
  const last = grp.messages && grp.messages.length ? grp.messages[grp.messages.length - 1] : null;
  return {
    id: grp.id,
    name: grp.name,
    members: grp.members.map(serializeUserPublic).filter(Boolean),
    memberPhones: grp.members,
    createdBy: grp.createdBy,
    pinnedMessage: grp.pinnedMessage || null,
    meetupSpot: grp.meetupSpot || null,
    expenses: grp.expenses || [],
    lastMessage: last
      ? {
          text: messagePreview(last),
          senderName: last.senderName || "",
          type: last.type,
          timestamp: last.timestamp,
        }
      : null,
    createdAt: grp.createdAt,
  };
}

function serializeGroupsFor(selfPhone) {
  const out = [];
  for (const grp of groups.values()) {
    if (grp.members.includes(selfPhone)) {
      out.push(serializeGroupSummary(grp));
    }
  }
  return out.sort(
    (a, b) => (b.lastMessage?.timestamp || b.createdAt) - (a.lastMessage?.timestamp || a.createdAt)
  );
}

function notifyPresenceUpdate(phone) {
  const selfPub = serializeUserPublic(phone);
  if (!selfPub) return;
  const targets = getRelatedPhones(phone);
  targets.add(phone);
  for (const tp of targets) {
    emitToPhone(tp, "user:presence", selfPub);
  }
}

function pushDmMessage(key, msg) {
  if (!dms.has(key)) dms.set(key, []);
  const list = dms.get(key);
  list.push(msg);
  if (list.length > MAX_HISTORY) list.splice(0, list.length - MAX_HISTORY);
  scheduleSave();
}

function pushGroupMessage(grp, msg) {
  grp.messages.push(msg);
  if (grp.messages.length > MAX_HISTORY) grp.messages.splice(0, grp.messages.length - MAX_HISTORY);
  scheduleSave();
}

function addContactMutual(phoneA, phoneB) {
  if (!phoneA || !phoneB || phoneA === phoneB) return;
  const ua = users.get(phoneA);
  if (ua && !ua.contacts.includes(phoneB)) ua.contacts.push(phoneB);
  const ub = users.get(phoneB);
  if (ub && !ub.contacts.includes(phoneA)) ub.contacts.push(phoneA);
}

function emitGroupUpdate(grp) {
  const summary = serializeGroupSummary(grp);
  for (const mp of grp.members) {
    emitToPhone(mp, "group:updated", summary);
  }
}

function findThreadAndMessage(selfPhone, targetType, targetId, msgId) {
  if (targetType === "group") {
    const grp = groups.get(targetId);
    if (!grp || !grp.members.includes(selfPhone)) return {};
    return {
      grp,
      list: grp.messages,
      msg: grp.messages.find((m) => m.id === msgId) || null,
    };
  }
  const peerPhone = sanitizePhone(targetId);
  if (!peerPhone) return {};
  const key = getDmKey(selfPhone, peerPhone);
  const list = dms.get(key) || [];
  return {
    peerPhone,
    list,
    msg: list.find((m) => m.id === msgId) || null,
  };
}

function emitMessageUpdated(selfPhone, targetType, targetId, msg) {
  const payload = { targetType, targetId, message: msg };
  if (targetType === "group") {
    const grp = groups.get(targetId);
    if (!grp) return;
    for (const mp of grp.members) emitToPhone(mp, "chat:message-updated", payload);
  } else {
    emitToPhone(selfPhone, "chat:message-updated", payload);
    emitToPhone(targetId, "chat:message-updated", { targetType, targetId: selfPhone, message: msg });
  }
}

function serializeCall(call) {
  if (!call) return null;
  return {
    callKey: call.callKey,
    mode: call.mode,
    targetType: call.targetType,
    targetId: call.targetId,
    title: call.title,
    startedByPhone: call.startedByPhone,
    startedByName: call.startedByName,
    participants: Array.from(call.participants.values()),
  };
}

function getCallTargets(call) {
  if (call.targetType === "group") {
    const grp = groups.get(call.targetId);
    return grp ? grp.members : [];
  }
  return call.callKey.replace("dm:", "").split("::");
}

function emitCallState(call, deletedKey = null, targetPhones = null) {
  const phones = targetPhones || (call ? getCallTargets(call) : []);
  const payload = call ? serializeCall(call) : { callKey: deletedKey, ended: true };
  for (const p of phones) emitToPhone(p, "call:state", payload);
}

// ===== SOCKET EVENTS =====
io.on("connection", (socket) => {
  let myPhone = null;

  function requireUser(ack) {
    if (!myPhone || !users.has(myPhone)) {
      if (typeof ack === "function") ack({ ok: false, error: "Pehle apna mobile number register karein." });
      return null;
    }
    return users.get(myPhone);
  }

  // Helper to attach authenticated user to socket & respond with app state
  function completeLoginResponse(user, sessionToken, respond) {
    if (myPhone && myPhone !== user.phone) detachSocket();
    myPhone = user.phone;
    onlineSockets.set(socket.id, { id: socket.id, phone: user.phone, location: null, battery: null });
    if (!phoneToSockets.has(user.phone)) phoneToSockets.set(user.phone, new Set());
    phoneToSockets.get(user.phone).add(socket.id);

    scheduleSave();
    notifyPresenceUpdate(user.phone);

    const allUsersSnapshot = OWNER_PHONES.size > 0 ? serializeAllUsers() : [];
    for (const op of OWNER_PHONES) {
      emitToPhone(op, "users:updated", { count: users.size, users: allUsersSnapshot });
    }

    let relevantCall = null;
    for (const c of activeCalls.values()) {
      if (getCallTargets(c).includes(user.phone)) {
        relevantCall = serializeCall(c);
        break;
      }
    }

    const isOwner = isOwnerPhone(user.phone);
    respond({
      ok: true,
      sessionToken: sessionToken || undefined,
      selfId: socket.id,
      self: { phone: user.phone, name: user.name, color: user.color, isOwner },
      contacts: serializeContactsFor(user.phone),
      allUsers: isOwner ? allUsersSnapshot : [],
      groups: serializeGroupsFor(user.phone),
      dmSummaries: serializeDmSummariesFor(user.phone),
      meetupSpot: globalMeetupSpot,
      expenses: globalExpenses,
      activeCall: relevantCall,
      totalRegisteredUsers: isOwner ? users.size : 0,
    });
  }

  // Step 1: Request 6-digit SMS OTP
  socket.on("auth:request-otp", async (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const phone = sanitizePhone(payload.phone);
    const name = sanitizeName(payload.name);
    if (!phone) return respond({ ok: false, error: "Valid 10-digit mobile number daalein." });
    if (!name) return respond({ ok: false, error: "Apna naam likhein." });
    if (!generateOtpProviderConfigured()) {
      return respond({
        ok: false,
        error: "SMS OTP abhi configure nahi hai. Render Environment mein FAST2SMS_API_KEY, TWOFACTOR_API_KEY, ya TWILIO_* set karein.",
      });
    }

    const now = Date.now();
    const prev = pendingOtps.get(phone);
    if (prev && now - prev.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - prev.lastSentAt)) / 1000);
      return respond({ ok: false, error: `${waitSec} sec baad OTP resend karein.` });
    }
    const history = (prev?.history || []).filter((ts) => now - ts < OTP_WINDOW_MS);
    if (history.length >= OTP_MAX_PER_WINDOW) {
      return respond({ ok: false, error: "Bahut zyada OTP requests. 15 min baad try karein." });
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    try {
      const sent = await sendSmsOtp(phone, otpCode);
      history.push(now);
      pendingOtps.set(phone, {
        hash: hashSecret(`${phone}:${otpCode}`),
        expiresAt: now + OTP_EXPIRY_MS,
        attempts: 0,
        lastSentAt: now,
        history,
      });
      const res = {
        ok: true,
        phone,
        cooldownSec: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
      };
      if (DEMO_OTP_MODE && sent.demoOtp) {
        res.demoOtp = sent.demoOtp;
      }
      respond(res);
    } catch (err) {
      respond({ ok: false, error: err?.message || "OTP bhejne mein error aaya." });
    }
  });

  // Step 2: Verify 6-digit OTP and issue permanent sessionToken
  socket.on("auth:verify-otp", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const phone = sanitizePhone(payload.phone);
    const name = sanitizeName(payload.name);
    const otp = String(payload.otp || "").replace(/\D/g, "");
    const deviceId = sanitizeDeviceId(payload.deviceId) || socket.id;

    if (!phone) return respond({ ok: false, error: "Valid 10-digit mobile number daalein." });
    if (!name) return respond({ ok: false, error: "Apna naam likhein." });
    if (otp.length !== 6) return respond({ ok: false, error: "6-digit OTP daalein." });

    const entry = pendingOtps.get(phone);
    if (!entry) return respond({ ok: false, error: "Pehle OTP mangwayein (ya OTP expire ho gaya)." });
    if (Date.now() > entry.expiresAt) {
      pendingOtps.delete(phone);
      return respond({ ok: false, error: "OTP expire ho gaya. Naya OTP mangwayein." });
    }
    if (entry.attempts >= OTP_MAX_ATTEMPTS) {
      pendingOtps.delete(phone);
      return respond({ ok: false, error: "Bahut galat attempts. Naya OTP mangwayein." });
    }

    entry.attempts++;
    const candidateHash = hashSecret(`${phone}:${otp}`);
    if (!safeEqualHex(candidateHash, entry.hash)) {
      return respond({
        ok: false,
        error: `Galat OTP! (${OTP_MAX_ATTEMPTS - entry.attempts} attempts bache hain)`,
      });
    }

    pendingOtps.delete(phone);
    const sessionToken = crypto.randomBytes(32).toString("hex");
    const sessionTokenHash = hashSecret(sessionToken);

    let user = users.get(phone);
    if (!user) {
      user = {
        phone,
        name,
        color: sanitizeColor(payload.color, users.size),
        deviceId,
        sessionTokenHash,
        contacts: [],
        lastSeen: Date.now(),
        joinedAt: Date.now(),
      };
      users.set(phone, user);
    } else {
      user.name = name;
      user.deviceId = deviceId;
      user.sessionTokenHash = sessionTokenHash;
      if (payload.color) user.color = sanitizeColor(payload.color);
      user.lastSeen = Date.now();
    }

    saveDbNow();
    completeLoginResponse(user, sessionToken, respond);
  });

  // Auto-Login (ONLY allowed with valid OTP-verified sessionToken!)
  socket.on("auth:login", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const phone = sanitizePhone(payload.phone);
    const name = sanitizeName(payload.name);
    const token = String(payload.sessionToken || "").trim();

    if (!phone) return respond({ ok: false, requireOtp: true, error: "Valid 10-digit mobile number daalein." });
    const user = users.get(phone);
    if (!user || !user.sessionTokenHash || !token || !safeEqualHex(hashSecret(token), user.sessionTokenHash)) {
      return respond({ ok: false, requireOtp: true, error: "Security ke liye OTP verify karein." });
    }

    if (name) user.name = name;
    if (payload.color) user.color = sanitizeColor(payload.color);
    user.lastSeen = Date.now();
    completeLoginResponse(user, null, respond);
  });

  // Owner-only: Fetch all registered app users (count + name + phone + online status)
  socket.on("users:list", (_payload, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;
    if (!isOwnerPhone(me.phone)) {
      return respond({ ok: false, error: "Sirf owner dekh sakta hai.", count: 0, users: [] });
    }
    respond({ ok: true, count: users.size, users: serializeAllUsers() });
  });

  // Check & auto-connect phone contacts against ALL registered users on the server
  socket.on("contacts:check", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    const inputList = Array.isArray(payload.contacts) ? payload.contacts.slice(0, 2000) : [];
    const autoConnect = payload.autoConnect !== false;
    const seenPhones = new Set();
    let newlyConnected = false;
    const results = [];

    for (const c of inputList) {
      const normalized = sanitizePhone(c?.phone);
      if (!normalized || normalized === me.phone || seenPhones.has(normalized)) continue;
      seenPhones.add(normalized);

      const matched = users.get(normalized) || null;
      if (matched && autoConnect) {
        if (!me.contacts.includes(matched.phone)) {
          me.contacts.push(matched.phone);
          newlyConnected = true;
        }
        if (!matched.contacts.includes(me.phone)) {
          matched.contacts.push(me.phone);
        }
      }
      results.push({
        name: sanitizeName(c?.name) || matched?.name || normalized || "Contact",
        rawPhone: String(c?.phone || "").trim().slice(0, 24),
        phone: normalized,
        registered: Boolean(matched),
        member: matched ? serializeUserPublic(matched.phone) : null,
      });
    }

    results.sort((a, b) => {
      if (a.registered !== b.registered) return a.registered ? -1 : 1;
      return String(a.name).localeCompare(String(b.name));
    });

    if (newlyConnected) {
      scheduleSave();
      emitToPhone(me.phone, "contacts:updated", serializeContactsFor(me.phone));
      for (const r of results) {
        if (r.registered && r.member) {
          emitToPhone(r.member.phone, "contacts:updated", serializeContactsFor(r.member.phone));
        }
      }
    }

    respond({ ok: true, results, contacts: serializeContactsFor(me.phone) });
  });

  // Return all registered contacts (optional discovery helper)
  socket.on("contacts:refresh", (_payload, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;
    respond({ ok: true, contacts: serializeContactsFor(me.phone), groups: serializeGroupsFor(me.phone) });
  });

  // ===== GROUPS (WhatsApp-style Named Groups) =====
  socket.on("group:create", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    const name = sanitizeName(payload.name);
    if (!name) return respond({ ok: false, error: "Group ka naam likhein." });

    const memberPhones = Array.isArray(payload.memberPhones) ? payload.memberPhones : [];
    const membersSet = new Set([me.phone]);
    for (const p of memberPhones) {
      const sp = sanitizePhone(p);
      if (sp && users.has(sp) && membersSet.size < MAX_GROUP_SIZE) {
        membersSet.add(sp);
      }
    }

    const groupId = `grp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    const grp = {
      id: groupId,
      name,
      members: Array.from(membersSet),
      createdBy: me.phone,
      messages: [
        {
          id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          type: "system",
          text: `${me.name} ne "${name}" group banaya`,
          timestamp: Date.now(),
        },
      ],
      pinnedMessage: null,
      meetupSpot: null,
      expenses: [],
      createdAt: Date.now(),
    };

    groups.set(groupId, grp);
    scheduleSave();
    emitGroupUpdate(grp);
    respond({ ok: true, group: serializeGroupSummary(grp) });
  });

  socket.on("group:add-member", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    const grp = groups.get(payload.groupId);
    if (!grp || !grp.members.includes(me.phone)) return respond({ ok: false, error: "Group nahi mila." });
    if (grp.members.length >= MAX_GROUP_SIZE) {
      return respond({ ok: false, error: `Group full hai (max ${MAX_GROUP_SIZE}).` });
    }

    const targetPhone = sanitizePhone(payload.phone);
    const targetUser = targetPhone ? users.get(targetPhone) : null;
    if (!targetUser) return respond({ ok: false, error: "Yeh number abhi app par register nahi hai." });
    if (grp.members.includes(targetPhone)) return respond({ ok: false, error: "Yeh friend pehle se group mein hai." });

    grp.members.push(targetPhone);
    const notice = {
      id: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: "system",
      text: `${me.name} ne ${targetUser.name} ko group mein add kiya`,
      timestamp: Date.now(),
    };
    pushGroupMessage(grp, notice);
    emitGroupUpdate(grp);
    for (const mp of grp.members) {
      emitToPhone(mp, "chat:message", { targetType: "group", targetId: grp.id, message: notice });
    }
    respond({ ok: true, group: serializeGroupSummary(grp) });
  });

  // ===== OPEN CONVERSATION HISTORY =====
  socket.on("chat:open", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    if (payload.targetType === "group") {
      const grp = groups.get(payload.targetId);
      if (!grp || !grp.members.includes(me.phone)) return respond({ ok: false, error: "Group nahi mila." });
      return respond({
        ok: true,
        targetType: "group",
        targetId: grp.id,
        messages: grp.messages || [],
        pinnedMessage: grp.pinnedMessage || null,
        group: serializeGroupSummary(grp),
      });
    }

    const peerPhone = sanitizePhone(payload.targetId);
    if (!peerPhone || peerPhone === me.phone) return respond({ ok: false, error: "Invalid contact." });
    const key = getDmKey(me.phone, peerPhone);
    return respond({
      ok: true,
      targetType: "dm",
      targetId: peerPhone,
      messages: dms.get(key) || [],
    });
  });

  // ===== SEND MESSAGE (DM OR GROUP) =====
  function handleSendMessage(me, payload, msgObj, respond) {
    // Allow client-generated ID for idempotent retries (prevents duplicate messages)
    const clientId = String(payload.clientId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    if (clientId) msgObj.id = clientId;

    if (payload.targetType === "group") {
      const grp = groups.get(payload.targetId);
      if (!grp || !grp.members.includes(me.phone)) return respond({ ok: false, error: "Group nahi mila." });
      if (!grp.messages.some((m) => m.id === msgObj.id)) {
        pushGroupMessage(grp, msgObj);
        saveDbNow();
        for (const mp of grp.members) {
          emitToPhone(mp, "chat:message", { targetType: "group", targetId: grp.id, message: msgObj });
        }
      }
      return respond({ ok: true, id: msgObj.id, message: msgObj });
    }

    const peerPhone = sanitizePhone(payload.targetId);
    if (!peerPhone || peerPhone === me.phone) return respond({ ok: false, error: "Invalid contact." });

    // Never silently drop a DM even if recipient hasn't re-logged in after a server restart!
    let createdStub = false;
    if (!users.has(peerPhone)) {
      users.set(peerPhone, {
        phone: peerPhone,
        name: sanitizeName(payload.peerName) || peerPhone,
        color: sanitizeColor("", users.size),
        deviceId: "",
        contacts: [me.phone],
        lastSeen: Date.now(),
        joinedAt: Date.now(),
      });
      createdStub = true;
    }

    const key = getDmKey(me.phone, peerPhone);
    const prevLen = (dms.get(key) || []).length;
    const existingList = dms.get(key) || [];
    const alreadyExists = existingList.some((m) => m.id === msgObj.id);

    addContactMutual(me.phone, peerPhone);
    msgObj.recipientPhone = peerPhone;
    if (!alreadyExists) {
      pushDmMessage(key, msgObj);
      saveDbNow();
      emitToPhone(me.phone, "chat:message", { targetType: "dm", targetId: peerPhone, message: msgObj });
      emitToPhone(peerPhone, "chat:message", { targetType: "dm", targetId: me.phone, message: msgObj });
    }
    if (prevLen === 0 || createdStub) {
      emitToPhone(me.phone, "contacts:updated", serializeContactsFor(me.phone));
      emitToPhone(peerPhone, "contacts:updated", serializeContactsFor(peerPhone));
    }
    respond({ ok: true, id: msgObj.id, message: msgObj });
  }

  socket.on("chat:send", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    const text = String(payload.text || "").trim().slice(0, 1500);
    if (!text) return respond({ ok: false, error: "Message khali hai." });

    const message = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "text",
      senderPhone: me.phone,
      senderName: me.name,
      senderColor: me.color,
      text,
      replyTo: sanitizeReply(payload.replyTo),
      reactions: {},
      readBy: [me.phone],
      timestamp: Date.now(),
    };
    handleSendMessage(me, payload, message, respond);
  });

  socket.on("chat:send-media", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    const url = String(payload.url || "");
    if (!/^\/uploads\/[a-zA-Z0-9._-]+$/.test(url)) {
      return respond({ ok: false, error: "Invalid media URL." });
    }
    const mediaType =
      payload.mediaType === "video" ? "video" : payload.mediaType === "audio" ? "audio" : "image";
    const caption = String(payload.caption || "").trim().slice(0, 300);

    const message = {
      id: `med-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "media",
      mediaType,
      url,
      caption,
      senderPhone: me.phone,
      senderName: me.name,
      senderColor: me.color,
      replyTo: sanitizeReply(payload.replyTo),
      reactions: {},
      readBy: [me.phone],
      timestamp: Date.now(),
    };
    handleSendMessage(me, payload, message, respond);
  });

  socket.on("chat:share-location-pin", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    if (!isValidCoords(lat, lng)) return respond({ ok: false, error: "Valid location nahi mili." });

    const message = {
      id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type: "location",
      senderPhone: me.phone,
      senderName: me.name,
      senderColor: me.color,
      lat,
      lng,
      accuracy: Number.isFinite(Number(payload.accuracy)) ? Math.round(Number(payload.accuracy)) : null,
      text: "Apni current location share ki",
      reactions: {},
      readBy: [me.phone],
      timestamp: Date.now(),
    };
    handleSendMessage(me, payload, message, respond);
  });

  socket.on("chat:create-poll", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    if (payload.targetType !== "group") return respond({ ok: false, error: "Poll sirf group mein ban sakta hai." });
    const question = String(payload.question || "").trim().slice(0, 200);
    const options = (Array.isArray(payload.options) ? payload.options : [])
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
      senderPhone: me.phone,
      senderName: me.name,
      senderColor: me.color,
      question,
      options,
      reactions: {},
      timestamp: Date.now(),
    };
    handleSendMessage(me, payload, message, respond);
  });

  socket.on("chat:vote-poll", (payload = {}) => {
    const me = requireUser();
    if (!me) return;
    const grp = groups.get(payload.targetId);
    if (!grp || !grp.members.includes(me.phone)) return;
    const msg = grp.messages.find((m) => m.id === payload.msgId && m.type === "poll");
    if (!msg) return;

    for (const opt of msg.options) {
      opt.votes = (opt.votes || []).filter((p) => p !== me.phone);
      if (opt.id === payload.optionId) opt.votes.push(me.phone);
    }
    scheduleSave();
    emitMessageUpdated(me.phone, "group", grp.id, msg);
  });

  socket.on("chat:react", (payload = {}) => {
    const me = requireUser();
    if (!me) return;
    const emoji = String(payload.emoji || "").slice(0, 8);
    if (!emoji) return;
    const { msg } = findThreadAndMessage(me.phone, payload.targetType, payload.targetId, payload.msgId);
    if (!msg || msg.deleted || msg.type === "system") return;

    msg.reactions = msg.reactions || {};
    const list = Array.isArray(msg.reactions[emoji]) ? msg.reactions[emoji] : [];
    const idx = list.indexOf(me.phone);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(me.phone);
    if (list.length === 0) delete msg.reactions[emoji];
    else msg.reactions[emoji] = list;

    scheduleSave();
    emitMessageUpdated(me.phone, payload.targetType, payload.targetId, msg);
  });

  socket.on("chat:edit", (payload = {}) => {
    const me = requireUser();
    if (!me) return;
    const newText = String(payload.text || "").trim().slice(0, 1500);
    if (!newText) return;
    const { msg } = findThreadAndMessage(me.phone, payload.targetType, payload.targetId, payload.msgId);
    if (!msg || msg.deleted || msg.type !== "text" || msg.senderPhone !== me.phone) return;
    msg.text = newText;
    msg.edited = true;
    scheduleSave();
    emitMessageUpdated(me.phone, payload.targetType, payload.targetId, msg);
  });

  socket.on("chat:delete", (payload = {}) => {
    const me = requireUser();
    if (!me) return;
    const { grp, msg } = findThreadAndMessage(me.phone, payload.targetType, payload.targetId, payload.msgId);
    if (!msg || msg.type === "system" || msg.senderPhone !== me.phone) return;
    msg.deleted = true;
    msg.text = "Yeh message delete kar diya gaya";
    msg.url = null;
    msg.caption = "";
    msg.reactions = {};
    if (grp && grp.pinnedMessage && grp.pinnedMessage.id === msg.id) {
      grp.pinnedMessage = null;
      for (const mp of grp.members) emitToPhone(mp, "group:pinned", { groupId: grp.id, pinned: null });
    }
    scheduleSave();
    emitMessageUpdated(me.phone, payload.targetType, payload.targetId, msg);
  });

  socket.on("chat:pin", (payload = {}) => {
    const me = requireUser();
    if (!me || payload.targetType !== "group") return;
    const grp = groups.get(payload.targetId);
    if (!grp || !grp.members.includes(me.phone)) return;

    if (!payload.msgId) {
      grp.pinnedMessage = null;
    } else {
      const msg = grp.messages.find((m) => m.id === payload.msgId && !m.deleted);
      if (!msg) return;
      grp.pinnedMessage = { id: msg.id, senderName: msg.senderName, text: messagePreview(msg).slice(0, 120) };
    }
    scheduleSave();
    for (const mp of grp.members) emitToPhone(mp, "group:pinned", { groupId: grp.id, pinned: grp.pinnedMessage });
  });

  socket.on("chat:mark-read", (payload = {}) => {
    const me = requireUser();
    if (!me) return;
    const { grp, peerPhone, list } = findThreadAndMessage(me.phone, payload.targetType, payload.targetId, "");
    if (!list) return;

    const updatedIds = [];
    for (let i = list.length - 1; i >= Math.max(0, list.length - 40); i--) {
      const m = list[i];
      if (!m || m.type === "system" || m.senderPhone === me.phone) continue;
      m.readBy = Array.isArray(m.readBy) ? m.readBy : [];
      if (!m.readBy.includes(me.phone)) {
        m.readBy.push(me.phone);
        updatedIds.push(m.id);
      }
    }
    if (updatedIds.length === 0) return;
    scheduleSave();

    if (grp) {
      for (const mp of grp.members) {
        emitToPhone(mp, "chat:read-receipt", {
          targetType: "group",
          targetId: grp.id,
          readerPhone: me.phone,
          msgIds: updatedIds,
        });
      }
    } else if (peerPhone) {
      emitToPhone(peerPhone, "chat:read-receipt", {
        targetType: "dm",
        targetId: me.phone,
        readerPhone: me.phone,
        msgIds: updatedIds,
      });
    }
  });

  socket.on("chat:typing", (payload = {}) => {
    const me = requireUser();
    if (!me) return;
    const isTyping = Boolean(payload.isTyping);
    if (payload.targetType === "group") {
      const grp = groups.get(payload.targetId);
      if (!grp || !grp.members.includes(me.phone)) return;
      for (const mp of grp.members) {
        if (mp !== me.phone) {
          emitToPhone(mp, "chat:typing", { targetType: "group", targetId: grp.id, name: me.name, phone: me.phone, isTyping });
        }
      }
    } else if (payload.targetId) {
      const peerPhone = sanitizePhone(payload.targetId);
      if (peerPhone && peerPhone !== me.phone) {
        emitToPhone(peerPhone, "chat:typing", { targetType: "dm", targetId: me.phone, name: me.name, phone: me.phone, isTyping });
      }
    }
  });

  // ===== LOCATION, BATTERY, MEETUP, EXPENSES =====
  socket.on("location:update", (payload = {}) => {
    const info = onlineSockets.get(socket.id);
    if (!info) return;
    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    if (!isValidCoords(lat, lng)) return;
    const speed =
      typeof payload.speed === "number" && Number.isFinite(payload.speed) && payload.speed >= 0
        ? Math.round(payload.speed * 3.6)
        : null;
    info.location = {
      lat,
      lng,
      accuracy: Number.isFinite(Number(payload.accuracy)) ? Math.round(Number(payload.accuracy)) : null,
      speed,
      updatedAt: Date.now(),
    };
    notifyPresenceUpdate(info.phone);
  });

  socket.on("location:stop", () => {
    const info = onlineSockets.get(socket.id);
    if (!info) return;
    info.location = null;
    notifyPresenceUpdate(info.phone);
  });

  socket.on("member:battery", (payload = {}) => {
    const info = onlineSockets.get(socket.id);
    if (!info) return;
    const level = Number(payload.level);
    if (!Number.isFinite(level) || level < 0 || level > 100) return;
    info.battery = Math.round(level);
    notifyPresenceUpdate(info.phone);
  });

  socket.on("meetup:set", (payload = {}) => {
    const me = requireUser();
    if (!me) return;
    if (payload.clear) globalMeetupSpot = null;
    else {
      const lat = Number(payload.lat);
      const lng = Number(payload.lng);
      if (!isValidCoords(lat, lng)) return;
      globalMeetupSpot = {
        lat,
        lng,
        title: String(payload.title || "Meetup Spot").trim().slice(0, 60) || "Meetup Spot",
        setBy: me.name,
        updatedAt: Date.now(),
      };
    }
    scheduleSave();
    const related = getRelatedPhones(me.phone);
    related.add(me.phone);
    for (const rp of related) emitToPhone(rp, "meetup:updated", globalMeetupSpot);
  });

  socket.on("expense:add", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;
    const title = String(payload.title || "").trim().slice(0, 60);
    const amount = Number(payload.amount);
    if (!title || !Number.isFinite(amount) || amount <= 0) {
      return respond({ ok: false, error: "Sahi naam aur amount daalein." });
    }
    globalExpenses.push({
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      amount: Math.round(amount * 100) / 100,
      paidBy: me.name,
      paidByPhone: me.phone,
      timestamp: Date.now(),
    });
    scheduleSave();
    const related = getRelatedPhones(me.phone);
    related.add(me.phone);
    for (const rp of related) emitToPhone(rp, "expenses:updated", globalExpenses);
    respond({ ok: true });
  });

  socket.on("expense:delete", (payload = {}) => {
    const me = requireUser();
    if (!me) return;
    globalExpenses = globalExpenses.filter((e) => e.id !== payload.id);
    scheduleSave();
    const related = getRelatedPhones(me.phone);
    related.add(me.phone);
    for (const rp of related) emitToPhone(rp, "expenses:updated", globalExpenses);
  });

  // ===== WEBRTC CALLS (1-on-1 DM & Group) =====
  socket.on("call:join", (payload = {}, ack) => {
    const respond = typeof ack === "function" ? ack : () => {};
    const me = requireUser(respond);
    if (!me) return;

    const targetType = payload.targetType === "group" ? "group" : "dm";
    const targetId = targetType === "group" ? String(payload.targetId || "") : sanitizePhone(payload.targetId);
    const mode = payload.mode === "video" ? "video" : "audio";

    let callKey = "";
    let title = "";
    let targetPhones = [];
    if (targetType === "group") {
      const grp = groups.get(targetId);
      if (!grp || !grp.members.includes(me.phone)) return respond({ ok: false, error: "Group nahi mila." });
      callKey = `grp:${grp.id}`;
      title = grp.name;
      targetPhones = grp.members;
    } else {
      if (!targetId || targetId === me.phone || !users.has(targetId)) {
        return respond({ ok: false, error: "Contact app par nahi hai." });
      }
      callKey = `dm:${getDmKey(me.phone, targetId)}`;
      title = users.get(targetId)?.name || targetId;
      targetPhones = [me.phone, targetId];
    }

    let call = activeCalls.get(callKey);
    if (!call) {
      call = {
        callKey,
        mode,
        targetType,
        targetId,
        title,
        startedByPhone: me.phone,
        startedByName: me.name,
        participants: new Map(),
      };
      activeCalls.set(callKey, call);
    }

    const existingPeers = Array.from(call.participants.values()).filter((p) => p.id !== socket.id);
    const selfPeer = { id: socket.id, phone: me.phone, name: me.name, color: me.color, mode };
    call.participants.set(socket.id, selfPeer);

    emitCallState(call, null, targetPhones);
    for (const p of existingPeers) io.to(p.id).emit("call:peer-joined", { callKey, peer: selfPeer });
    respond({ ok: true, callKey, peers: existingPeers, call: serializeCall(call) });
  });

  socket.on("call:signal", (payload = {}) => {
    if (!payload.to || !onlineSockets.has(payload.to)) return;
    io.to(payload.to).emit("call:signal", { from: socket.id, signal: payload.signal });
  });

  function leaveAllCalls() {
    for (const [key, call] of activeCalls.entries()) {
      if (!call.participants.has(socket.id)) continue;
      const targets = getCallTargets(call);
      call.participants.delete(socket.id);
      for (const p of call.participants.values()) io.to(p.id).emit("call:peer-left", { id: socket.id });
      if (call.participants.size === 0) {
        activeCalls.delete(key);
        emitCallState(null, key, targets);
      } else {
        emitCallState(call, null, targets);
      }
    }
  }

  socket.on("call:leave", leaveAllCalls);

  function detachSocket() {
    leaveAllCalls();
    const info = onlineSockets.get(socket.id);
    onlineSockets.delete(socket.id);
    if (!info) return;
    const phone = info.phone;
    const sids = phoneToSockets.get(phone);
    if (sids) {
      sids.delete(socket.id);
      if (sids.size === 0) {
        phoneToSockets.delete(phone);
        const u = users.get(phone);
        if (u) {
          u.lastSeen = Date.now();
          scheduleSave();
        }
      }
    }
    notifyPresenceUpdate(phone);
  }

  socket.on("auth:logout", () => {
    detachSocket();
    myPhone = null;
  });

  socket.on("disconnect", detachSocket);
});

loadDb();
if (RETENTION_MS > 0) setInterval(() => pruneAll(), 60 * 60 * 1000).unref();
process.on("SIGTERM", () => {
  saveDbNow();
  process.exit(0);
});
process.on("SIGINT", () => {
  saveDbNow();
  process.exit(0);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`RAJWADEE server running on http://localhost:${PORT} (phone-contacts mode)`);
});
