(() => {
  const AVATAR_COLORS = [
    "#2563eb", "#059669", "#d97706", "#dc2626", "#7c3aed",
    "#db2777", "#0891b2", "#4f46e5", "#65a30d", "#ea580c",
  ];

  const RTC_CONFIG = {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ],
  };

  function getOrCreateDeviceId() {
    let id = localStorage.getItem("yaarimap_device_id");
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem("yaarimap_device_id", id);
    }
    return id;
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }

  // State
  const state = {
    deviceId: getOrCreateDeviceId(),
    selfId: null,
    self: null,
    roomCode: "",
    maxSize: 20,
    members: [],
    groupMessages: [],
    dmMessagesCache: new Map(), // peerDeviceId -> msg[]
    dmSummaries: {}, // peerDeviceId -> { text, timestamp, senderDeviceId }
    activeDmPeer: null, // null = Group Chat, else { deviceId, name, color }
    unreadGroup: 0,
    unreadDms: new Map(),
    pinnedMessage: null,
    meetupSpot: null,
    expenses: [],
    starredIds: new Set(loadJson("yaarimap_starred", [])),
    replyTo: null,
    editingMsg: null,
    actionTargetMsg: null,
    searchQuery: "",
    chatsSearchQuery: "",
    selectedColor: AVATAR_COLORS[0],
    sharingLocation: false,
    locationTimerId: null,
    watchId: null,
    lastCoords: null,
    typingUsers: new Map(),
    typingTimer: null,
    deferredInstallPrompt: null,
    activeTab: "chats",
    map: null,
    normalLayer: null,
    satLayer: null,
    isSatellite: false,
    meetupMarker: null,
    tempPinMarker: null,
    markers: new Map(),
    hasAutoFitted: false,
    soundEnabled: localStorage.getItem("yaarimap_sound") !== "0",
    // Calls
    activeCallState: null,
    ignoredCallKey: "",
    ringInterval: null,
    inCall: false,
    callMode: "audio",
    facingMode: "user",
    localStream: null,
    micMuted: false,
    camEnabled: false,
    peers: new Map(),
    // Media & voice
    isUploading: false,
    mediaRecorder: null,
    voiceChunks: [],
    isRecordingVoice: false,
  };

  // DOM helper
  const $ = (id) => document.getElementById(id);
  const el = {
    toast: $("toast"),
    lockScreen: $("lock-screen"),
    lockPinInput: $("lock-pin-input"),
    lockError: $("lock-error"),
    lockUnlockBtn: $("lock-unlock-btn"),
    joinScreen: $("join-screen"),
    appScreen: $("app-screen"),
    joinForm: $("join-form"),
    nameInput: $("name-input"),
    phoneInput: $("phone-input"),
    roomInput: $("room-input"),
    generateCodeBtn: $("generate-code-btn"),
    colorPicker: $("color-picker"),
    joinError: $("join-error"),
    headerRoomCode: $("header-room-code"),
    onlineCount: $("online-count"),
    connectionDot: $("connection-dot"),
    copyInviteBtn: $("copy-invite-btn"),
    friendsInviteBtn: $("friends-invite-btn"),
    audioCallBtn: $("audio-call-btn"),
    videoCallBtn: $("video-call-btn"),
    locationToggleBtn: $("location-toggle-btn"),
    locationToggleLabel: $("location-toggle-label"),
    leaveRoomBtn: $("leave-room-btn"),
    activeCallBanner: $("active-call-banner"),
    activeCallText: $("active-call-text"),
    declineCallBtn: $("decline-call-btn"),
    joinActiveCallBtn: $("join-active-call-btn"),
    chatsSearchInput: $("chats-search-input"),
    chatsList: $("chats-list"),
    chatsUnreadBadge: $("chats-unread-badge"),
    convBackBtn: $("conv-back-btn"),
    convBarAvatar: $("conv-bar-avatar"),
    convBarName: $("conv-bar-name"),
    convBarSub: $("conv-bar-sub"),
    chatSearchToggleBtn: $("chat-search-toggle-btn"),
    chatSearchBar: $("chat-search-bar"),
    chatSearchInput: $("chat-search-input"),
    chatSearchCloseBtn: $("chat-search-close-btn"),
    openGalleryBtn: $("open-gallery-btn"),
    openStarredBtn: $("open-starred-btn"),
    openPollBtn: $("open-poll-btn"),
    pinnedBanner: $("pinned-banner"),
    pinnedText: $("pinned-text"),
    unpinBtn: $("unpin-btn"),
    messagesContainer: $("messages-container"),
    typingIndicator: $("typing-indicator"),
    replyBar: $("reply-bar"),
    replyBarSender: $("reply-bar-sender"),
    replyBarPreview: $("reply-bar-preview"),
    replyCancelBtn: $("reply-cancel-btn"),
    chatForm: $("chat-form"),
    chatInput: $("chat-input"),
    mediaInput: $("media-input"),
    cameraInput: $("camera-input"),
    attachMediaBtn: $("attach-media-btn"),
    cameraCaptureBtn: $("camera-capture-btn"),
    sendPinBtn: $("send-pin-btn"),
    voiceRecordBtn: $("voice-record-btn"),
    mapFriendsStrip: $("map-friends-strip"),
    mapStyleBtn: $("map-style-btn"),
    meetupBtn: $("meetup-btn"),
    fitAllBtn: $("fit-all-btn"),
    mapEmptyBanner: $("map-empty-banner"),
    friendsList: $("friends-list"),
    openContactsBtn: $("open-contacts-btn"),
    saveMyPhoneBtn: $("save-my-phone-btn"),
    contactsModal: $("contacts-modal"),
    contactsCloseBtn: $("contacts-close-btn"),
    pickContactsBtn: $("pick-contacts-btn"),
    manualPhoneForm: $("manual-phone-form"),
    manualPhoneInput: $("manual-phone-input"),
    contactsResultsList: $("contacts-results-list"),
    openExpensesBtn: $("open-expenses-btn"),
    toggleSoundBtn: $("toggle-sound-btn"),
    setPinBtn: $("set-pin-btn"),
    installPwaBtn: $("install-pwa-btn"),
    navBtns: Array.from(document.querySelectorAll(".nav-btn")),
    tabPanels: {
      chats: $("tab-chats"),
      chat: $("tab-chat"),
      map: $("tab-map"),
      friends: $("tab-friends"),
    },
    msgActionSheet: $("msg-action-sheet"),
    actReply: $("act-reply"),
    actStar: $("act-star"),
    actPin: $("act-pin"),
    actCopy: $("act-copy"),
    actEdit: $("act-edit"),
    actDelete: $("act-delete"),
    actCancel: $("act-cancel"),
    pollModal: $("poll-modal"),
    pollQuestion: $("poll-question"),
    pollOpt1: $("poll-opt-1"),
    pollOpt2: $("poll-opt-2"),
    pollOpt3: $("poll-opt-3"),
    pollOpt4: $("poll-opt-4"),
    pollCancelBtn: $("poll-cancel-btn"),
    pollSubmitBtn: $("poll-submit-btn"),
    infoModal: $("info-modal"),
    infoModalTitle: $("info-modal-title"),
    infoModalBody: $("info-modal-body"),
    infoModalClose: $("info-modal-close"),
    expenseModal: $("expense-modal"),
    expenseCloseBtn: $("expense-close-btn"),
    expenseForm: $("expense-form"),
    expenseTitle: $("expense-title"),
    expenseAmount: $("expense-amount"),
    expenseSummary: $("expense-summary"),
    expenseList: $("expense-list"),
    callOverlay: $("call-overlay"),
    callTitle: $("call-title"),
    callSubtitle: $("call-subtitle"),
    callGrid: $("call-grid"),
    toggleMicBtn: $("toggle-mic-btn"),
    micLabel: $("mic-label"),
    toggleCamBtn: $("toggle-cam-btn"),
    camLabel: $("cam-label"),
    flipCamBtn: $("flip-cam-btn"),
    endCallBtn: $("end-call-btn"),
    lightbox: $("lightbox"),
    lightboxImg: $("lightbox-img"),
    lightboxClose: $("lightbox-close"),
  };

  const socket = io({ autoConnect: true });

  // ===== UTILITIES =====
  let toastTimeout = null;
  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => el.toast.classList.remove("show"), 2600);
  }

  function getInitials(name) {
    const parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function formatTime(ts) {
    if (!ts) return "";
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function formatAgo(ts) {
    if (!ts) return "";
    const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (diffSec < 15) return "abhi";
    if (diffSec < 60) return `${diffSec}s pehle`;
    const mins = Math.round(diffSec / 60);
    if (mins < 60) return `${mins}m pehle`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs}h pehle`;
    return `${Math.round(hrs / 24)}d pehle`;
  }

  function calcDistanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function formatDistance(lat, lng) {
    if (!state.lastCoords) return "";
    const km = calcDistanceKm(state.lastCoords.lat, state.lastCoords.lng, lat, lng);
    if (km < 1) return `${Math.round(km * 1000)}m door`;
    return `${km.toFixed(1)}km door`;
  }

  function formatSpeed(kmh) {
    if (typeof kmh !== "number" || kmh < 2) return "";
    if (kmh < 7) return `🚶 ${kmh} km/h`;
    if (kmh < 25) return `🚲 ${kmh} km/h`;
    return `🚗 ${kmh} km/h`;
  }

  function msgPreviewText(msg) {
    if (!msg) return "";
    if (msg.deleted) return "Message deleted";
    if (msg.type === "media") {
      return msg.mediaType === "video" ? "🎥 Video" : msg.mediaType === "audio" ? "🎤 Voice note" : "📷 Photo";
    }
    if (msg.type === "poll") return `📊 ${msg.question}`;
    if (msg.type === "location") return "📍 Location pin";
    return msg.text || "";
  }

  function generateRoomCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  // ===== AUDIO CHIME & RINGTONE (Web Audio API) =====
  let audioCtx = null;
  function playChime() {
    if (!state.soundEnabled) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(660, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.26);
    } catch {}
  }

  function startRingtone() {
    stopRingtone();
    if (!state.soundEnabled) return;
    const beep = () => {
      playChime();
      if (navigator.vibrate) navigator.vibrate([200, 150, 200]);
    };
    beep();
    state.ringInterval = setInterval(beep, 2200);
  }

  function stopRingtone() {
    if (state.ringInterval) {
      clearInterval(state.ringInterval);
      state.ringInterval = null;
    }
  }

  // ===== LOCAL STORAGE CHAT BACKUP =====
  function saveRoomBackup() {
    if (!state.roomCode) return;
    saveJson(`yaarimap_grp_${state.roomCode}`, state.groupMessages.slice(-500));
  }

  function loadRoomBackup(code) {
    return loadJson(`yaarimap_grp_${code}`, []);
  }

  function saveDmBackup(peerId, list) {
    if (!state.roomCode || !peerId) return;
    saveJson(`yaarimap_dm_${state.roomCode}_${peerId}`, (list || []).slice(-500));
  }

  function loadDmBackup(peerId) {
    if (!state.roomCode || !peerId) return [];
    return loadJson(`yaarimap_dm_${state.roomCode}_${peerId}`, []);
  }

  // ===== APP LOCK =====
  function checkAppLockOnStart() {
    const savedPin = localStorage.getItem("yaarimap_app_pin");
    if (savedPin) {
      el.lockScreen.hidden = false;
      el.lockPinInput.value = "";
      el.lockError.hidden = true;
    }
  }

  el.lockUnlockBtn.addEventListener("click", () => {
    const savedPin = localStorage.getItem("yaarimap_app_pin");
    if (el.lockPinInput.value.trim() === savedPin) {
      el.lockScreen.hidden = true;
      el.lockError.hidden = true;
    } else {
      el.lockError.textContent = "Galat PIN!";
      el.lockError.hidden = false;
    }
  });

  el.setPinBtn.addEventListener("click", () => {
    const existing = localStorage.getItem("yaarimap_app_pin");
    if (existing) {
      if (window.confirm("App Lock hatana chahte hain?")) {
        localStorage.removeItem("yaarimap_app_pin");
        el.setPinBtn.textContent = "🔒 App Lock";
        showToast("App Lock hata diya gaya.");
      }
      return;
    }
    const pin = window.prompt("Naya 4-digit PIN set karein:");
    if (pin && /^\d{4}$/.test(pin.trim())) {
      localStorage.setItem("yaarimap_app_pin", pin.trim());
      el.setPinBtn.textContent = "🔒 Lock ON";
      showToast("App Lock PIN set ho gaya!");
    } else if (pin !== null) {
      showToast("Sirf 4 digits ka PIN daalein.");
    }
  });

  function updateSoundBtn() {
    el.toggleSoundBtn.textContent = state.soundEnabled ? "🔔 Sound: ON" : "🔕 Sound: OFF";
  }

  el.toggleSoundBtn.addEventListener("click", () => {
    state.soundEnabled = !state.soundEnabled;
    localStorage.setItem("yaarimap_sound", state.soundEnabled ? "1" : "0");
    updateSoundBtn();
    if (state.soundEnabled) playChime();
  });

  // ===== LIGHTBOX =====
  function openLightbox(src) {
    el.lightboxImg.src = src;
    el.lightbox.hidden = false;
  }
  el.lightboxClose.addEventListener("click", () => {
    el.lightbox.hidden = true;
    el.lightboxImg.src = "";
  });
  el.lightbox.addEventListener("click", (e) => {
    if (e.target === el.lightbox) {
      el.lightbox.hidden = true;
      el.lightboxImg.src = "";
    }
  });

  // ===== JOIN & AUTO-LOGIN =====
  function initColorPicker() {
    el.colorPicker.innerHTML = "";
    AVATAR_COLORS.forEach((color) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `color-swatch${color === state.selectedColor ? " selected" : ""}`;
      btn.style.background = color;
      btn.addEventListener("click", () => {
        state.selectedColor = color;
        Array.from(el.colorPicker.children).forEach((c) => c.classList.remove("selected"));
        btn.classList.add("selected");
      });
      el.colorPicker.appendChild(btn);
    });
  }

  function initJoinForm() {
    updateSoundBtn();
    if (localStorage.getItem("yaarimap_app_pin")) el.setPinBtn.textContent = "🔒 Lock ON";
    checkAppLockOnStart();

    const savedName = localStorage.getItem("yaarimap_name") || "";
    const savedPhone = localStorage.getItem("yaarimap_phone") || "";
    const savedRoom = localStorage.getItem("yaarimap_room") || "";
    const savedColor = localStorage.getItem("yaarimap_color");
    const hasJoined = localStorage.getItem("yaarimap_joined") === "1";
    const urlRoom = new URLSearchParams(window.location.search).get("room") || "";

    state.selectedColor =
      savedColor && AVATAR_COLORS.includes(savedColor)
        ? savedColor
        : AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

    initColorPicker();
    el.nameInput.value = savedName;
    if (el.phoneInput) el.phoneInput.value = savedPhone;
    el.roomInput.value = (urlRoom || savedRoom).toUpperCase().slice(0, 16);

    el.generateCodeBtn.addEventListener("click", () => {
      el.roomInput.value = generateRoomCode();
      showToast("Naya room code ready hai!");
    });
    el.roomInput.addEventListener("input", () => {
      el.roomInput.value = el.roomInput.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 16);
    });
    el.joinForm.addEventListener("submit", (e) => {
      e.preventDefault();
      joinRoom(el.nameInput.value.trim(), el.roomInput.value.trim(), false);
    });

    if (hasJoined && savedName && savedRoom && (!urlRoom || urlRoom.toUpperCase() === savedRoom.toUpperCase())) {
      el.joinScreen.hidden = true;
      el.appScreen.hidden = false;
      state.roomCode = savedRoom.toUpperCase();
      el.headerRoomCode.textContent = state.roomCode;
      state.groupMessages = loadRoomBackup(state.roomCode);
      state.self = { id: null, deviceId: state.deviceId, name: savedName, color: state.selectedColor };
      renderChatsList();
      if (socket.connected) joinRoom(savedName, savedRoom, true);
    }
  }

  function showJoinError(msg) {
    el.joinError.textContent = msg;
    el.joinError.hidden = false;
  }

  function joinRoom(name, roomCode, silent = false) {
    el.joinError.hidden = true;
    if (!name) return showJoinError("Apna naam likhein.");
    if (roomCode.length < 3) return showJoinError("Room code kam se kam 3 characters ka hona chahiye.");

    const phone = (el.phoneInput?.value || localStorage.getItem("yaarimap_phone") || "").trim();
    if (phone) localStorage.setItem("yaarimap_phone", phone);

    socket.emit(
      "room:join",
      { name, roomCode, phone, color: state.selectedColor, deviceId: state.deviceId, silent },
      (res) => {
        if (!res || !res.ok) {
          el.appScreen.hidden = true;
          el.joinScreen.hidden = false;
          return showJoinError(res?.error || "Room join nahi ho paaya.");
        }

        localStorage.setItem("yaarimap_name", res.self.name);
        localStorage.setItem("yaarimap_room", res.roomCode);
        localStorage.setItem("yaarimap_color", res.self.color);
        localStorage.setItem("yaarimap_joined", "1");

        state.selfId = res.selfId;
        state.self = res.self;
        state.roomCode = res.roomCode;
        state.maxSize = res.maxSize;
        state.members = res.members || [];
        state.dmSummaries = res.dmSummaries || {};
        state.pinnedMessage = res.pinnedMessage || null;
        state.meetupSpot = res.meetupSpot || null;
        state.expenses = res.expenses || [];
        state.hasAutoFitted = false;

        // Merge server messages with local backup if server was reset
        const serverMsgs = Array.isArray(res.messages) ? res.messages : [];
        const localMsgs = loadRoomBackup(res.roomCode);
        if (serverMsgs.length >= localMsgs.length || serverMsgs.length > 0) {
          const map = new Map();
          localMsgs.forEach((m) => m?.id && map.set(m.id, m));
          serverMsgs.forEach((m) => m?.id && map.set(m.id, m));
          state.groupMessages = Array.from(map.values()).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
          saveRoomBackup();
        } else {
          state.groupMessages = localMsgs;
        }

        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set("room", res.roomCode);
        window.history.replaceState({}, "", nextUrl.toString());

        el.headerRoomCode.textContent = res.roomCode;
        el.joinScreen.hidden = true;
        el.appScreen.hidden = false;

        updatePinnedBanner();
        updateActiveCallBanner(res.activeCall || null);
        renderChatsList();
        renderMembers();
        if (state.activeTab === "chat") renderCurrentConversation();

        reportBattery();
        maybeAutoResumeLocation();

        if (!silent) {
          switchTab("chats");
          showToast(`Room ${res.roomCode} join ho gaya!`);
        }
      }
    );
  }

  function leaveRoom() {
    if (state.inCall) endCall();
    stopLocationSharing(false, true);
    socket.emit("room:leave");
    localStorage.removeItem("yaarimap_joined");
    state.roomCode = "";
    state.members = [];
    state.activeDmPeer = null;
    state.unreadDms.clear();
    state.unreadGroup = 0;
    updateUnreadBadge();
    clearAllMarkers();
    el.appScreen.hidden = true;
    el.joinScreen.hidden = false;
    showToast("Aap room se bahar aa gaye.");
  }

  // ===== TABS =====
  function switchTab(tabName) {
    state.activeTab = tabName;
    el.navBtns.forEach((btn) => {
      const match = btn.dataset.tab === tabName || (tabName === "chat" && btn.dataset.tab === "chats");
      btn.classList.toggle("active", match);
    });
    Object.entries(el.tabPanels).forEach(([key, panel]) => {
      panel.classList.toggle("active", key === tabName);
    });

    if (tabName === "chats") {
      renderChatsList();
    } else if (tabName === "map") {
      ensureMap();
      setTimeout(() => {
        state.map.invalidateSize();
        updateMapMarkers();
        if (!state.hasAutoFitted) fitAllLocations();
      }, 60);
    } else if (tabName === "chat") {
      scrollChatToBottom(false);
    }
  }

  // ===== UNREAD BADGES =====
  function updateUnreadBadge() {
    let total = state.unreadGroup;
    state.unreadDms.forEach((n) => (total += n));
    if (total > 0) {
      el.chatsUnreadBadge.textContent = total > 99 ? "99+" : String(total);
      el.chatsUnreadBadge.hidden = false;
    } else {
      el.chatsUnreadBadge.hidden = true;
    }
  }

  // ===== WHATSAPP-STYLE CHATS HOME PAGE =====
  function renderChatsList() {
    const q = state.chatsSearchQuery.toLowerCase().trim();
    el.chatsList.innerHTML = "";

    const onlineCount = state.members.filter((m) => m.online).length;
    const lastGroup = state.groupMessages[state.groupMessages.length - 1] || null;
    const groupTitle = `${state.roomCode || "Group"} (Group)`;

    if (!q || groupTitle.toLowerCase().includes(q) || "group".includes(q)) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "chat-list-row";
      row.innerHTML = `
        <div class="chat-row-avatar-wrap">
          <img src="/icons/logo.jpg" class="chat-row-avatar" alt="Group" />
          <span class="chat-row-online-dot"></span>
        </div>
        <div class="chat-row-main">
          <div class="chat-row-top">
            <span class="chat-row-name"></span>
            <span class="chat-row-time"></span>
          </div>
          <div class="chat-row-bottom">
            <span class="chat-row-preview"></span>
            <span class="unread-pill" ${state.unreadGroup > 0 ? "" : "hidden"}>${state.unreadGroup}</span>
          </div>
        </div>
      `;
      row.querySelector(".chat-row-name").textContent = groupTitle;
      row.querySelector(".chat-row-time").textContent = lastGroup ? formatTime(lastGroup.timestamp) : "";
      row.querySelector(".chat-row-preview").textContent = lastGroup
        ? `${lastGroup.type === "system" ? "" : lastGroup.senderName + ": "}${msgPreviewText(lastGroup)}`
        : `${onlineCount} friend(s) online`;
      row.addEventListener("click", openGroupChat);
      el.chatsList.appendChild(row);
    }

    const friends = state.members
      .filter((m) => m.deviceId && m.deviceId !== state.deviceId)
      .filter((m) => !q || m.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const ta = state.dmSummaries[a.deviceId]?.timestamp || 0;
        const tb = state.dmSummaries[b.deviceId]?.timestamp || 0;
        if (tb !== ta) return tb - ta;
        return Number(Boolean(b.online)) - Number(Boolean(a.online));
      });

    friends.forEach((m) => {
      const summary = state.dmSummaries[m.deviceId];
      const unread = state.unreadDms.get(m.deviceId) || 0;
      const row = document.createElement("button");
      row.type = "button";
      row.className = "chat-list-row";
      row.innerHTML = `
        <div class="chat-row-avatar-wrap">
          <div class="chat-row-avatar"></div>
          ${m.online ? '<span class="chat-row-online-dot"></span>' : ""}
        </div>
        <div class="chat-row-main">
          <div class="chat-row-top">
            <span class="chat-row-name"></span>
            <span class="chat-row-time"></span>
          </div>
          <div class="chat-row-bottom">
            <span class="chat-row-preview"></span>
            <span class="unread-pill" ${unread > 0 ? "" : "hidden"}>${unread}</span>
          </div>
        </div>
      `;
      const av = row.querySelector(".chat-row-avatar");
      av.style.background = m.color || "#2563eb";
      av.textContent = getInitials(m.name);
      row.querySelector(".chat-row-name").textContent = m.name;
      row.querySelector(".chat-row-time").textContent = summary ? formatTime(summary.timestamp) : "";
      const dist = m.sharingLocation && m.location ? formatDistance(m.location.lat, m.location.lng) : "";
      row.querySelector(".chat-row-preview").textContent = summary
        ? summary.text
        : m.online
        ? `Online${dist ? " • " + dist : ""}`
        : m.lastSeen
        ? `Last seen ${formatAgo(m.lastSeen)}`
        : "Private chat shuru karein";
      row.addEventListener("click", () => openDmChat(m));
      el.chatsList.appendChild(row);
    });
  }

  // ===== OPEN CONVERSATIONS =====
  function openGroupChat() {
    state.activeDmPeer = null;
    state.unreadGroup = 0;
    state.searchQuery = "";
    el.chatSearchBar.hidden = true;
    el.chatSearchInput.value = "";
    clearReply();
    updateUnreadBadge();

    el.convBarAvatar.textContent = "G";
    el.convBarAvatar.style.background = "#16a34a";
    el.convBarName.textContent = `${state.roomCode} Group`;
    const onlineCount = state.members.filter((m) => m.online).length;
    el.convBarSub.textContent = `${onlineCount} online`;
    el.openPollBtn.hidden = false;
    el.chatInput.placeholder = "Group message likhein...";
    updatePinnedBanner();

    renderCurrentConversation();
    switchTab("chat");
    socket.emit("chat:mark-read", { peerDeviceId: null });
  }

  function openDmChat(member) {
    if (!member || !member.deviceId || member.deviceId === state.deviceId) return;
    state.activeDmPeer = { deviceId: member.deviceId, name: member.name, color: member.color || "#16a34a" };
    state.unreadDms.delete(member.deviceId);
    state.searchQuery = "";
    el.chatSearchBar.hidden = true;
    el.chatSearchInput.value = "";
    clearReply();
    updateUnreadBadge();

    el.convBarAvatar.textContent = getInitials(member.name);
    el.convBarAvatar.style.background = state.activeDmPeer.color;
    el.convBarName.textContent = member.name;
    el.convBarSub.textContent = member.online ? "Online" : member.lastSeen ? `Last seen ${formatAgo(member.lastSeen)}` : "Offline";
    el.openPollBtn.hidden = true;
    el.pinnedBanner.hidden = true;
    el.chatInput.placeholder = `${member.name} ko message...`;

    const cached = loadDmBackup(member.deviceId);
    state.dmMessagesCache.set(member.deviceId, cached);
    renderCurrentConversation();
    switchTab("chat");

    socket.emit("dm:open", { peerDeviceId: member.deviceId }, (res) => {
      if (!res?.ok) return;
      const mergedMap = new Map();
      cached.forEach((m) => m?.id && mergedMap.set(m.id, m));
      (res.messages || []).forEach((m) => m?.id && mergedMap.set(m.id, m));
      const merged = Array.from(mergedMap.values()).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
      state.dmMessagesCache.set(member.deviceId, merged);
      saveDmBackup(member.deviceId, merged);
      if (state.activeDmPeer?.deviceId === member.deviceId) {
        renderCurrentConversation();
        socket.emit("chat:mark-read", { peerDeviceId: member.deviceId });
      }
    });
  }

  function getActiveMessages() {
    if (state.activeDmPeer) {
      return state.dmMessagesCache.get(state.activeDmPeer.deviceId) || [];
    }
    return state.groupMessages;
  }

  function renderCurrentConversation() {
    const q = state.searchQuery.toLowerCase().trim();
    const list = getActiveMessages();
    el.messagesContainer.innerHTML = "";
    list.forEach((msg) => {
      if (q) {
        const hay = `${msg.text || ""} ${msg.caption || ""} ${msg.question || ""} ${msg.senderName || ""}`.toLowerCase();
        if (!hay.includes(q)) return;
      }
      appendMessage(msg);
    });
    scrollChatToBottom(true);
  }

  // ===== PINNED BANNER =====
  function updatePinnedBanner() {
    if (state.activeDmPeer || !state.pinnedMessage) {
      el.pinnedBanner.hidden = true;
      return;
    }
    el.pinnedText.textContent = `📌 ${state.pinnedMessage.senderName}: ${state.pinnedMessage.text}`;
    el.pinnedBanner.hidden = false;
  }

  el.unpinBtn.addEventListener("click", () => {
    socket.emit("chat:pin", { msgId: null });
  });

  // ===== REPLY & ACTION SHEET =====
  function setReply(msg) {
    state.replyTo = {
      id: msg.id,
      senderName: msg.senderName || "Friend",
      text: msgPreviewText(msg).slice(0, 100),
    };
    el.replyBarSender.textContent = state.replyTo.senderName;
    el.replyBarPreview.textContent = state.replyTo.text;
    el.replyBar.hidden = false;
    el.chatInput.focus();
  }

  function clearReply() {
    state.replyTo = null;
    state.editingMsg = null;
    el.replyBar.hidden = true;
  }

  el.replyCancelBtn.addEventListener("click", clearReply);

  function openActionSheet(msg) {
    if (!msg || msg.type === "system") return;
    state.actionTargetMsg = msg;
    const isMine = msg.senderDeviceId === state.deviceId || msg.senderId === state.selfId;
    el.actEdit.hidden = !isMine || msg.type !== "text" || msg.deleted;
    el.actDelete.hidden = !isMine || msg.deleted;
    el.actPin.hidden = Boolean(state.activeDmPeer) || msg.deleted;
    el.actStar.textContent = state.starredIds.has(msg.id) ? "⭐ Unstar" : "⭐ Star";
    el.msgActionSheet.hidden = false;
  }

  function closeActionSheet() {
    el.msgActionSheet.hidden = true;
    state.actionTargetMsg = null;
  }

  el.actCancel.addEventListener("click", closeActionSheet);
  el.msgActionSheet.addEventListener("click", (e) => {
    if (e.target === el.msgActionSheet) closeActionSheet();
  });

  document.querySelectorAll(".react-emoji").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.actionTargetMsg) return;
      socket.emit("chat:react", {
        msgId: state.actionTargetMsg.id,
        emoji: btn.dataset.emoji,
        peerDeviceId: state.activeDmPeer?.deviceId || null,
      });
      closeActionSheet();
    });
  });

  el.actReply.addEventListener("click", () => {
    if (state.actionTargetMsg) setReply(state.actionTargetMsg);
    closeActionSheet();
  });

  el.actStar.addEventListener("click", () => {
    const m = state.actionTargetMsg;
    if (!m) return;
    if (state.starredIds.has(m.id)) {
      state.starredIds.delete(m.id);
      showToast("Star hata diya.");
    } else {
      state.starredIds.add(m.id);
      showToast("Message starred ⭐");
    }
    saveJson("yaarimap_starred", Array.from(state.starredIds));
    closeActionSheet();
  });

  el.actPin.addEventListener("click", () => {
    if (state.actionTargetMsg) socket.emit("chat:pin", { msgId: state.actionTargetMsg.id });
    closeActionSheet();
  });

  el.actCopy.addEventListener("click", async () => {
    const text = state.actionTargetMsg?.text || state.actionTargetMsg?.caption || "";
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copy ho gaya!");
    } catch {}
    closeActionSheet();
  });

  el.actEdit.addEventListener("click", () => {
    const m = state.actionTargetMsg;
    if (!m) return;
    state.editingMsg = m;
    el.chatInput.value = m.text || "";
    el.replyBarSender.textContent = "Edit message";
    el.replyBarPreview.textContent = m.text || "";
    el.replyBar.hidden = false;
    el.chatInput.focus();
    closeActionSheet();
  });

  el.actDelete.addEventListener("click", () => {
    const m = state.actionTargetMsg;
    if (!m) return;
    socket.emit("chat:delete", {
      msgId: m.id,
      peerDeviceId: state.activeDmPeer?.deviceId || null,
    });
    closeActionSheet();
  });

  // ===== RENDER MESSAGE BUBBLE =====
  function appendMessage(msg) {
    const row = document.createElement("div");
    row.dataset.msgId = msg.id;

    if (msg.type === "system") {
      row.className = "msg-row system";
      const pill = document.createElement("div");
      pill.className = "system-pill";
      pill.textContent = String(msg.text ?? "");
      row.appendChild(pill);
      el.messagesContainer.appendChild(row);
      return;
    }

    const isSelf = msg.senderId === state.selfId || (Boolean(msg.senderDeviceId) && msg.senderDeviceId === state.deviceId);
    row.className = `msg-row ${isSelf ? "self" : "other"}`;

    if (!isSelf && !state.activeDmPeer) {
      const sender = document.createElement("div");
      sender.className = "msg-sender";
      sender.style.color = msg.senderColor || "#0284c7";
      sender.textContent = String(msg.senderName ?? "");
      row.appendChild(sender);
    }

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";
    bubble.addEventListener("click", (e) => {
      if (e.target.closest("button, img, video, audio")) return;
      openActionSheet(msg);
    });

    if (msg.replyTo && !msg.deleted) {
      const q = document.createElement("div");
      q.className = "msg-reply-quote";
      const st = document.createElement("strong");
      st.textContent = `${msg.replyTo.senderName}: `;
      q.appendChild(st);
      q.appendChild(document.createTextNode(msg.replyTo.text || ""));
      bubble.appendChild(q);
    }

    if (msg.deleted) {
      const del = document.createElement("div");
      del.className = "msg-deleted";
      del.textContent = "🚫 Yeh message delete kar diya gaya";
      bubble.appendChild(del);
    } else if (msg.type === "media") {
      const wrap = document.createElement("div");
      wrap.className = "media-wrap";
      if (msg.mediaType === "video") {
        const v = document.createElement("video");
        v.className = "chat-video";
        v.src = msg.url;
        v.controls = true;
        v.playsInline = true;
        wrap.appendChild(v);
      } else if (msg.mediaType === "audio") {
        const a = document.createElement("audio");
        a.className = "chat-audio";
        a.src = msg.url;
        a.controls = true;
        wrap.appendChild(a);
      } else {
        const img = document.createElement("img");
        img.className = "chat-photo";
        img.src = msg.url;
        img.loading = "lazy";
        img.addEventListener("click", () => openLightbox(msg.url));
        wrap.appendChild(img);
      }
      if (msg.caption) {
        const cap = document.createElement("div");
        cap.textContent = String(msg.caption);
        wrap.appendChild(cap);
      }
      bubble.appendChild(wrap);
    } else if (msg.type === "poll") {
      const card = document.createElement("div");
      card.className = "poll-card";
      const qDiv = document.createElement("div");
      qDiv.className = "poll-question";
      qDiv.textContent = `📊 ${msg.question}`;
      card.appendChild(qDiv);

      const totalVotes = (msg.options || []).reduce((acc, o) => acc + (o.votes?.length || 0), 0);
      (msg.options || []).forEach((opt) => {
        const count = opt.votes?.length || 0;
        const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
        const voted = (opt.votes || []).includes(state.deviceId);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `poll-option${voted ? " voted" : ""}`;
        const bar = document.createElement("div");
        bar.className = "poll-bar";
        bar.style.width = `${pct}%`;
        const lbl = document.createElement("span");
        lbl.textContent = opt.text;
        const cnt = document.createElement("span");
        cnt.textContent = `${count} (${pct}%)`;
        btn.append(bar, lbl, cnt);
        btn.addEventListener("click", () => {
          socket.emit("chat:vote-poll", { msgId: msg.id, optionId: opt.id });
        });
        card.appendChild(btn);
      });
      bubble.appendChild(card);
    } else if (msg.type === "location") {
      const card = document.createElement("div");
      card.className = "location-card";
      const title = document.createElement("div");
      title.textContent = `📍 ${msg.senderName} ne location bheji`;
      const dist = formatDistance(msg.lat, msg.lng);
      const coords = document.createElement("div");
      coords.style.fontSize = "0.78rem";
      coords.style.color = "#475569";
      coords.textContent = `${Number(msg.lat).toFixed(5)}, ${Number(msg.lng).toFixed(5)}${dist ? ` • ${dist}` : ""}`;
      const viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "location-card-btn";
      viewBtn.textContent = "Map par Dekho";
      viewBtn.addEventListener("click", () => focusCoordinates(msg.lat, msg.lng, `${msg.senderName} ka pin`));
      const dirLink = document.createElement("a");
      dirLink.href = `https://www.google.com/maps/dir/?api=1&destination=${msg.lat},${msg.lng}`;
      dirLink.target = "_blank";
      dirLink.rel = "noopener";
      dirLink.className = "location-card-btn";
      dirLink.style.textAlign = "center";
      dirLink.style.textDecoration = "none";
      dirLink.textContent = "🧭 Google Maps Directions";
      card.append(title, coords, viewBtn, dirLink);
      bubble.appendChild(card);
    } else {
      const textDiv = document.createElement("div");
      textDiv.textContent = String(msg.text ?? "");
      bubble.appendChild(textDiv);
    }

    const metaRow = document.createElement("div");
    metaRow.className = "msg-meta-row";
    if (msg.edited && !msg.deleted) {
      const ed = document.createElement("span");
      ed.className = "msg-edited";
      ed.textContent = "edited";
      metaRow.appendChild(ed);
    }
    if (state.starredIds.has(msg.id)) {
      const st = document.createElement("span");
      st.textContent = "⭐";
      st.style.fontSize = "0.68rem";
      metaRow.appendChild(st);
    }
    const timeDiv = document.createElement("span");
    timeDiv.className = "msg-time";
    timeDiv.style.marginTop = "0";
    timeDiv.textContent = formatTime(msg.timestamp || Date.now());
    metaRow.appendChild(timeDiv);

    if (isSelf && !msg.deleted) {
      const tick = document.createElement("span");
      const othersRead = (msg.readBy || []).some((id) => id !== state.deviceId);
      tick.className = `msg-tick${othersRead ? " read" : ""}`;
      tick.textContent = othersRead ? "✓✓" : "✓";
      metaRow.appendChild(tick);
    }

    bubble.appendChild(metaRow);
    row.appendChild(bubble);

    // Reactions bar
    if (msg.reactions && Object.keys(msg.reactions).length > 0 && !msg.deleted) {
      const rBar = document.createElement("div");
      rBar.className = "msg-reactions";
      Object.entries(msg.reactions).forEach(([emoji, users]) => {
        if (!Array.isArray(users) || users.length === 0) return;
        const p = document.createElement("button");
        p.type = "button";
        p.className = `reaction-pill${users.includes(state.deviceId) ? " mine" : ""}`;
        p.textContent = `${emoji} ${users.length}`;
        p.addEventListener("click", () => {
          socket.emit("chat:react", {
            msgId: msg.id,
            emoji,
            peerDeviceId: state.activeDmPeer?.deviceId || null,
          });
        });
        rBar.appendChild(p);
      });
      row.appendChild(rBar);
    }

    el.messagesContainer.appendChild(row);
  }

  function replaceOrAppendMessageInState(list, updated) {
    const idx = list.findIndex((m) => m.id === updated.id);
    if (idx >= 0) list[idx] = updated;
    else list.push(updated);
  }

  function scrollChatToBottom(force) {
    const c = el.messagesContainer;
    if (force || c.scrollHeight - c.scrollTop - c.clientHeight < 150) {
      c.scrollTop = c.scrollHeight;
    }
  }

  function updateTypingUI() {
    const names = Array.from(state.typingUsers.values()).filter(Boolean);
    if (!names.length || state.activeDmPeer) {
      el.typingIndicator.hidden = true;
      return;
    }
    el.typingIndicator.hidden = false;
    el.typingIndicator.textContent =
      names.length === 1 ? `${names[0]} likh rahe hain...` : `${names.slice(0, 2).join(", ")} likh rahe hain...`;
  }

  // ===== IMAGE COMPRESSION & UPLOAD (PHOTO / VIDEO / VOICE NOTE) =====
  function compressImage(file) {
    return new Promise((resolve) => {
      if (!file.type.startsWith("image/") || file.type === "image/gif" || file.size < 350 * 1024) {
        return resolve(file);
      }
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const maxSide = 1280;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const ratio = Math.min(maxSide / width, maxSide / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => resolve(blob || file), "image/jpeg", 0.78);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(file);
      };
      img.src = url;
    });
  }

  async function uploadAndSendBlob(blob, mimeType, captionText = "") {
    if (!blob || state.isUploading) return;
    if (blob.size > 20 * 1024 * 1024) return showToast("File 20 MB se chhoti honi chahiye.");

    state.isUploading = true;
    showToast(mimeType.startsWith("video/") ? "Video bhej rahe hain..." : mimeType.startsWith("audio/") ? "Voice note bhej rahe hain..." : "Photo bhej rahe hain...");

    try {
      const res = await fetch("/api/upload", {
        method: "POST",
        headers: { "Content-Type": mimeType },
        body: blob,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return showToast(data.error || "Upload fail ho gaya.");

      const payload = { url: data.url, mediaType: data.mediaType, caption: captionText, replyTo: state.replyTo };
      if (state.activeDmPeer) {
        socket.emit("dm:send-media", { ...payload, peerDeviceId: state.activeDmPeer.deviceId });
      } else {
        socket.emit("chat:send-media", payload);
      }
      el.chatInput.value = "";
      clearReply();
    } catch {
      showToast("Network error: upload nahi hua.");
    } finally {
      state.isUploading = false;
      el.mediaInput.value = "";
      el.cameraInput.value = "";
    }
  }

  async function handleMediaFile(file) {
    if (!file) return;
    const processed = file.type.startsWith("image/") ? await compressImage(file) : file;
    const type = file.type.startsWith("image/") && processed !== file ? "image/jpeg" : file.type || "application/octet-stream";
    await uploadAndSendBlob(processed, type, el.chatInput.value.trim());
  }

  // Voice Note recorder
  async function toggleVoiceRecord() {
    if (state.isRecordingVoice && state.mediaRecorder) {
      state.mediaRecorder.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      return showToast("Voice note is device par supported nahi hai.");
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
      const rec = new MediaRecorder(stream, { mimeType });
      state.voiceChunks = [];
      state.mediaRecorder = rec;
      state.isRecordingVoice = true;
      el.voiceRecordBtn.classList.add("recording");
      el.voiceRecordBtn.textContent = "⏹";
      showToast("Recording... dubara dabao send karne ke liye");

      rec.ondataavailable = (e) => e.data.size > 0 && state.voiceChunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        state.isRecordingVoice = false;
        el.voiceRecordBtn.classList.remove("recording");
        el.voiceRecordBtn.textContent = "🎤";
        const blob = new Blob(state.voiceChunks, { type: mimeType });
        if (blob.size > 500) await uploadAndSendBlob(blob, mimeType, "");
      };
      rec.start();
    } catch {
      showToast("Mic permission allow karein.");
    }
  }

  // ===== POLLS, GALLERY, STARRED, EXPENSES =====
  el.openPollBtn.addEventListener("click", () => (el.pollModal.hidden = false));
  el.pollCancelBtn.addEventListener("click", () => (el.pollModal.hidden = true));
  el.pollSubmitBtn.addEventListener("click", () => {
    const question = el.pollQuestion.value.trim();
    const options = [el.pollOpt1.value, el.pollOpt2.value, el.pollOpt3.value, el.pollOpt4.value].map((x) => x.trim()).filter(Boolean);
    socket.emit("chat:create-poll", { question, options }, (res) => {
      if (!res?.ok) return showToast(res?.error || "Poll error");
      el.pollQuestion.value = el.pollOpt1.value = el.pollOpt2.value = el.pollOpt3.value = el.pollOpt4.value = "";
      el.pollModal.hidden = true;
    });
  });

  el.openGalleryBtn.addEventListener("click", () => {
    el.infoModalTitle.textContent = "🖼️ Shared Media";
    el.infoModalBody.innerHTML = "";
    const mediaMsgs = getActiveMessages().filter((m) => m.type === "media" && !m.deleted);
    if (!mediaMsgs.length) {
      el.infoModalBody.textContent = "Abhi koi photo/video share nahi hui.";
    } else {
      const grid = document.createElement("div");
      grid.className = "gallery-grid";
      mediaMsgs.forEach((m) => {
        if (m.mediaType === "image") {
          const img = document.createElement("img");
          img.src = m.url;
          img.className = "gallery-item";
          img.addEventListener("click", () => {
            el.infoModal.hidden = true;
            openLightbox(m.url);
          });
          grid.appendChild(img);
        } else if (m.mediaType === "video") {
          const v = document.createElement("video");
          v.src = m.url;
          v.controls = true;
          v.className = "gallery-item";
          grid.appendChild(v);
        }
      });
      el.infoModalBody.appendChild(grid);
    }
    el.infoModal.hidden = false;
  });

  el.openStarredBtn.addEventListener("click", () => {
    el.infoModalTitle.textContent = "⭐ Starred Messages";
    el.infoModalBody.innerHTML = "";
    const starred = getActiveMessages().filter((m) => state.starredIds.has(m.id) && !m.deleted);
    if (!starred.length) {
      el.infoModalBody.textContent = "Koi starred message nahi hai.";
    } else {
      starred.forEach((m) => {
        const div = document.createElement("div");
        div.className = "expense-row";
        div.textContent = `${m.senderName}: ${msgPreviewText(m)}`;
        el.infoModalBody.appendChild(div);
      });
    }
    el.infoModal.hidden = false;
  });

  el.infoModalClose.addEventListener("click", () => (el.infoModal.hidden = true));

  // Expenses / Split Bill
  function renderExpenses() {
    el.expenseList.innerHTML = "";
    const total = state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    const peopleCount = Math.max(1, state.members.length);
    const perPerson = total / peopleCount;
    el.expenseSummary.textContent = `Total Kharcha: ₹${total.toFixed(2)} • ${peopleCount} friends • Har kisi ka hissa: ₹${perPerson.toFixed(2)}`;

    if (!state.expenses.length) {
      el.expenseList.textContent = "Abhi koi kharcha add nahi hua.";
      return;
    }
    state.expenses.slice().reverse().forEach((e) => {
      const row = document.createElement("div");
      row.className = "expense-row";
      const txt = document.createElement("div");
      txt.innerHTML = `<strong></strong><div style="font-size:0.74rem;color:#64748b"></div>`;
      txt.querySelector("strong").textContent = `${e.title} — ₹${Number(e.amount).toFixed(2)}`;
      txt.querySelector("div").textContent = `Paid by ${e.paidBy} • ${formatAgo(e.timestamp)}`;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "icon-btn danger";
      del.textContent = "✕";
      del.addEventListener("click", () => socket.emit("expense:delete", { id: e.id }));
      row.append(txt, del);
      el.expenseList.appendChild(row);
    });
  }

  // ===== PHONE CONTACTS & INVITE (SMS / WHATSAPP) =====
  function buildInviteMessage() {
    const url = `${window.location.origin}/?room=${encodeURIComponent(state.roomCode)}`;
    return `Rathore app download/join karo! Hum sab yahan chat aur live location share kar rahe hain.\nRoom Code: ${state.roomCode}\nLink: ${url}`;
  }

  function renderContactResults(results) {
    el.contactsResultsList.innerHTML = "";
    if (!results || !results.length) {
      el.contactsResultsList.textContent = "Koi contact nahi mila.";
      return;
    }

    const inviteMsg = buildInviteMessage();
    results.forEach((item) => {
      const row = document.createElement("div");
      row.className = "expense-row";

      const info = document.createElement("div");
      info.style.minWidth = "0";
      const title = document.createElement("strong");
      title.textContent = item.name || item.rawPhone;
      const sub = document.createElement("div");
      sub.style.fontSize = "0.74rem";
      sub.style.color = item.registered ? "#15803d" : "#64748b";
      sub.textContent = item.registered
        ? `${item.phone || item.rawPhone} • Rathore par hain ✅`
        : `${item.rawPhone || item.phone} • App nahi hai`;
      info.append(title, sub);

      const actions = document.createElement("div");
      actions.className = "friend-actions";

      if (item.registered && item.member && item.member.deviceId !== state.deviceId) {
        const chatBtn = document.createElement("button");
        chatBtn.type = "button";
        chatBtn.className = "btn btn-primary btn-sm";
        chatBtn.textContent = "Chat";
        chatBtn.addEventListener("click", () => {
          el.contactsModal.hidden = true;
          openDmChat(item.member);
        });
        actions.appendChild(chatBtn);
      } else if (item.phone) {
        const smsLink = document.createElement("a");
        smsLink.href = `sms:${encodeURIComponent(item.phone)}?body=${encodeURIComponent(inviteMsg)}`;
        smsLink.className = "btn btn-secondary btn-sm";
        smsLink.style.textDecoration = "none";
        smsLink.textContent = "SMS";

        const waNum = item.phone.length === 10 ? `91${item.phone}` : item.phone;
        const waLink = document.createElement("a");
        waLink.href = `https://wa.me/${waNum}?text=${encodeURIComponent(inviteMsg)}`;
        waLink.target = "_blank";
        waLink.rel = "noopener";
        waLink.className = "btn btn-primary btn-sm";
        waLink.style.textDecoration = "none";
        waLink.textContent = "Invite";

        actions.append(smsLink, waLink);
      }

      row.append(info, actions);
      el.contactsResultsList.appendChild(row);
    });
  }

  function checkAndDisplayContacts(list) {
    socket.emit("contacts:check", { contacts: list }, (res) => {
      if (!res?.ok) return showToast("Contacts check fail hua.");
      renderContactResults(res.results || []);
    });
  }

  el.openContactsBtn.addEventListener("click", () => {
    el.contactsModal.hidden = false;
  });
  el.contactsCloseBtn.addEventListener("click", () => {
    el.contactsModal.hidden = true;
  });

  el.saveMyPhoneBtn.addEventListener("click", () => {
    const current = localStorage.getItem("yaarimap_phone") || "";
    const entered = window.prompt("Apna 10-digit mobile number daalein:", current);
    if (entered === null) return;
    socket.emit("member:set-phone", { phone: entered.trim() }, (res) => {
      if (!res?.ok) return showToast(res?.error || "Valid number daalein.");
      localStorage.setItem("yaarimap_phone", res.phone);
      showToast(`Mobile number saved: ${res.phone}`);
    });
  });

  el.pickContactsBtn.addEventListener("click", async () => {
    if ("contacts" in navigator && "ContactsManager" in window) {
      try {
        const picked = await navigator.contacts.select(["name", "tel"], { multiple: true });
        const normalized = [];
        for (const c of picked || []) {
          const name = (c.name && c.name[0]) || "Contact";
          for (const tel of c.tel || []) {
            normalized.push({ name, phone: tel });
          }
        }
        if (normalized.length > 0) {
          checkAndDisplayContacts(normalized);
        } else {
          showToast("Koi number select nahi hua.");
        }
      } catch {
        showToast("Contact access cancel ya deny ho gaya.");
      }
    } else {
      showToast("Niche number type karke Check dabayein (is WebView mein picker unsupported hai).");
      el.manualPhoneInput.focus();
    }
  });

  el.manualPhoneForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = el.manualPhoneInput.value.trim();
    if (!raw) return;
    checkAndDisplayContacts([{ name: raw, phone: raw }]);
    el.manualPhoneInput.value = "";
  });

  el.openExpensesBtn.addEventListener("click", () => {
    renderExpenses();
    el.expenseModal.hidden = false;
  });
  el.expenseCloseBtn.addEventListener("click", () => (el.expenseModal.hidden = true));
  el.expenseForm.addEventListener("submit", (e) => {
    e.preventDefault();
    socket.emit(
      "expense:add",
      { title: el.expenseTitle.value.trim(), amount: Number(el.expenseAmount.value) },
      (res) => {
        if (!res?.ok) return showToast(res?.error || "Error");
        el.expenseTitle.value = "";
        el.expenseAmount.value = "";
      }
    );
  });

  // ===== MEMBERS & MAP =====
  function renderMembers() {
    const onlineMembers = state.members.filter((m) => m.online);
    el.onlineCount.textContent = `${onlineMembers.length}/${state.maxSize} online`;

    el.friendsList.innerHTML = "";
    state.members.forEach((m) => {
      const card = document.createElement("div");
      card.className = "friend-card";
      const info = document.createElement("div");
      info.className = "friend-info";

      const av = document.createElement("div");
      av.className = "avatar";
      av.style.background = m.color || "#3b82f6";
      av.textContent = getInitials(m.name);

      const tw = document.createElement("div");
      const nd = document.createElement("div");
      nd.className = "friend-name";
      nd.textContent = m.deviceId === state.deviceId ? `${m.name} (Aap)` : m.name;

      const sd = document.createElement("div");
      sd.className = `friend-status${m.sharingLocation ? " sharing" : ""}`;
      const parts = [];
      parts.push(m.online ? "Online" : m.lastSeen ? `Last seen ${formatAgo(m.lastSeen)}` : "Offline");
      if (typeof m.battery === "number") parts.push(`🔋${m.battery}%`);
      if (m.sharingLocation && m.location) {
        const d = formatDistance(m.location.lat, m.location.lng);
        if (d) parts.push(d);
        const sp = formatSpeed(m.location.speed);
        if (sp) parts.push(sp);
      }
      sd.textContent = parts.join(" • ");
      tw.append(nd, sd);
      info.append(av, tw);
      card.appendChild(info);

      const actions = document.createElement("div");
      actions.className = "friend-actions";
      if (m.deviceId && m.deviceId !== state.deviceId) {
        const chatBtn = document.createElement("button");
        chatBtn.type = "button";
        chatBtn.className = "btn btn-primary btn-sm";
        chatBtn.textContent = "Chat";
        chatBtn.addEventListener("click", () => openDmChat(m));
        actions.appendChild(chatBtn);
      }
      if (m.sharingLocation && m.location) {
        const viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "btn btn-secondary btn-sm";
        viewBtn.textContent = "Map";
        viewBtn.addEventListener("click", () => focusMember(m));
        actions.appendChild(viewBtn);
      }
      if (actions.children.length) card.appendChild(actions);
      el.friendsList.appendChild(card);
    });

    el.mapFriendsStrip.innerHTML = "";
    onlineMembers.forEach((m) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `strip-chip${m.sharingLocation ? "" : " offline"}`;
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.background = m.sharingLocation ? m.color : "#94a3b8";
      const lbl = document.createElement("span");
      lbl.textContent = m.deviceId === state.deviceId ? "Aap" : m.name;
      chip.append(dot, lbl);
      chip.addEventListener("click", () => {
        if (m.sharingLocation && m.location) focusMember(m);
        else showToast(`${m.name} ki live location OFF hai.`);
      });
      el.mapFriendsStrip.appendChild(chip);
    });

    if (state.map) updateMapMarkers();
  }

  function ensureMap() {
    if (state.map) return;
    state.map = L.map("map", { zoomControl: true }).setView([20.5937, 78.9629], 5);
    state.normalLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap",
    }).addTo(state.map);
    state.satLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19,
      attribution: "&copy; Esri",
    });
  }

  el.mapStyleBtn.addEventListener("click", () => {
    ensureMap();
    state.isSatellite = !state.isSatellite;
    if (state.isSatellite) {
      state.map.removeLayer(state.normalLayer);
      state.satLayer.addTo(state.map);
      el.mapStyleBtn.textContent = "🗺️ Map";
    } else {
      state.map.removeLayer(state.satLayer);
      state.normalLayer.addTo(state.map);
      el.mapStyleBtn.textContent = "🛰️ Sat";
    }
  });

  el.meetupBtn.addEventListener("click", () => {
    if (!state.lastCoords) return showToast("Pehle apni location ON karein.");
    const title = window.prompt("Meetup spot ka naam (e.g. Tea Stall / Ground):", state.meetupSpot?.title || "Meetup Spot");
    if (title === null) return;
    if (title.trim() === "") {
      socket.emit("meetup:set", { clear: true });
      return;
    }
    socket.emit("meetup:set", { lat: state.lastCoords.lat, lng: state.lastCoords.lng, title: title.trim() });
  });

  document.querySelectorAll(".timer-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".timer-chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      clearTimeout(state.locationTimerId);
      const mins = Number(btn.dataset.mins);
      if (mins > 0) {
        if (!state.sharingLocation) startLocationSharing(false);
        state.locationTimerId = setTimeout(() => {
          stopLocationSharing(true, true);
          showToast("Location timer khatam — Loc OFF ho gayi.");
        }, mins * 60 * 1000);
        showToast(`Location ${mins >= 60 ? mins / 60 + " ghante" : mins + " min"} baad OFF hogi.`);
      }
    });
  });

  function createAvatarIcon(member) {
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(member.color) ? member.color : "#2563eb";
    const wrapper = document.createElement("div");
    wrapper.className = "custom-marker";
    const badge = document.createElement("div");
    badge.className = "marker-badge";
    badge.style.background = safeColor;
    badge.textContent = getInitials(member.name);
    const label = document.createElement("div");
    label.className = "marker-label";
    const bat = typeof member.battery === "number" ? ` ${member.battery}%` : "";
    label.textContent = `${member.deviceId === state.deviceId ? "Aap" : member.name.slice(0, 10)}${bat}`;
    wrapper.append(badge, label);
    return L.divIcon({ html: wrapper.outerHTML, className: "", iconSize: [0, 0], iconAnchor: [0, 0] });
  }

  function updateMapMarkers() {
    if (!state.map) return;
    const activeIds = new Set();
    let count = 0;

    state.members.forEach((m) => {
      if (!m.sharingLocation || !m.location) return;
      count++;
      activeIds.add(m.deviceId);

      const latlng = [m.location.lat, m.location.lng];
      const popupEl = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = m.deviceId === state.deviceId ? `${m.name} (Aap)` : m.name;
      const meta = document.createElement("div");
      meta.style.fontSize = "12px";
      const dist = m.deviceId !== state.deviceId ? formatDistance(m.location.lat, m.location.lng) : "";
      const bat = typeof m.battery === "number" ? ` • 🔋${m.battery}%` : "";
      const spd = formatSpeed(m.location.speed);
      meta.textContent = `${formatAgo(m.location.updatedAt)}${dist ? " • " + dist : ""}${bat}${spd ? " • " + spd : ""}`;
      popupEl.append(title, meta);

      if (m.deviceId !== state.deviceId) {
        const dir = document.createElement("a");
        dir.href = `https://www.google.com/maps/dir/?api=1&destination=${m.location.lat},${m.location.lng}`;
        dir.target = "_blank";
        dir.rel = "noopener";
        dir.style.display = "inline-block";
        dir.style.marginTop = "4px";
        dir.textContent = "🧭 Directions";
        popupEl.appendChild(dir);
      }

      if (state.markers.has(m.deviceId)) {
        const mk = state.markers.get(m.deviceId);
        mk.setLatLng(latlng);
        mk.setPopupContent(popupEl);
      } else {
        const mk = L.marker(latlng, { icon: createAvatarIcon(m) }).bindPopup(popupEl).addTo(state.map);
        state.markers.set(m.deviceId, mk);
      }
    });

    Array.from(state.markers.entries()).forEach(([id, mk]) => {
      if (!activeIds.has(id)) {
        state.map.removeLayer(mk);
        state.markers.delete(id);
      }
    });

    if (state.meetupSpot) {
      if (state.meetupMarker) state.map.removeLayer(state.meetupMarker);
      const mp = document.createElement("div");
      mp.textContent = `📍 Meetup: ${state.meetupSpot.title} (${state.meetupSpot.setBy})`;
      state.meetupMarker = L.marker([state.meetupSpot.lat, state.meetupSpot.lng]).bindPopup(mp).addTo(state.map);
    } else if (state.meetupMarker) {
      state.map.removeLayer(state.meetupMarker);
      state.meetupMarker = null;
    }

    el.mapEmptyBanner.hidden = count > 0 || Boolean(state.meetupSpot);
  }

  function clearAllMarkers() {
    if (!state.map) return;
    state.markers.forEach((mk) => state.map.removeLayer(mk));
    state.markers.clear();
  }

  function fitAllLocations() {
    if (!state.map) return;
    const markers = Array.from(state.markers.values());
    if (state.meetupMarker) markers.push(state.meetupMarker);
    if (!markers.length) return;
    state.hasAutoFitted = true;
    if (markers.length === 1) state.map.setView(markers[0].getLatLng(), 15, { animate: true });
    else state.map.fitBounds(L.featureGroup(markers).getBounds().pad(0.28), { animate: true });
  }

  function focusMember(member) {
    if (!member?.location) return;
    switchTab("map");
    setTimeout(() => {
      ensureMap();
      state.map.invalidateSize();
      state.map.setView([member.location.lat, member.location.lng], 16, { animate: true });
      state.markers.get(member.deviceId)?.openPopup();
    }, 100);
  }

  function focusCoordinates(lat, lng, label) {
    switchTab("map");
    setTimeout(() => {
      ensureMap();
      state.map.invalidateSize();
      if (state.tempPinMarker) state.map.removeLayer(state.tempPinMarker);
      state.tempPinMarker = L.marker([lat, lng]).addTo(state.map);
      const p = document.createElement("div");
      p.textContent = label;
      state.tempPinMarker.bindPopup(p).openPopup();
      state.map.setView([lat, lng], 16, { animate: true });
    }, 100);
  }

  // ===== BATTERY & LOCATION =====
  async function reportBattery() {
    if (!navigator.getBattery) return;
    try {
      const bat = await navigator.getBattery();
      const send = () => socket.emit("member:battery", { level: Math.round(bat.level * 100) });
      send();
      bat.addEventListener("levelchange", send);
    } catch {}
  }

  function updateLocationToggleUI() {
    el.locationToggleBtn.classList.toggle("active", state.sharingLocation);
    el.locationToggleBtn.setAttribute("aria-pressed", String(state.sharingLocation));
    el.locationToggleLabel.textContent = state.sharingLocation ? "Loc ON" : "Loc OFF";
  }

  async function maybeAutoResumeLocation() {
    if (state.sharingLocation || !navigator.geolocation) return;
    if (localStorage.getItem("yaarimap_loc_on") !== "1") return;
    let granted = localStorage.getItem("yaarimap_loc_granted") === "1";
    if (navigator.permissions?.query) {
      try {
        const perm = await navigator.permissions.query({ name: "geolocation" });
        if (perm.state === "granted") {
          granted = true;
          localStorage.setItem("yaarimap_loc_granted", "1");
        } else if (perm.state === "denied") return;
      } catch {}
    }
    if (granted) startLocationSharing(true);
  }

  function startLocationSharing(silent = false) {
    if (!navigator.geolocation) return !silent && showToast("GPS support nahi hai.");
    if (state.watchId !== null) return;
    state.sharingLocation = true;
    localStorage.setItem("yaarimap_loc_on", "1");
    updateLocationToggleUI();
    if (!silent) showToast("Live location ON ho rahi hai...");

    state.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        localStorage.setItem("yaarimap_loc_granted", "1");
        const coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          speed: pos.coords.speed,
        };
        state.lastCoords = coords;
        socket.emit("location:update", coords);
      },
      (err) => {
        if (err.code === 1) {
          localStorage.removeItem("yaarimap_loc_granted");
          localStorage.setItem("yaarimap_loc_on", "0");
        }
        stopLocationSharing(true, err.code === 1);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  function stopLocationSharing(emitStop = true, userTurnedOff = true) {
    clearTimeout(state.locationTimerId);
    if (state.watchId !== null) {
      navigator.geolocation.clearWatch(state.watchId);
      state.watchId = null;
    }
    const wasSharing = state.sharingLocation;
    state.sharingLocation = false;
    if (userTurnedOff) localStorage.setItem("yaarimap_loc_on", "0");
    updateLocationToggleUI();
    if (emitStop && wasSharing) {
      socket.emit("location:stop");
      if (userTurnedOff) showToast("Live location OFF kar di gayi.");
    }
  }

  function emitLocationPin(coords) {
    if (state.activeDmPeer) {
      socket.emit("dm:share-location-pin", { ...coords, peerDeviceId: state.activeDmPeer.deviceId });
    } else {
      socket.emit("chat:share-location-pin", coords);
    }
  }

  function sendOneTapLocationPin() {
    if (state.lastCoords) return emitLocationPin(state.lastCoords);
    if (!navigator.geolocation) return showToast("Location support nahi hai.");
    showToast("Current location nikal rahe hain...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
        state.lastCoords = coords;
        emitLocationPin(coords);
      },
      () => showToast("Location access allow karein."),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  }

  // ===== WEBRTC CALLS (with Ringtone & Flip Camera) =====
  function updateActiveCallBanner(callState) {
    state.activeCallState = callState;
    if (!callState || state.inCall) {
      stopRingtone();
      el.activeCallBanner.hidden = true;
      return;
    }
    const callKey = `${callState.startedBy}_${callState.mode}`;
    if (state.ignoredCallKey === callKey) {
      el.activeCallBanner.hidden = true;
      return;
    }
    const count = callState.participants?.length || 0;
    const typeLabel = callState.mode === "video" ? "Video Call" : "Audio Call";
    el.activeCallText.textContent = `📞 ${callState.startedByName} ki ${typeLabel} (${count})`;
    el.activeCallBanner.hidden = false;
    startRingtone();
  }

  el.declineCallBtn.addEventListener("click", () => {
    if (state.activeCallState) {
      state.ignoredCallKey = `${state.activeCallState.startedBy}_${state.activeCallState.mode}`;
    }
    stopRingtone();
    el.activeCallBanner.hidden = true;
  });

  function renderCallGrid() {
    el.callGrid.innerHTML = "";
    el.callGrid.appendChild(
      createCallTile("self", `${state.self?.name || "Aap"} (Aap)`, state.self?.color || "#16a34a", state.localStream, state.camEnabled, true)
    );
    state.peers.forEach((peer, id) => {
      const hasVideo = peer.stream && peer.stream.getVideoTracks().some((t) => t.enabled);
      el.callGrid.appendChild(createCallTile(id, peer.name, peer.color, peer.stream, hasVideo, false));
    });
    const total = 1 + state.peers.size;
    el.callSubtitle.textContent = `${total} participant${total === 1 ? "" : "s"}`;
  }

  function createCallTile(id, name, color, stream, showVideo, isLocal) {
    const tile = document.createElement("div");
    tile.className = "call-tile";
    if (stream && showVideo) {
      const v = document.createElement("video");
      v.srcObject = stream;
      v.autoplay = true;
      v.playsInline = true;
      v.muted = isLocal;
      tile.appendChild(v);
    } else {
      const av = document.createElement("div");
      av.className = "call-tile-avatar";
      av.style.background = color || "#2563eb";
      av.textContent = getInitials(name);
      tile.appendChild(av);
      if (stream && !isLocal) {
        const a = document.createElement("audio");
        a.srcObject = stream;
        a.autoplay = true;
        tile.appendChild(a);
      }
    }
    const lbl = document.createElement("div");
    lbl.className = "call-tile-name";
    lbl.textContent = name;
    tile.appendChild(lbl);
    return tile;
  }

  function updateCallControlLabels() {
    el.micLabel.textContent = state.micMuted ? "Unmute" : "Mute";
    el.toggleMicBtn.classList.toggle("off", state.micMuted);
    el.camLabel.textContent = state.camEnabled ? "Cam ON" : "Cam OFF";
    el.toggleCamBtn.classList.toggle("off", !state.camEnabled);
  }

  function createPeerConnection(peerInfo) {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    if (state.localStream) state.localStream.getTracks().forEach((t) => pc.addTrack(t, state.localStream));
    pc.onicecandidate = (e) => {
      if (e.candidate) socket.emit("call:signal", { to: peerInfo.id, signal: { type: "candidate", candidate: e.candidate } });
    };
    pc.ontrack = (e) => {
      const entry = state.peers.get(peerInfo.id);
      if (entry) {
        entry.stream = e.streams[0];
        renderCallGrid();
      }
    };
    state.peers.set(peerInfo.id, { pc, name: peerInfo.name || "Friend", color: peerInfo.color || "#2563eb", stream: null });
    return pc;
  }

  function removePeer(peerId) {
    const entry = state.peers.get(peerId);
    if (!entry) return;
    try { entry.pc.close(); } catch {}
    state.peers.delete(peerId);
    renderCallGrid();
  }

  async function startOrJoinCall(mode) {
    if (!navigator.mediaDevices?.getUserMedia) return showToast("Calling supported nahi hai.");
    if (state.inCall) return;
    stopRingtone();
    const wantVideo = mode === "video";
    try {
      state.localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: wantVideo ? { facingMode: state.facingMode } : false,
      });
    } catch {
      return showToast("Mic/Camera permission allow karein.");
    }
    state.inCall = true;
    state.callMode = mode;
    state.micMuted = false;
    state.camEnabled = wantVideo;
    el.callTitle.textContent = wantVideo ? "Group Video Call" : "Group Audio Call";
    el.callOverlay.hidden = false;
    el.activeCallBanner.hidden = true;
    updateCallControlLabels();
    renderCallGrid();

    socket.emit("call:join", { mode }, async (res) => {
      if (!res?.ok) {
        showToast(res?.error || "Call join fail");
        return endCall();
      }
      for (const peer of res.peers || []) {
        const pc = createPeerConnection(peer);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit("call:signal", { to: peer.id, signal: { type: "offer", sdp: pc.localDescription } });
      }
      renderCallGrid();
    });
  }

  async function flipCamera() {
    if (!state.localStream || !state.inCall) return;
    state.facingMode = state.facingMode === "user" ? "environment" : "user";
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: state.facingMode } });
      const newTrack = newStream.getVideoTracks()[0];
      const oldTracks = state.localStream.getVideoTracks();
      oldTracks.forEach((t) => {
        state.localStream.removeTrack(t);
        t.stop();
      });
      state.localStream.addTrack(newTrack);
      state.camEnabled = true;

      for (const entry of state.peers.values()) {
        const sender = entry.pc.getSenders().find((s) => s.track && s.track.kind === "video");
        if (sender) await sender.replaceTrack(newTrack);
      }
      updateCallControlLabels();
      renderCallGrid();
    } catch {
      showToast("Camera switch nahi hua.");
    }
  }

  function endCall() {
    stopRingtone();
    if (state.inCall) socket.emit("call:leave");
    state.peers.forEach((e) => { try { e.pc.close(); } catch {} });
    state.peers.clear();
    if (state.localStream) {
      state.localStream.getTracks().forEach((t) => t.stop());
      state.localStream = null;
    }
    state.inCall = false;
    state.camEnabled = false;
    el.callOverlay.hidden = true;
    updateActiveCallBanner(state.activeCallState);
  }

  // ===== INVITE =====
  async function copyInviteLink() {
    if (!state.roomCode) return;
    const url = `${window.location.origin}/?room=${encodeURIComponent(state.roomCode)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Rathore Invite", text: `Room Code: ${state.roomCode}\n${url}` });
        return;
      }
    } catch {}
    try {
      await navigator.clipboard.writeText(url);
      showToast("Invite link copy ho gaya!");
    } catch {
      window.prompt("Link copy karein:", url);
    }
  }

  // ===== EVENT LISTENERS =====
  el.navBtns.forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
  el.chatsSearchInput.addEventListener("input", () => {
    state.chatsSearchQuery = el.chatsSearchInput.value;
    renderChatsList();
  });
  el.convBackBtn.addEventListener("click", () => {
    state.activeDmPeer = null;
    switchTab("chats");
  });
  el.chatSearchToggleBtn.addEventListener("click", () => {
    el.chatSearchBar.hidden = !el.chatSearchBar.hidden;
    if (!el.chatSearchBar.hidden) el.chatSearchInput.focus();
  });
  el.chatSearchCloseBtn.addEventListener("click", () => {
    el.chatSearchBar.hidden = true;
    el.chatSearchInput.value = "";
    state.searchQuery = "";
    renderCurrentConversation();
  });
  el.chatSearchInput.addEventListener("input", () => {
    state.searchQuery = el.chatSearchInput.value;
    renderCurrentConversation();
  });

  el.locationToggleBtn.addEventListener("click", () => {
    if (state.sharingLocation) stopLocationSharing(true, true);
    else startLocationSharing(false);
  });
  el.audioCallBtn.addEventListener("click", () => startOrJoinCall("audio"));
  el.videoCallBtn.addEventListener("click", () => startOrJoinCall("video"));
  el.joinActiveCallBtn.addEventListener("click", () => startOrJoinCall(state.activeCallState?.mode || "audio"));
  el.toggleMicBtn.addEventListener("click", () => {
    if (!state.localStream) return;
    state.micMuted = !state.micMuted;
    state.localStream.getAudioTracks().forEach((t) => (t.enabled = !state.micMuted));
    updateCallControlLabels();
  });
  el.toggleCamBtn.addEventListener("click", async () => {
    if (!state.localStream) return;
    const vt = state.localStream.getVideoTracks();
    if (vt.length) {
      state.camEnabled = !state.camEnabled;
      vt.forEach((t) => (t.enabled = state.camEnabled));
      updateCallControlLabels();
      renderCallGrid();
    } else {
      await flipCamera();
    }
  });
  el.flipCamBtn.addEventListener("click", flipCamera);
  el.endCallBtn.addEventListener("click", endCall);

  el.attachMediaBtn.addEventListener("click", () => el.mediaInput.click());
  el.cameraCaptureBtn.addEventListener("click", () => el.cameraInput.click());
  el.mediaInput.addEventListener("change", () => el.mediaInput.files?.[0] && handleMediaFile(el.mediaInput.files[0]));
  el.cameraInput.addEventListener("change", () => el.cameraInput.files?.[0] && handleMediaFile(el.cameraInput.files[0]));
  el.voiceRecordBtn.addEventListener("click", toggleVoiceRecord);

  el.leaveRoomBtn.addEventListener("click", leaveRoom);
  el.copyInviteBtn.addEventListener("click", copyInviteLink);
  el.friendsInviteBtn.addEventListener("click", copyInviteLink);
  el.sendPinBtn.addEventListener("click", sendOneTapLocationPin);
  el.fitAllBtn.addEventListener("click", () => fitAllLocations());

  el.chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = el.chatInput.value.trim();
    if (!text) return;

    if (state.editingMsg) {
      socket.emit("chat:edit", {
        msgId: state.editingMsg.id,
        text,
        peerDeviceId: state.activeDmPeer?.deviceId || null,
      });
      el.chatInput.value = "";
      clearReply();
      return;
    }

    if (state.activeDmPeer) {
      socket.emit("dm:send", { peerDeviceId: state.activeDmPeer.deviceId, text, replyTo: state.replyTo });
    } else {
      socket.emit("chat:send", { text, replyTo: state.replyTo });
    }
    el.chatInput.value = "";
    clearReply();
    socket.emit("chat:typing", false);
  });

  el.chatInput.addEventListener("input", () => {
    socket.emit("chat:typing", el.chatInput.value.trim().length > 0);
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(() => socket.emit("chat:typing", false), 1800);
  });

  // ===== SOCKET EVENTS =====
  socket.on("connect", () => {
    el.connectionDot.classList.add("online");
    if (localStorage.getItem("yaarimap_joined") === "1") {
      const name = localStorage.getItem("yaarimap_name") || state.self?.name || "";
      const room = localStorage.getItem("yaarimap_room") || state.roomCode || "";
      if (name && room) joinRoom(name, room, true);
    }
  });
  socket.on("disconnect", () => el.connectionDot.classList.remove("online"));

  socket.on("chat:message", (msg) => {
    state.groupMessages.push(msg);
    if (state.groupMessages.length > 5000) state.groupMessages.splice(0, state.groupMessages.length - 5000);
    saveRoomBackup();

    const viewingGroup = state.activeTab === "chat" && !state.activeDmPeer;
    if (viewingGroup) {
      appendMessage(msg);
      scrollChatToBottom(msg.senderDeviceId === state.deviceId);
      if (msg.senderDeviceId !== state.deviceId) socket.emit("chat:mark-read", { peerDeviceId: null });
    } else if (msg.type !== "system" && msg.senderDeviceId !== state.deviceId) {
      state.unreadGroup++;
      updateUnreadBadge();
      playChime();
    }
    if (state.activeTab === "chats") renderChatsList();
  });

  socket.on("dm:message", (msg) => {
    const otherId = msg.senderDeviceId === state.deviceId ? msg.recipientDeviceId : msg.senderDeviceId;
    const list = state.dmMessagesCache.get(otherId) || loadDmBackup(otherId);
    list.push(msg);
    state.dmMessagesCache.set(otherId, list);
    saveDmBackup(otherId, list);

    state.dmSummaries[otherId] = {
      text: msgPreviewText(msg),
      timestamp: msg.timestamp,
      senderDeviceId: msg.senderDeviceId,
    };

    const viewingThisDm = state.activeTab === "chat" && state.activeDmPeer?.deviceId === otherId;
    if (viewingThisDm) {
      appendMessage(msg);
      scrollChatToBottom(msg.senderDeviceId === state.deviceId);
      if (msg.senderDeviceId !== state.deviceId) socket.emit("chat:mark-read", { peerDeviceId: otherId });
    } else if (msg.senderDeviceId !== state.deviceId) {
      state.unreadDms.set(otherId, (state.unreadDms.get(otherId) || 0) + 1);
      updateUnreadBadge();
      playChime();
      showToast(`💬 ${msg.senderName}: ${msgPreviewText(msg).slice(0, 35)}`);
    }
    if (state.activeTab === "chats") renderChatsList();
  });

  socket.on("chat:message-updated", ({ peerDeviceId, message }) => {
    if (!message) return;
    if (peerDeviceId) {
      const otherId = state.activeDmPeer?.deviceId || peerDeviceId;
      const list = state.dmMessagesCache.get(otherId) || loadDmBackup(otherId);
      replaceOrAppendMessageInState(list, message);
      state.dmMessagesCache.set(otherId, list);
      saveDmBackup(otherId, list);
      if (state.activeTab === "chat" && state.activeDmPeer) renderCurrentConversation();
    } else {
      replaceOrAppendMessageInState(state.groupMessages, message);
      saveRoomBackup();
      if (state.activeTab === "chat" && !state.activeDmPeer) renderCurrentConversation();
    }
    if (state.activeTab === "chats") renderChatsList();
  });

  socket.on("chat:read-receipt", ({ peerDeviceId, readerId, msgIds }) => {
    if (!Array.isArray(msgIds) || !msgIds.length) return;
    const set = new Set(msgIds);
    const list = peerDeviceId
      ? state.dmMessagesCache.get(peerDeviceId) || []
      : state.groupMessages;
    let changed = false;
    list.forEach((m) => {
      if (set.has(m.id)) {
        m.readBy = Array.isArray(m.readBy) ? m.readBy : [];
        const r = readerId || peerDeviceId;
        if (r && !m.readBy.includes(r)) {
          m.readBy.push(r);
          changed = true;
        }
      }
    });
    if (changed && state.activeTab === "chat") renderCurrentConversation();
  });

  socket.on("room:pinned", (pinned) => {
    state.pinnedMessage = pinned;
    updatePinnedBanner();
  });

  socket.on("meetup:updated", (spot) => {
    state.meetupSpot = spot;
    if (state.map) updateMapMarkers();
  });

  socket.on("expenses:updated", (expenses) => {
    state.expenses = Array.isArray(expenses) ? expenses : [];
    if (!el.expenseModal.hidden) renderExpenses();
  });

  socket.on("chat:typing", ({ id, name, isTyping }) => {
    if (id === state.selfId) return;
    if (isTyping) state.typingUsers.set(id, name);
    else state.typingUsers.delete(id);
    updateTypingUI();
  });

  socket.on("room:members", (payload) => {
    if (!Array.isArray(payload?.members)) return;
    state.members = payload.members;
    state.maxSize = payload.maxSize || state.maxSize;
    renderMembers();
    if (state.activeTab === "chats") renderChatsList();
  });

  socket.on("call:state", (callState) => updateActiveCallBanner(callState || null));
  socket.on("call:peer-joined", ({ peer }) => {
    if (state.inCall && peer && peer.id !== state.selfId && !state.peers.has(peer.id)) {
      createPeerConnection(peer);
      renderCallGrid();
    }
  });
  socket.on("call:peer-left", ({ id }) => removePeer(id));
  socket.on("call:signal", async ({ from, signal }) => {
    if (!state.inCall || !from || !signal) return;
    let entry = state.peers.get(from);
    if (!entry) {
      const m = state.members.find((x) => x.id === from) || { id: from, name: "Friend", color: "#2563eb" };
      createPeerConnection(m);
      entry = state.peers.get(from);
    }
    try {
      if (signal.type === "offer") {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        socket.emit("call:signal", { to: from, signal: { type: "answer", sdp: entry.pc.localDescription } });
      } else if (signal.type === "answer") {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      } else if (signal.type === "candidate" && signal.candidate) {
        await entry.pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
      }
    } catch {}
  });

  // PWA Service Worker & Install
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    el.installPwaBtn.hidden = false;
  });
  el.installPwaBtn.addEventListener("click", async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    el.installPwaBtn.hidden = true;
  });

  setInterval(() => {
    if (state.roomCode && state.members.some((m) => m.sharingLocation)) renderMembers();
  }, 15000);

  initJoinForm();
})();
