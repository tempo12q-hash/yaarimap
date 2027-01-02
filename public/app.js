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
    let id = localStorage.getItem("rathore_device_id");
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem("rathore_device_id", id);
    }
    return id;
  }

  function sanitizePhone(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (digits.length < 10) return "";
    return digits.slice(-10);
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

  // State (pure Mobile Number + Contacts + Groups mode)
  const state = {
    deviceId: getOrCreateDeviceId(),
    selfId: null,
    self: null, // { phone, name, color }
    contacts: [], // array of userPublic objects (includes self + related/connected contacts)
    allUsers: [], // every registered user on the app (count + name + phone)
    outbox: loadJson("rathore_outbox", []), // queued messages awaiting server ack
    groups: [], // array of groupSummary objects
    dmSummaries: {}, // peerPhone -> { text, timestamp, senderPhone }
    messagesCache: new Map(), // `${targetType}:${targetId}` -> msg[]
    activeChat: null, // { targetType: 'dm'|'group', targetId: phone|groupId, name, color }
    unreadCounts: new Map(), // `${targetType}:${targetId}` -> count
    meetupSpot: null,
    expenses: [],
    starredIds: new Set(loadJson("rathore_starred", [])),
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
    typingUsers: new Map(), // key `${targetType}:${targetId}` -> Set<name>
    typingTimer: null,
    deferredInstallPrompt: null,
    activeTab: "chats",
    map: null,
    normalLayer: null,
    satLayer: null,
    isSatellite: false,
    meetupMarker: null,
    tempPinMarker: null,
    markers: new Map(), // phone -> marker
    hasAutoFitted: false,
    soundEnabled: localStorage.getItem("rathore_sound") !== "0",
    // Calls (NO "call chal rhi hai" banner!)
    inCall: false,
    activeCallKey: null,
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
    colorPicker: $("color-picker"),
    otpStep: $("otp-step"),
    otpInput: $("otp-input"),
    otpChangePhoneBtn: $("otp-change-phone-btn"),
    otpResendBtn: $("otp-resend-btn"),
    joinSubmitBtn: $("join-submit-btn"),
    joinError: $("join-error"),
    headerUserPhone: $("header-user-phone"),
    headerUsersCount: $("header-users-count"),
    connectionDot: $("connection-dot"),
    headerContactsBtn: $("header-contacts-btn"),
    locationToggleBtn: $("location-toggle-btn"),
    locationToggleLabel: $("location-toggle-label"),
    leaveRoomBtn: $("leave-room-btn"),
    chatsSearchInput: $("chats-search-input"),
    newGroupBtn: $("new-group-btn"),
    chatsList: $("chats-list"),
    chatsUnreadBadge: $("chats-unread-badge"),
    convBackBtn: $("conv-back-btn"),
    convBarAvatar: $("conv-bar-avatar"),
    convBarName: $("conv-bar-name"),
    convBarSub: $("conv-bar-sub"),
    audioCallBtn: $("audio-call-btn"),
    videoCallBtn: $("video-call-btn"),
    chatAddMemberBtn: $("chat-add-member-btn"),
    chatSearchToggleBtn: $("chat-search-toggle-btn"),
    openGalleryBtn: $("open-gallery-btn"),
    openStarredBtn: $("open-starred-btn"),
    openPollBtn: $("open-poll-btn"),
    chatSearchBar: $("chat-search-bar"),
    chatSearchInput: $("chat-search-input"),
    chatSearchCloseBtn: $("chat-search-close-btn"),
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
    mediaInput: $("media-input"),
    cameraInput: $("camera-input"),
    attachMediaBtn: $("attach-media-btn"),
    cameraCaptureBtn: $("camera-capture-btn"),
    sendPinBtn: $("send-pin-btn"),
    chatInput: $("chat-input"),
    voiceRecordBtn: $("voice-record-btn"),
    mapFriendsStrip: $("map-friends-strip"),
    mapStyleBtn: $("map-style-btn"),
    meetupBtn: $("meetup-btn"),
    fitAllBtn: $("fit-all-btn"),
    mapEmptyBanner: $("map-empty-banner"),
    friendsInviteBtn: $("friends-invite-btn"),
    openContactsBtn: $("open-contacts-btn"),
    openExpensesBtn: $("open-expenses-btn"),
    toggleSoundBtn: $("toggle-sound-btn"),
    tabNewGroupBtn: $("tab-new-group-btn"),
    setPinBtn: $("set-pin-btn"),
    installPwaBtn: $("install-pwa-btn"),
    friendsList: $("friends-list"),
    ownerUsersSection: $("owner-users-section"),
    allUsersCountBadge: $("all-users-count-badge"),
    allUsersList: $("all-users-list"),
    navBtns: Array.from(document.querySelectorAll(".nav-btn")),
    tabPanels: {
      chats: $("tab-chats"),
      chat: $("tab-chat"),
      map: $("tab-map"),
      friends: $("tab-friends"),
    },
    contactsModal: $("contacts-modal"),
    contactsCloseBtn: $("contacts-close-btn"),
    pickContactsBtn: $("pick-contacts-btn"),
    manualPhoneForm: $("manual-phone-form"),
    manualPhoneInput: $("manual-phone-input"),
    contactsResultsList: $("contacts-results-list"),
    groupModal: $("group-modal"),
    groupCloseBtn: $("group-close-btn"),
    groupNameInput: $("group-name-input"),
    groupMembersChecklist: $("group-members-checklist"),
    groupCancelBtn: $("group-cancel-btn"),
    groupSubmitBtn: $("group-submit-btn"),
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
    lightboxClose: $("lightbox-close"),
    lightboxImg: $("lightbox-img"),
  };

  const socket = io({ autoConnect: true });

  // ===== HELPERS =====
  let toastTimeout = null;
  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => el.toast.classList.remove("show"), 2600);
  }

  function threadKey(targetType, targetId) {
    return `${targetType}:${targetId}`;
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

  function saveThreadBackup(targetType, targetId, list) {
    if (!state.self?.phone) return;
    saveJson(`rathore_msg_${state.self.phone}_${targetType}_${targetId}`, (list || []).slice(-500));
  }

  function loadThreadBackup(targetType, targetId) {
    if (!state.self?.phone) return [];
    return loadJson(`rathore_msg_${state.self.phone}_${targetType}_${targetId}`, []);
  }

  function getCachedMessages(targetType, targetId) {
    const key = threadKey(targetType, targetId);
    if (!state.messagesCache.has(key)) {
      state.messagesCache.set(key, loadThreadBackup(targetType, targetId));
    }
    return state.messagesCache.get(key);
  }

  function findContact(phone) {
    return state.contacts.find((c) => c.phone === phone) || null;
  }

  function findGroup(groupId) {
    return state.groups.find((g) => g.id === groupId) || null;
  }

  // ===== AUDIO CHIME =====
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

  // ===== APP LOCK =====
  function checkAppLockOnStart() {
    const savedPin = localStorage.getItem("rathore_app_pin");
    if (savedPin) {
      el.lockScreen.hidden = false;
      el.lockPinInput.value = "";
      el.lockError.hidden = true;
    }
  }

  el.lockUnlockBtn.addEventListener("click", () => {
    const savedPin = localStorage.getItem("rathore_app_pin");
    if (el.lockPinInput.value.trim() === savedPin) {
      el.lockScreen.hidden = true;
      el.lockError.hidden = true;
    } else {
      el.lockError.textContent = "Galat PIN!";
      el.lockError.hidden = false;
    }
  });

  el.setPinBtn.addEventListener("click", () => {
    const existing = localStorage.getItem("rathore_app_pin");
    if (existing) {
      if (window.confirm("App Lock hatana chahte hain?")) {
        localStorage.removeItem("rathore_app_pin");
        el.setPinBtn.textContent = "🔒 App Lock";
        showToast("App Lock hata diya gaya.");
      }
      return;
    }
    const pin = window.prompt("Naya 4-digit PIN set karein:");
    if (pin && /^\d{4}$/.test(pin.trim())) {
      localStorage.setItem("rathore_app_pin", pin.trim());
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
    localStorage.setItem("rathore_sound", state.soundEnabled ? "1" : "0");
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

  // ===== LOGIN / ONE-TIME SMS OTP VERIFICATION =====
  let otpStepActive = false;
  let resendTimer = null;
  let resendLeft = 0;

  function setOtpStepUI(active) {
    otpStepActive = active;
    if (el.otpStep) el.otpStep.hidden = !active;
    if (el.nameInput) el.nameInput.disabled = active;
    if (el.phoneInput) el.phoneInput.disabled = active;
    if (el.joinSubmitBtn) el.joinSubmitBtn.textContent = active ? "Verify & Shuru Karein" : "OTP Bhejein";
    if (active && el.otpInput) {
      el.otpInput.value = "";
      setTimeout(() => el.otpInput.focus(), 50);
    }
  }

  function startResendCooldown(sec = 30) {
    clearInterval(resendTimer);
    resendLeft = sec;
    const tick = () => {
      if (!el.otpResendBtn) return;
      if (resendLeft > 0) {
        el.otpResendBtn.disabled = true;
        el.otpResendBtn.textContent = `Resend (${resendLeft}s)`;
        resendLeft--;
      } else {
        el.otpResendBtn.disabled = false;
        el.otpResendBtn.textContent = "Resend OTP";
        clearInterval(resendTimer);
      }
    };
    tick();
    resendTimer = setInterval(tick, 1000);
  }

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

  function showJoinError(msg) {
    el.joinError.textContent = msg;
    el.joinError.hidden = false;
  }

  function requestOtpForLogin() {
    el.joinError.hidden = true;
    const name = el.nameInput.value.trim();
    const phone = sanitizePhone(el.phoneInput.value.trim());
    if (!name) return showJoinError("Apna naam likhein.");
    if (!phone) return showJoinError("Valid 10-digit mobile number daalein.");

    if (el.joinSubmitBtn) el.joinSubmitBtn.disabled = true;
    socket.emit("auth:request-otp", { name, phone }, (res) => {
      if (el.joinSubmitBtn) el.joinSubmitBtn.disabled = false;
      if (!res?.ok) return showJoinError(res?.error || "OTP send nahi ho paaya.");
      setOtpStepUI(true);
      startResendCooldown(res.cooldownSec || 30);
      showToast(res.demoOtp ? `Demo OTP: ${res.demoOtp}` : `OTP +91${phone} par bhej diya gaya!`);
    });
  }

  function verifyOtpAndLogin() {
    el.joinError.hidden = true;
    const name = el.nameInput.value.trim();
    const phone = sanitizePhone(el.phoneInput.value.trim());
    const otp = (el.otpInput?.value || "").replace(/\D/g, "");
    if (otp.length !== 6) return showJoinError("6-digit OTP daalein.");

    if (el.joinSubmitBtn) el.joinSubmitBtn.disabled = true;
    socket.emit(
      "auth:verify-otp",
      { name, phone, otp, color: state.selectedColor, deviceId: state.deviceId },
      (res) => {
        if (el.joinSubmitBtn) el.joinSubmitBtn.disabled = false;
        if (!res?.ok) return showJoinError(res?.error || "OTP verify nahi hua.");
        if (res.sessionToken) {
          localStorage.setItem("rathore_session_token", res.sessionToken);
        }
        setOtpStepUI(false);
        clearInterval(resendTimer);
        onAuthenticated(res, false);
      }
    );
  }

  function initLoginForm() {
    updateSoundBtn();
    if (localStorage.getItem("rathore_app_pin")) el.setPinBtn.textContent = "🔒 Lock ON";
    checkAppLockOnStart();

    const savedName = localStorage.getItem("rathore_name") || "";
    const savedPhone = localStorage.getItem("rathore_phone") || "";
    const savedColor = localStorage.getItem("rathore_color");
    const savedToken = localStorage.getItem("rathore_session_token") || "";
    const loggedIn = localStorage.getItem("rathore_logged_in") === "1";

    state.selectedColor =
      savedColor && AVATAR_COLORS.includes(savedColor)
        ? savedColor
        : AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

    initColorPicker();
    el.nameInput.value = savedName;
    el.phoneInput.value = savedPhone;

    el.otpChangePhoneBtn?.addEventListener("click", () => {
      clearInterval(resendTimer);
      setOtpStepUI(false);
      el.joinError.hidden = true;
    });
    el.otpResendBtn?.addEventListener("click", () => {
      if (resendLeft <= 0) requestOtpForLogin();
    });

    el.joinForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (otpStepActive) verifyOtpAndLogin();
      else requestOtpForLogin();
    });

    if (loggedIn && savedToken && savedName && sanitizePhone(savedPhone)) {
      el.joinScreen.hidden = true;
      el.appScreen.hidden = false;
      state.self = { phone: sanitizePhone(savedPhone), name: savedName, color: state.selectedColor };
      el.headerUserPhone.textContent = state.self.phone;
      renderChatsList();
      if (socket.connected) loginWithPhone(savedName, savedPhone, true);
    }
  }

  function onAuthenticated(res, silent) {
    localStorage.setItem("rathore_name", res.self.name);
    localStorage.setItem("rathore_phone", res.self.phone);
    localStorage.setItem("rathore_color", res.self.color);
    localStorage.setItem("rathore_logged_in", "1");

    state.selfId = res.selfId;
    state.self = res.self;
    state.contacts = res.contacts || [];
    state.allUsers = Array.isArray(res.allUsers) ? res.allUsers : [];
    state.groups = res.groups || [];
    state.dmSummaries = res.dmSummaries || {};
    state.meetupSpot = res.meetupSpot || null;
    state.expenses = res.expenses || [];
    state.hasAutoFitted = false;

    el.headerUserPhone.textContent = res.self.phone;
    el.joinScreen.hidden = true;
    el.appScreen.hidden = false;

    renderChatsList();
    renderContactsTab();
    renderAllUsersSection();
    flushOutbox();

    if (state.activeChat) {
      const cur = state.activeChat;
      socket.emit("chat:open", { targetType: cur.targetType, targetId: cur.targetId }, (openRes) => {
        if (!openRes?.ok) return;
        const merged = mergeMessages(
          getCachedMessages(cur.targetType, cur.targetId),
          openRes.messages || []
        );
        state.messagesCache.set(threadKey(cur.targetType, cur.targetId), merged);
        saveThreadBackup(cur.targetType, cur.targetId, merged);
        if (
          state.activeTab === "chat" &&
          state.activeChat?.targetType === cur.targetType &&
          state.activeChat?.targetId === cur.targetId
        ) {
          renderCurrentConversation();
        }
      });
    }

    reportBattery();
    maybeAutoResumeLocation();
    maybeAutoSyncNativeContacts();

    if (!silent) {
      switchTab("chats");
      showToast(`Verified! Welcome ${res.self.name} ✅`);
    }
  }

  function loginWithPhone(name, rawPhone, silent = false) {
    el.joinError.hidden = true;
    const phone = sanitizePhone(rawPhone);
    const sessionToken = localStorage.getItem("rathore_session_token") || "";
    if (!name || !phone || !sessionToken) {
      el.appScreen.hidden = true;
      el.joinScreen.hidden = false;
      setOtpStepUI(false);
      return;
    }

    socket.emit(
      "auth:login",
      { name, phone, color: state.selectedColor, deviceId: state.deviceId, sessionToken },
      (res) => {
        if (!res || !res.ok) {
          localStorage.removeItem("rathore_logged_in");
          localStorage.removeItem("rathore_session_token");
          el.appScreen.hidden = true;
          el.joinScreen.hidden = false;
          setOtpStepUI(false);
          return showJoinError(res?.error || "Security ke liye OTP verify karein.");
        }
        onAuthenticated(res, silent);
      }
    );
  }

  function logoutAccount() {
    if (state.inCall) endCall();
    stopLocationSharing(false, true);
    socket.emit("auth:logout");
    localStorage.removeItem("rathore_logged_in");
    localStorage.removeItem("rathore_session_token");
    state.self = null;
    state.contacts = [];
    state.allUsers = [];
    state.groups = [];
    state.activeChat = null;
    state.unreadCounts.clear();
    updateUnreadBadge();
    renderAllUsersSection();
    clearAllMarkers();
    setOtpStepUI(false);
    el.appScreen.hidden = true;
    el.joinScreen.hidden = false;
    showToast("Aap logout ho gaye.");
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
    } else if (tabName === "friends") {
      renderContactsTab();
      renderAllUsersSection();
      if (state.self?.isOwner) {
        socket.emit("users:list", {}, (res) => {
          if (res?.ok && Array.isArray(res.users)) {
            state.allUsers = res.users;
            renderAllUsersSection();
          }
        });
      }
    } else if (tabName === "chat") {
      scrollChatToBottom(false);
    }
  }

  function updateUnreadBadge() {
    let total = 0;
    state.unreadCounts.forEach((n) => (total += n));
    if (total > 0) {
      el.chatsUnreadBadge.textContent = total > 99 ? "99+" : String(total);
      el.chatsUnreadBadge.hidden = false;
    } else {
      el.chatsUnreadBadge.hidden = true;
    }
  }

  // ===== WHATSAPP-STYLE CHATS HOME PAGE (Groups + 1-on-1 Contacts line by line) =====
  function renderChatsList() {
    const q = state.chatsSearchQuery.toLowerCase().trim();
    el.chatsList.innerHTML = "";

    const rows = [];

    // Add all Groups
    state.groups.forEach((grp) => {
      rows.push({
        type: "group",
        id: grp.id,
        name: grp.name,
        color: "#16a34a",
        online: grp.members.some((m) => m.phone !== state.self?.phone && m.online),
        preview: grp.lastMessage
          ? `${grp.lastMessage.type === "system" ? "" : grp.lastMessage.senderName + ": "}${grp.lastMessage.text}`
          : `${grp.members.length} members`,
        timestamp: grp.lastMessage?.timestamp || grp.createdAt || 0,
        unread: state.unreadCounts.get(threadKey("group", grp.id)) || 0,
        group: grp,
      });
    });

    // Add all connected Contacts (except self)
    state.contacts
      .filter((c) => c.phone && c.phone !== state.self?.phone)
      .forEach((c) => {
        const sum = state.dmSummaries[c.phone];
        const dist = c.sharingLocation && c.location ? formatDistance(c.location.lat, c.location.lng) : "";
        rows.push({
          type: "dm",
          id: c.phone,
          name: c.name,
          phone: c.phone,
          color: c.color || "#2563eb",
          online: Boolean(c.online),
          preview: sum
            ? sum.text
            : c.online
            ? `Online${dist ? " • " + dist : ""}`
            : c.lastSeen
            ? `Last seen ${formatAgo(c.lastSeen)}`
            : c.phone,
          timestamp: sum?.timestamp || 0,
          unread: state.unreadCounts.get(threadKey("dm", c.phone)) || 0,
          contact: c,
        });
      });

    const filtered = rows
      .filter((r) => !q || r.name.toLowerCase().includes(q) || (r.phone && r.phone.includes(q)))
      .sort((a, b) => {
        if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
        return Number(b.online) - Number(a.online);
      });

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.style.padding = "32px 20px";
      empty.style.textAlign = "center";
      empty.style.color = "#64748b";
      empty.innerHTML = `
        <div style="font-size:2rem;margin-bottom:8px;">📱</div>
        <div style="font-weight:700;color:#0f172a;margin-bottom:6px;">Abhi koi contact connect nahi hai</div>
        <div style="font-size:0.84rem;margin-bottom:14px;">Phone Contacts se connect karein ya 10-digit mobile number add karein!</div>
      `;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary";
      btn.textContent = "📇 Contacts Se Connect Karein";
      btn.addEventListener("click", () => (el.contactsModal.hidden = false));
      empty.appendChild(btn);
      el.chatsList.appendChild(empty);
      return;
    }

    filtered.forEach((item) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "chat-list-row";
      row.innerHTML = `
        <div class="chat-row-avatar-wrap">
          <div class="chat-row-avatar"></div>
          ${item.online ? '<span class="chat-row-online-dot"></span>' : ""}
        </div>
        <div class="chat-row-main">
          <div class="chat-row-top">
            <span class="chat-row-name"></span>
            <span class="chat-row-time"></span>
          </div>
          <div class="chat-row-bottom">
            <span class="chat-row-preview"></span>
            <span class="unread-pill" ${item.unread > 0 ? "" : "hidden"}>${item.unread}</span>
          </div>
        </div>
      `;
      const av = row.querySelector(".chat-row-avatar");
      av.style.background = item.color;
      av.textContent = item.type === "group" ? "👥" : getInitials(item.name);
      row.querySelector(".chat-row-name").textContent = item.name;
      row.querySelector(".chat-row-time").textContent = item.timestamp ? formatTime(item.timestamp) : "";
      row.querySelector(".chat-row-preview").textContent = item.preview;
      row.addEventListener("click", () => {
        if (item.type === "group") openGroupChat(item.group);
        else openDmChat(item.contact);
      });
      el.chatsList.appendChild(row);
    });
  }

  // ===== OPEN CONVERSATIONS =====
  function openGroupChat(grp) {
    if (!grp) return;
    state.activeChat = { targetType: "group", targetId: grp.id, name: grp.name, color: "#16a34a" };
    state.unreadCounts.delete(threadKey("group", grp.id));
    state.searchQuery = "";
    el.chatSearchBar.hidden = true;
    el.chatSearchInput.value = "";
    clearReply();
    updateUnreadBadge();

    el.convBarAvatar.textContent = "👥";
    el.convBarAvatar.style.background = "#16a34a";
    el.convBarName.textContent = grp.name;
    el.convBarSub.textContent = `${grp.members.length} members`;
    el.openPollBtn.hidden = false;
    el.chatAddMemberBtn.hidden = false;
    el.chatInput.placeholder = `${grp.name} mein likhein...`;
    updatePinnedBanner(grp.pinnedMessage || null);

    renderCurrentConversation();
    switchTab("chat");

    socket.emit("chat:open", { targetType: "group", targetId: grp.id }, (res) => {
      if (!res?.ok) return;
      const merged = mergeMessages(getCachedMessages("group", grp.id), res.messages || []);
      state.messagesCache.set(threadKey("group", grp.id), merged);
      saveThreadBackup("group", grp.id, merged);
      if (state.activeChat?.targetType === "group" && state.activeChat.targetId === grp.id) {
        updatePinnedBanner(res.pinnedMessage || null);
        renderCurrentConversation();
        socket.emit("chat:mark-read", { targetType: "group", targetId: grp.id });
      }
    });
  }

  function openDmChat(contact) {
    if (!contact || !contact.phone || contact.phone === state.self?.phone) return;
    state.activeChat = {
      targetType: "dm",
      targetId: contact.phone,
      name: contact.name || contact.phone,
      color: contact.color || "#2563eb",
    };
    state.unreadCounts.delete(threadKey("dm", contact.phone));
    state.searchQuery = "";
    el.chatSearchBar.hidden = true;
    el.chatSearchInput.value = "";
    clearReply();
    updateUnreadBadge();

    el.convBarAvatar.textContent = getInitials(state.activeChat.name);
    el.convBarAvatar.style.background = state.activeChat.color;
    el.convBarName.textContent = state.activeChat.name;
    el.convBarSub.textContent = contact.online
      ? "Online"
      : contact.lastSeen
      ? `Last seen ${formatAgo(contact.lastSeen)}`
      : contact.phone;
    el.openPollBtn.hidden = true;
    el.chatAddMemberBtn.hidden = true;
    el.pinnedBanner.hidden = true;
    el.chatInput.placeholder = `${state.activeChat.name} ko message...`;

    renderCurrentConversation();
    switchTab("chat");

    socket.emit("chat:open", { targetType: "dm", targetId: contact.phone }, (res) => {
      if (!res?.ok) return;
      const merged = mergeMessages(getCachedMessages("dm", contact.phone), res.messages || []);
      state.messagesCache.set(threadKey("dm", contact.phone), merged);
      saveThreadBackup("dm", contact.phone, merged);
      if (state.activeChat?.targetType === "dm" && state.activeChat.targetId === contact.phone) {
        renderCurrentConversation();
        socket.emit("chat:mark-read", { targetType: "dm", targetId: contact.phone });
      }
    });
  }

  function mergeMessages(localList, serverList) {
    const map = new Map();
    (localList || []).forEach((m) => m?.id && map.set(m.id, m));
    (serverList || []).forEach((m) => m?.id && map.set(m.id, m));
    return Array.from(map.values()).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  }

  function getActiveMessages() {
    if (!state.activeChat) return [];
    return getCachedMessages(state.activeChat.targetType, state.activeChat.targetId);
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
    updateTypingUI();
    scrollChatToBottom(true);
  }

  // ===== PINNED BANNER =====
  function updatePinnedBanner(pinned) {
    if (!state.activeChat || state.activeChat.targetType !== "group" || !pinned) {
      el.pinnedBanner.hidden = true;
      return;
    }
    el.pinnedText.textContent = `📌 ${pinned.senderName}: ${pinned.text}`;
    el.pinnedBanner.hidden = false;
  }

  el.unpinBtn.addEventListener("click", () => {
    if (state.activeChat?.targetType === "group") {
      socket.emit("chat:pin", { targetType: "group", targetId: state.activeChat.targetId, msgId: null });
    }
  });

  // ===== REPLY & ACTION SHEET =====
  function setReply(msg) {
    state.replyTo = { id: msg.id, senderName: msg.senderName || "Friend", text: msgPreviewText(msg).slice(0, 100) };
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
    const isMine = msg.senderPhone === state.self?.phone;
    el.actEdit.hidden = !isMine || msg.type !== "text" || msg.deleted;
    el.actDelete.hidden = !isMine || msg.deleted;
    el.actPin.hidden = state.activeChat?.targetType !== "group" || msg.deleted;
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
      if (!state.actionTargetMsg || !state.activeChat) return;
      socket.emit("chat:react", {
        targetType: state.activeChat.targetType,
        targetId: state.activeChat.targetId,
        msgId: state.actionTargetMsg.id,
        emoji: btn.dataset.emoji,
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
    saveJson("rathore_starred", Array.from(state.starredIds));
    closeActionSheet();
  });

  el.actPin.addEventListener("click", () => {
    if (state.actionTargetMsg && state.activeChat?.targetType === "group") {
      socket.emit("chat:pin", {
        targetType: "group",
        targetId: state.activeChat.targetId,
        msgId: state.actionTargetMsg.id,
      });
    }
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
    if (!m || !state.activeChat) return;
    if (!window.confirm("Kya aap yeh message sabke liye delete karna chahte hain?")) {
      closeActionSheet();
      return;
    }
    socket.emit("chat:delete", {
      targetType: state.activeChat.targetType,
      targetId: state.activeChat.targetId,
      msgId: m.id,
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

    const isSelf = msg.senderPhone === state.self?.phone;
    row.className = `msg-row ${isSelf ? "self" : "other"}`;

    if (!isSelf && state.activeChat?.targetType === "group") {
      const sender = document.createElement("div");
      sender.className = "msg-sender";
      sender.style.color = msg.senderColor || "#0284c7";
      sender.textContent = String(msg.senderName ?? "");
      row.appendChild(sender);
    }

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";
    bubble.addEventListener("click", (e) => {
      if (e.target.closest("button, a, img, video, audio")) return;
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
        const voted = (opt.votes || []).includes(state.self?.phone);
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
          if (state.activeChat?.targetType === "group") {
            socket.emit("chat:vote-poll", {
              targetId: state.activeChat.targetId,
              msgId: msg.id,
              optionId: opt.id,
            });
          }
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
      dirLink.textContent = "🧭 Directions";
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
      if (msg.pending) {
        tick.className = "msg-tick";
        tick.textContent = "⏳";
      } else {
        const othersRead = (msg.readBy || []).some((p) => p !== state.self?.phone);
        tick.className = `msg-tick${othersRead ? " read" : ""}`;
        tick.textContent = othersRead ? "✓✓" : "✓";
      }
      metaRow.appendChild(tick);
    }

    bubble.appendChild(metaRow);
    row.appendChild(bubble);

    if (msg.reactions && Object.keys(msg.reactions).length > 0 && !msg.deleted) {
      const rBar = document.createElement("div");
      rBar.className = "msg-reactions";
      Object.entries(msg.reactions).forEach(([emoji, usersList]) => {
        if (!Array.isArray(usersList) || usersList.length === 0) return;
        const p = document.createElement("button");
        p.type = "button";
        p.className = `reaction-pill${usersList.includes(state.self?.phone) ? " mine" : ""}`;
        p.textContent = `${emoji} ${usersList.length}`;
        p.addEventListener("click", () => {
          if (!state.activeChat) return;
          socket.emit("chat:react", {
            targetType: state.activeChat.targetType,
            targetId: state.activeChat.targetId,
            msgId: msg.id,
            emoji,
          });
        });
        rBar.appendChild(p);
      });
      row.appendChild(rBar);
    }

    el.messagesContainer.appendChild(row);
  }

  function scrollChatToBottom(force) {
    const c = el.messagesContainer;
    if (force || c.scrollHeight - c.scrollTop - c.clientHeight < 150) {
      c.scrollTop = c.scrollHeight;
    }
  }

  function updateTypingUI() {
    if (!state.activeChat) {
      el.typingIndicator.hidden = true;
      return;
    }
    const key = threadKey(state.activeChat.targetType, state.activeChat.targetId);
    const set = state.typingUsers.get(key);
    const names = set ? Array.from(set) : [];
    if (!names.length) {
      el.typingIndicator.hidden = true;
      return;
    }
    el.typingIndicator.hidden = false;
    el.typingIndicator.textContent =
      names.length === 1 ? `${names[0]} likh rahe hain...` : `${names.slice(0, 2).join(", ")} likh rahe hain...`;
  }

  // ===== IMAGE COMPRESSION & UPLOAD =====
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
    if (!blob || state.isUploading || !state.activeChat) return;
    if (blob.size > 20 * 1024 * 1024) return showToast("File 20 MB se chhoti honi chahiye.");

    state.isUploading = true;
    showToast(
      mimeType.startsWith("video/")
        ? "Video bhej rahe hain..."
        : mimeType.startsWith("audio/")
        ? "Voice note bhej rahe hain..."
        : "Photo bhej rahe hain..."
    );

    try {
      const res = await fetch("/api/upload", {
        method: "POST",
        headers: { "Content-Type": mimeType },
        body: blob,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return showToast(data.error || "Upload fail ho gaya.");

      socket.emit("chat:send-media", {
        targetType: state.activeChat.targetType,
        targetId: state.activeChat.targetId,
        url: data.url,
        mediaType: data.mediaType,
        caption: captionText,
        replyTo: state.replyTo,
      });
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

  const DIRECT_APK_URL =
    "https://github.com/tempo12q-hash/yaarimap/releases/latest/download/RAJWADEE.apk";

  // ===== PHONE CONTACTS AUTO-CONNECT & SMS/WHATSAPP INVITE =====
  function buildInviteMessage() {
    return `RAJWADEE App direct download karo (1-tap APK):\n${DIRECT_APK_URL}\n\nInstall karke apna 10-digit mobile number daalo aur direct chat, call & live location share karo!`;
  }

  function renderContactResults(results) {
    el.contactsResultsList.innerHTML = "";
    if (!results || !results.length) {
      el.contactsResultsList.textContent = "Koi contact nahi mila.";
      return;
    }

    const inviteMsg = buildInviteMessage();
    const registeredList = results.filter((r) => r.registered && r.member && r.member.phone !== state.self?.phone);
    const unregisteredList = results.filter((r) => !r.registered && r.phone);

    const addSectionHeading = (text) => {
      const h = document.createElement("div");
      h.style.fontSize = "0.75rem";
      h.style.fontWeight = "700";
      h.style.color = "#475569";
      h.style.marginTop = "6px";
      h.style.textTransform = "uppercase";
      h.textContent = text;
      el.contactsResultsList.appendChild(h);
    };

    const appendRow = (item) => {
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
        ? `${item.phone} • App par hain (Connected ✅)`
        : `${item.rawPhone || item.phone} • App nahi hai`;
      info.append(title, sub);

      const actions = document.createElement("div");
      actions.className = "friend-actions";

      if (item.registered && item.member && item.member.phone !== state.self?.phone) {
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
    };

    if (registeredList.length > 0) {
      addSectionHeading(`✅ RAJWADEE par hain (${registeredList.length})`);
      registeredList.forEach(appendRow);
    }

    if (unregisteredList.length > 0) {
      addSectionHeading(`📲 Invite bhejein (${unregisteredList.length})`);
      unregisteredList.slice(0, 150).forEach(appendRow);
    }
  }

  function checkAndConnectContacts(list, silentToast = false) {
    socket.emit("contacts:check", { contacts: list, autoConnect: true }, (res) => {
      if (!res?.ok) {
        if (!silentToast) showToast("Contacts check fail hua.");
        return;
      }
      if (Array.isArray(res.contacts)) {
        state.contacts = res.contacts;
        renderChatsList();
        renderContactsTab();
      }
      if (!silentToast) {
        const found = (res.results || []).filter((r) => r.registered).length;
        showToast(
          found > 0
            ? `${found} contact(s) RAJWADEE par mil gaye ✅`
            : `${(res.results || []).length} contacts check ho gaye!`
        );
      }
      renderContactResults(res.results || []);
    });
  }

  function getNativeContactsPlugin() {
    return window.Capacitor?.Plugins?.ContactsReader || null;
  }

  async function maybeAutoSyncNativeContacts() {
    const nativePlugin = getNativeContactsPlugin();
    if (!nativePlugin || typeof nativePlugin.hasPermission !== "function") return;
    try {
      const perm = await nativePlugin.hasPermission();
      if (perm?.granted) {
        const data = await nativePlugin.getContacts();
        if (Array.isArray(data?.contacts) && data.contacts.length > 0) {
          checkAndConnectContacts(data.contacts, true);
        }
      }
    } catch {}
  }

  el.headerContactsBtn.addEventListener("click", () => (el.contactsModal.hidden = false));
  el.openContactsBtn.addEventListener("click", () => (el.contactsModal.hidden = false));
  el.contactsCloseBtn.addEventListener("click", () => (el.contactsModal.hidden = true));

  el.pickContactsBtn.addEventListener("click", async () => {
    const nativePlugin = getNativeContactsPlugin();
    if (nativePlugin) {
      try {
        showToast("Contacts load ho rahe hain...");
        const data = await nativePlugin.getContacts();
        const list = Array.isArray(data?.contacts) ? data.contacts : [];
        if (list.length > 0) {
          checkAndConnectContacts(list, false);
        } else {
          showToast("Phone mein koi 10-digit contact number nahi mila.");
        }
      } catch (err) {
        const msg = String(err?.message || err || "");
        if (msg.includes("PERMISSION_DENIED")) {
          showToast("Settings → Apps → RAJWADEE → Permissions → Contacts → Allow karein.");
        } else {
          showToast("Naya APK install karke ya niche number likh kar Check karein.");
          el.manualPhoneInput.focus();
        }
      }
      return;
    }

    if ("contacts" in navigator && "ContactsManager" in window) {
      try {
        const picked = await navigator.contacts.select(["name", "tel"], { multiple: true });
        const normalized = [];
        for (const c of picked || []) {
          const name = (c.name && c.name[0]) || "Contact";
          for (const tel of c.tel || []) normalized.push({ name, phone: tel });
        }
        if (normalized.length > 0) checkAndConnectContacts(normalized, false);
        else showToast("Koi number select nahi hua.");
      } catch {
        showToast("Niche 10-digit number likh kar Check dabayein.");
        el.manualPhoneInput.focus();
      }
    } else {
      showToast("Niche 10-digit mobile number likh kar Check dabayein.");
      el.manualPhoneInput.focus();
    }
  });

  el.manualPhoneForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = el.manualPhoneInput.value.trim();
    if (!raw) return;
    checkAndConnectContacts([{ name: raw, phone: raw }]);
    el.manualPhoneInput.value = "";
  });

  // ===== CREATE GROUP MODAL =====
  function openCreateGroupModal() {
    el.groupNameInput.value = "";
    el.groupMembersChecklist.innerHTML = "";
    const others = state.contacts.filter((c) => c.phone && c.phone !== state.self?.phone);
    if (!others.length) {
      el.groupMembersChecklist.textContent = "Pehle kuch contacts add/connect karein (Contacts button se).";
    } else {
      others.forEach((c) => {
        const row = document.createElement("label");
        row.className = "expense-row";
        row.style.cursor = "pointer";
        const left = document.createElement("div");
        left.textContent = `${c.name} (${c.phone})`;
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = c.phone;
        row.append(left, cb);
        el.groupMembersChecklist.appendChild(row);
      });
    }
    el.groupModal.hidden = false;
  }

  el.newGroupBtn.addEventListener("click", openCreateGroupModal);
  el.tabNewGroupBtn.addEventListener("click", openCreateGroupModal);
  el.groupCloseBtn.addEventListener("click", () => (el.groupModal.hidden = true));
  el.groupCancelBtn.addEventListener("click", () => (el.groupModal.hidden = true));
  el.groupSubmitBtn.addEventListener("click", () => {
    const name = el.groupNameInput.value.trim();
    const memberPhones = Array.from(el.groupMembersChecklist.querySelectorAll("input:checked")).map((i) => i.value);
    socket.emit("group:create", { name, memberPhones }, (res) => {
      if (!res?.ok) return showToast(res?.error || "Group nahi bana.");
      el.groupModal.hidden = true;
      upsertGroup(res.group);
      openGroupChat(res.group);
    });
  });

  el.chatAddMemberBtn.addEventListener("click", () => {
    if (state.activeChat?.targetType !== "group") return;
    const raw = window.prompt("Friend ka 10-digit mobile number daalein:");
    if (!raw) return;
    socket.emit(
      "group:add-member",
      { groupId: state.activeChat.targetId, phone: raw.trim() },
      (res) => {
        if (!res?.ok) return showToast(res?.error || "Add nahi ho paaya.");
        upsertGroup(res.group);
        el.convBarSub.textContent = `${res.group.members.length} members`;
        showToast("Member add ho gaya!");
      }
    );
  });

  function upsertGroup(grp) {
    if (!grp?.id) return;
    const idx = state.groups.findIndex((g) => g.id === grp.id);
    if (idx >= 0) state.groups[idx] = grp;
    else state.groups.unshift(grp);
    renderChatsList();
  }

  // ===== POLLS, GALLERY, STARRED, EXPENSES =====
  el.openPollBtn.addEventListener("click", () => (el.pollModal.hidden = false));
  el.pollCancelBtn.addEventListener("click", () => (el.pollModal.hidden = true));
  el.pollSubmitBtn.addEventListener("click", () => {
    if (state.activeChat?.targetType !== "group") return;
    const question = el.pollQuestion.value.trim();
    const options = [el.pollOpt1.value, el.pollOpt2.value, el.pollOpt3.value, el.pollOpt4.value]
      .map((x) => x.trim())
      .filter(Boolean);
    socket.emit(
      "chat:create-poll",
      { targetType: "group", targetId: state.activeChat.targetId, question, options },
      (res) => {
        if (!res?.ok) return showToast(res?.error || "Poll error");
        el.pollQuestion.value = el.pollOpt1.value = el.pollOpt2.value = el.pollOpt3.value = el.pollOpt4.value = "";
        el.pollModal.hidden = true;
      }
    );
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
    if (!starred.length) el.infoModalBody.textContent = "Koi starred message nahi hai.";
    else {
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

  function renderExpenses() {
    el.expenseList.innerHTML = "";
    const total = state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    const peopleCount = Math.max(1, state.contacts.length);
    const perPerson = total / peopleCount;
    el.expenseSummary.textContent = `Total Kharcha: ₹${total.toFixed(2)} • ${peopleCount} log • Har kisi ka hissa: ₹${perPerson.toFixed(2)}`;

    if (!state.expenses.length) {
      el.expenseList.textContent = "Abhi koi kharcha add nahi hua.";
      return;
    }
    state.expenses
      .slice()
      .reverse()
      .forEach((e) => {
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

  // ===== OWNER-ONLY: ALL REGISTERED USERS VIEWER =====
  function renderAllUsersSection() {
    const isOwner = Boolean(state.self?.isOwner);
    if (el.ownerUsersSection) {
      el.ownerUsersSection.hidden = !isOwner;
    }
    if (!isOwner) {
      if (el.headerUsersCount) el.headerUsersCount.textContent = "";
      if (el.allUsersList) el.allUsersList.innerHTML = "";
      return;
    }
    const list = Array.isArray(state.allUsers) ? state.allUsers : [];
    const total = list.length;
    if (el.headerUsersCount) {
      el.headerUsersCount.textContent = total > 0 ? `• ${total} user${total === 1 ? "" : "s"}` : "";
    }
    if (el.allUsersCountBadge) {
      el.allUsersCountBadge.textContent = `${total} total`;
    }
    if (!el.allUsersList) return;
    el.allUsersList.innerHTML = "";
    if (!total) {
      el.allUsersList.textContent = "Abhi koi user register nahi hua.";
      return;
    }

    list.forEach((u) => {
      const card = document.createElement("div");
      card.className = "friend-card";
      const info = document.createElement("div");
      info.className = "friend-info";

      const av = document.createElement("div");
      av.className = "avatar";
      av.style.background = u.color || "#2563eb";
      av.textContent = getInitials(u.name);

      const tw = document.createElement("div");
      const nd = document.createElement("div");
      nd.className = "friend-name";
      nd.textContent = u.phone === state.self?.phone ? `${u.name} (Aap)` : u.name;
      const sd = document.createElement("div");
      sd.className = `friend-status${u.online ? " sharing" : ""}`;
      sd.textContent = `${u.phone} • ${u.online ? "Online 🟢" : u.lastSeen ? `Last seen ${formatAgo(u.lastSeen)}` : "Offline"}`;
      tw.append(nd, sd);
      info.append(av, tw);
      card.appendChild(info);

      if (u.phone && u.phone !== state.self?.phone) {
        const actions = document.createElement("div");
        actions.className = "friend-actions";
        const chatBtn = document.createElement("button");
        chatBtn.type = "button";
        chatBtn.className = "btn btn-primary btn-sm";
        chatBtn.textContent = "Chat";
        chatBtn.addEventListener("click", () => openDmChat(u));
        actions.appendChild(chatBtn);
        card.appendChild(actions);
      }
      el.allUsersList.appendChild(card);
    });
  }

  // ===== RELIABLE MESSAGE OUTBOX (Zero Lost Messages) =====
  function saveOutbox() {
    saveJson("rathore_outbox", state.outbox.slice(-100));
  }

  function deliverOutboxItem(item) {
    if (!item || !socket.connected) return;
    socket.emit(
      "chat:send",
      {
        clientId: item.clientId,
        targetType: item.targetType,
        targetId: item.targetId,
        peerName: item.peerName || "",
        text: item.text,
        replyTo: item.replyTo || null,
      },
      (res) => {
        if (res && res.ok) {
          state.outbox = state.outbox.filter((x) => x.clientId !== item.clientId);
          saveOutbox();
          const list = getCachedMessages(item.targetType, item.targetId);
          const idx = list.findIndex((m) => m.id === item.clientId);
          if (idx >= 0) {
            list[idx] = res.message ? { ...res.message, pending: false } : { ...list[idx], pending: false };
          } else if (res.message) {
            list.push({ ...res.message, pending: false });
          }
          state.messagesCache.set(threadKey(item.targetType, item.targetId), list);
          saveThreadBackup(item.targetType, item.targetId, list);
          if (
            state.activeTab === "chat" &&
            state.activeChat?.targetType === item.targetType &&
            state.activeChat?.targetId === item.targetId
          ) {
            renderCurrentConversation();
          }
        } else if (res && res.error) {
          showToast(res.error);
        }
      }
    );
  }

  function flushOutbox() {
    if (!state.outbox.length || !socket.connected) return;
    const copy = state.outbox.slice();
    copy.forEach((item) => deliverOutboxItem(item));
  }

  // ===== CONTACTS TAB & MAP =====
  function renderContactsTab() {
    el.friendsList.innerHTML = "";
    state.contacts.forEach((c) => {
      const card = document.createElement("div");
      card.className = "friend-card";
      const info = document.createElement("div");
      info.className = "friend-info";

      const av = document.createElement("div");
      av.className = "avatar";
      av.style.background = c.color || "#3b82f6";
      av.textContent = getInitials(c.name);

      const tw = document.createElement("div");
      const nd = document.createElement("div");
      nd.className = "friend-name";
      nd.textContent = c.phone === state.self?.phone ? `${c.name} (Aap)` : `${c.name} (${c.phone})`;

      const sd = document.createElement("div");
      sd.className = `friend-status${c.sharingLocation ? " sharing" : ""}`;
      const parts = [c.online ? "Online" : c.lastSeen ? `Last seen ${formatAgo(c.lastSeen)}` : "Offline"];
      if (typeof c.battery === "number") parts.push(`🔋${c.battery}%`);
      if (c.sharingLocation && c.location) {
        const d = formatDistance(c.location.lat, c.location.lng);
        if (d && c.phone !== state.self?.phone) parts.push(d);
        const sp = formatSpeed(c.location.speed);
        if (sp) parts.push(sp);
      }
      sd.textContent = parts.join(" • ");
      tw.append(nd, sd);
      info.append(av, tw);
      card.appendChild(info);

      const actions = document.createElement("div");
      actions.className = "friend-actions";
      if (c.phone !== state.self?.phone) {
        const chatBtn = document.createElement("button");
        chatBtn.type = "button";
        chatBtn.className = "btn btn-primary btn-sm";
        chatBtn.textContent = "Chat";
        chatBtn.addEventListener("click", () => openDmChat(c));
        actions.appendChild(chatBtn);
      }
      if (c.sharingLocation && c.location) {
        const mapBtn = document.createElement("button");
        mapBtn.type = "button";
        mapBtn.className = "btn btn-secondary btn-sm";
        mapBtn.textContent = "Map";
        mapBtn.addEventListener("click", () => focusContact(c));
        actions.appendChild(mapBtn);
      }
      if (actions.children.length) card.appendChild(actions);
      el.friendsList.appendChild(card);
    });

    el.mapFriendsStrip.innerHTML = "";
    state.contacts.forEach((c) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `strip-chip${c.sharingLocation ? "" : " offline"}`;
      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.background = c.sharingLocation ? c.color : "#94a3b8";
      const lbl = document.createElement("span");
      lbl.textContent = c.phone === state.self?.phone ? "Aap" : c.name;
      chip.append(dot, lbl);
      chip.addEventListener("click", () => {
        if (c.sharingLocation && c.location) focusContact(c);
        else showToast(`${c.name} ki live location OFF hai.`);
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
    const title = window.prompt("Meetup spot ka naam:", state.meetupSpot?.title || "Meetup Spot");
    if (title === null) return;
    if (title.trim() === "") return socket.emit("meetup:set", { clear: true });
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
          showToast("Location timer khatam — Loc OFF.");
        }, mins * 60 * 1000);
        showToast(`Location ${mins >= 60 ? mins / 60 + " ghante" : mins + " min"} baad OFF hogi.`);
      }
    });
  });

  function createAvatarIcon(c) {
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : "#2563eb";
    const wrapper = document.createElement("div");
    wrapper.className = "custom-marker";
    const badge = document.createElement("div");
    badge.className = "marker-badge";
    badge.style.background = safeColor;
    badge.textContent = getInitials(c.name);
    const label = document.createElement("div");
    label.className = "marker-label";
    const bat = typeof c.battery === "number" ? ` ${c.battery}%` : "";
    label.textContent = `${c.phone === state.self?.phone ? "Aap" : c.name.slice(0, 10)}${bat}`;
    wrapper.append(badge, label);
    return L.divIcon({ html: wrapper.outerHTML, className: "", iconSize: [0, 0], iconAnchor: [0, 0] });
  }

  function updateMapMarkers() {
    if (!state.map) return;
    const activePhones = new Set();
    let count = 0;

    state.contacts.forEach((c) => {
      if (!c.sharingLocation || !c.location) return;
      count++;
      activePhones.add(c.phone);

      const latlng = [c.location.lat, c.location.lng];
      const popupEl = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = c.phone === state.self?.phone ? `${c.name} (Aap)` : c.name;
      const meta = document.createElement("div");
      meta.style.fontSize = "12px";
      const dist = c.phone !== state.self?.phone ? formatDistance(c.location.lat, c.location.lng) : "";
      const bat = typeof c.battery === "number" ? ` • 🔋${c.battery}%` : "";
      const spd = formatSpeed(c.location.speed);
      meta.textContent = `${formatAgo(c.location.updatedAt)}${dist ? " • " + dist : ""}${bat}${spd ? " • " + spd : ""}`;
      popupEl.append(title, meta);

      if (c.phone !== state.self?.phone) {
        const dir = document.createElement("a");
        dir.href = `https://www.google.com/maps/dir/?api=1&destination=${c.location.lat},${c.location.lng}`;
        dir.target = "_blank";
        dir.rel = "noopener";
        dir.style.display = "inline-block";
        dir.style.marginTop = "4px";
        dir.textContent = "🧭 Directions";
        popupEl.appendChild(dir);
      }

      if (state.markers.has(c.phone)) {
        const mk = state.markers.get(c.phone);
        mk.setLatLng(latlng);
        mk.setPopupContent(popupEl);
      } else {
        const mk = L.marker(latlng, { icon: createAvatarIcon(c) }).bindPopup(popupEl).addTo(state.map);
        state.markers.set(c.phone, mk);
      }
    });

    Array.from(state.markers.entries()).forEach(([phone, mk]) => {
      if (!activePhones.has(phone)) {
        state.map.removeLayer(mk);
        state.markers.delete(phone);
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

  function focusContact(c) {
    if (!c?.location) return;
    switchTab("map");
    setTimeout(() => {
      ensureMap();
      state.map.invalidateSize();
      state.map.setView([c.location.lat, c.location.lng], 16, { animate: true });
      state.markers.get(c.phone)?.openPopup();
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
    if (localStorage.getItem("rathore_loc_on") !== "1") return;
    let granted = localStorage.getItem("rathore_loc_granted") === "1";
    if (navigator.permissions?.query) {
      try {
        const perm = await navigator.permissions.query({ name: "geolocation" });
        if (perm.state === "granted") {
          granted = true;
          localStorage.setItem("rathore_loc_granted", "1");
        } else if (perm.state === "denied") return;
      } catch {}
    }
    if (granted) startLocationSharing(true);
  }

  function startLocationSharing(silent = false) {
    if (!navigator.geolocation) return !silent && showToast("GPS support nahi hai.");
    if (state.watchId !== null) return;
    state.sharingLocation = true;
    localStorage.setItem("rathore_loc_on", "1");
    updateLocationToggleUI();
    if (!silent) showToast("Live location ON ho rahi hai...");

    state.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        localStorage.setItem("rathore_loc_granted", "1");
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
          localStorage.removeItem("rathore_loc_granted");
          localStorage.setItem("rathore_loc_on", "0");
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
    if (userTurnedOff) localStorage.setItem("rathore_loc_on", "0");
    updateLocationToggleUI();
    if (emitStop && wasSharing) {
      socket.emit("location:stop");
      if (userTurnedOff) showToast("Live location OFF kar di gayi.");
    }
  }

  function sendOneTapLocationPin() {
    if (!state.activeChat) return;
    const emitPin = (coords) => {
      socket.emit("chat:share-location-pin", {
        targetType: state.activeChat.targetType,
        targetId: state.activeChat.targetId,
        ...coords,
      });
    };
    if (state.lastCoords) return emitPin(state.lastCoords);
    if (!navigator.geolocation) return showToast("Location support nahi hai.");
    showToast("Current location nikal rahe hain...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
        state.lastCoords = coords;
        emitPin(coords);
      },
      () => showToast("Location access allow karein."),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  }

  // ===== WEBRTC CALLS (No "call chal rhi hai" banner!) =====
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
    el.callSubtitle.textContent = `${total} connected`;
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
    if (!state.activeChat) return showToast("Pehle koi chat kholein.");
    if (!navigator.mediaDevices?.getUserMedia) return showToast("Calling supported nahi hai.");
    if (state.inCall) return;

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
    el.callTitle.textContent = state.activeChat.name;
    el.callOverlay.hidden = false;
    updateCallControlLabels();
    renderCallGrid();

    socket.emit(
      "call:join",
      { targetType: state.activeChat.targetType, targetId: state.activeChat.targetId, mode },
      async (res) => {
        if (!res?.ok) {
          showToast(res?.error || "Call fail");
          return endCall();
        }
        state.activeCallKey = res.callKey;
        for (const peer of res.peers || []) {
          const pc = createPeerConnection(peer);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit("call:signal", { to: peer.id, signal: { type: "offer", sdp: pc.localDescription } });
        }
        renderCallGrid();
      }
    );
  }

  async function flipCamera() {
    if (!state.localStream || !state.inCall) return;
    state.facingMode = state.facingMode === "user" ? "environment" : "user";
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: state.facingMode } });
      const newTrack = newStream.getVideoTracks()[0];
      state.localStream.getVideoTracks().forEach((t) => {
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
    if (state.inCall) socket.emit("call:leave");
    state.peers.forEach((e) => { try { e.pc.close(); } catch {} });
    state.peers.clear();
    if (state.localStream) {
      state.localStream.getTracks().forEach((t) => t.stop());
      state.localStream = null;
    }
    state.inCall = false;
    state.activeCallKey = null;
    state.camEnabled = false;
    el.callOverlay.hidden = true;
  }

  // ===== SHARE APP LINK =====
  async function shareAppLink() {
    const text = buildInviteMessage();
    try {
      if (navigator.share) {
        await navigator.share({ title: "RAJWADEE App Download", text });
        return;
      }
    } catch {}
    try {
      await navigator.clipboard.writeText(DIRECT_APK_URL);
      showToast("Direct APK download link copy ho gaya!");
    } catch {
      window.prompt("Direct APK link copy karein:", DIRECT_APK_URL);
    }
  }

  // ===== EVENT LISTENERS =====
  el.navBtns.forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
  el.chatsSearchInput.addEventListener("input", () => {
    state.chatsSearchQuery = el.chatsSearchInput.value;
    renderChatsList();
  });
  el.convBackBtn.addEventListener("click", () => {
    state.activeChat = null;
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

  el.leaveRoomBtn.addEventListener("click", logoutAccount);
  el.friendsInviteBtn.addEventListener("click", shareAppLink);
  el.sendPinBtn.addEventListener("click", sendOneTapLocationPin);
  el.fitAllBtn.addEventListener("click", () => fitAllLocations());

  el.chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!state.activeChat) return;
    const text = el.chatInput.value.trim();
    if (!text) return;

    if (state.editingMsg) {
      socket.emit("chat:edit", {
        targetType: state.activeChat.targetType,
        targetId: state.activeChat.targetId,
        msgId: state.editingMsg.id,
        text,
      });
      el.chatInput.value = "";
      clearReply();
      return;
    }

    const clientId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const targetType = state.activeChat.targetType;
    const targetId = state.activeChat.targetId;
    const peerName = state.activeChat.name || "";
    const replySnapshot = state.replyTo ? { ...state.replyTo } : null;

    const optimisticMsg = {
      id: clientId,
      type: "text",
      senderPhone: state.self?.phone || "",
      senderName: state.self?.name || "Aap",
      senderColor: state.self?.color || "#16a34a",
      text,
      replyTo: replySnapshot,
      reactions: {},
      readBy: [state.self?.phone || ""],
      pending: true,
      timestamp: Date.now(),
    };

    const list = getCachedMessages(targetType, targetId);
    list.push(optimisticMsg);
    state.messagesCache.set(threadKey(targetType, targetId), list);
    saveThreadBackup(targetType, targetId, list);
    appendMessage(optimisticMsg);
    scrollChatToBottom(true);

    if (targetType === "dm") {
      state.dmSummaries[targetId] = {
        text: msgPreviewText(optimisticMsg),
        timestamp: optimisticMsg.timestamp,
        senderPhone: optimisticMsg.senderPhone,
      };
    }

    const outboxItem = {
      clientId,
      targetType,
      targetId,
      peerName,
      text,
      replyTo: replySnapshot,
      timestamp: optimisticMsg.timestamp,
    };
    state.outbox.push(outboxItem);
    saveOutbox();
    deliverOutboxItem(outboxItem);

    el.chatInput.value = "";
    clearReply();
    socket.emit("chat:typing", {
      targetType,
      targetId,
      isTyping: false,
    });
  });

  el.chatInput.addEventListener("input", () => {
    if (!state.activeChat) return;
    const chat = state.activeChat;
    socket.emit("chat:typing", {
      targetType: chat.targetType,
      targetId: chat.targetId,
      isTyping: el.chatInput.value.trim().length > 0,
    });
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(() => {
      socket.emit("chat:typing", { targetType: chat.targetType, targetId: chat.targetId, isTyping: false });
    }, 1800);
  });

  // ===== SOCKET EVENTS =====
  socket.on("connect", () => {
    el.connectionDot.classList.add("online");
    if (localStorage.getItem("rathore_logged_in") === "1") {
      const name = localStorage.getItem("rathore_name") || state.self?.name || "";
      const phone = localStorage.getItem("rathore_phone") || state.self?.phone || "";
      if (name && sanitizePhone(phone)) loginWithPhone(name, phone, true);
    }
  });
  socket.on("disconnect", () => el.connectionDot.classList.remove("online"));

  socket.on("user:presence", (userPub) => {
    if (!userPub?.phone) return;
    const idx = state.contacts.findIndex((c) => c.phone === userPub.phone);
    if (idx >= 0) state.contacts[idx] = userPub;
    else state.contacts.push(userPub);

    if (state.activeChat?.targetType === "dm" && state.activeChat.targetId === userPub.phone) {
      el.convBarSub.textContent = userPub.online ? "Online" : userPub.lastSeen ? `Last seen ${formatAgo(userPub.lastSeen)}` : userPub.phone;
    }
    if (state.activeTab === "chats") renderChatsList();
    if (state.activeTab === "friends" || state.map) renderContactsTab();
  });

  socket.on("users:updated", (payload) => {
    if (Array.isArray(payload?.users)) {
      state.allUsers = payload.users;
      renderAllUsersSection();
    }
  });

  socket.on("contacts:updated", (list) => {
    if (!Array.isArray(list)) return;
    state.contacts = list;
    renderChatsList();
    renderContactsTab();
  });

  socket.on("group:updated", (grp) => {
    upsertGroup(grp);
    if (state.activeChat?.targetType === "group" && state.activeChat.targetId === grp.id) {
      el.convBarName.textContent = grp.name;
      el.convBarSub.textContent = `${grp.members.length} members`;
      updatePinnedBanner(grp.pinnedMessage || null);
    }
  });

  socket.on("chat:message", ({ targetType, targetId, message }) => {
    if (!message) return;
    const list = getCachedMessages(targetType, targetId);
    const existingIdx = list.findIndex((m) => m.id === message.id);
    let wasPending = false;
    if (existingIdx >= 0) {
      wasPending = Boolean(list[existingIdx].pending);
      list[existingIdx] = { ...message, pending: false };
    } else {
      list.push({ ...message, pending: false });
    }
    state.messagesCache.set(threadKey(targetType, targetId), list);
    saveThreadBackup(targetType, targetId, list);

    if (targetType === "dm") {
      state.dmSummaries[targetId] = {
        text: msgPreviewText(message),
        timestamp: message.timestamp,
        senderPhone: message.senderPhone,
      };
      // Ensure brand-new sender immediately appears in Chats list
      if (targetId && targetId !== state.self?.phone && !findContact(targetId)) {
        state.contacts.push({
          phone: targetId,
          name: message.senderName || targetId,
          color: message.senderColor || "#2563eb",
          online: true,
          lastSeen: Date.now(),
          sharingLocation: false,
        });
      }
    } else {
      const grp = findGroup(targetId);
      if (grp) {
        grp.lastMessage = {
          text: msgPreviewText(message),
          senderName: message.senderName || "",
          type: message.type,
          timestamp: message.timestamp,
        };
      }
    }

    const viewingThis =
      state.activeTab === "chat" &&
      state.activeChat?.targetType === targetType &&
      state.activeChat?.targetId === targetId;

    if (viewingThis) {
      if (existingIdx >= 0 || wasPending) {
        renderCurrentConversation();
      } else {
        appendMessage({ ...message, pending: false });
        scrollChatToBottom(message.senderPhone === state.self?.phone);
      }
      if (message.senderPhone !== state.self?.phone) {
        socket.emit("chat:mark-read", { targetType, targetId });
      }
    } else if (existingIdx < 0 && message.type !== "system" && message.senderPhone !== state.self?.phone) {
      const key = threadKey(targetType, targetId);
      state.unreadCounts.set(key, (state.unreadCounts.get(key) || 0) + 1);
      updateUnreadBadge();
      playChime();
      showToast(`💬 ${message.senderName}: ${msgPreviewText(message).slice(0, 35)}`);
    }
    if (state.activeTab === "chats") renderChatsList();
  });

  socket.on("chat:message-updated", ({ targetType, targetId, message }) => {
    if (!message) return;
    const list = getCachedMessages(targetType, targetId);
    const idx = list.findIndex((m) => m.id === message.id);
    if (idx >= 0) list[idx] = message;
    else list.push(message);
    state.messagesCache.set(threadKey(targetType, targetId), list);
    saveThreadBackup(targetType, targetId, list);

    if (
      state.activeTab === "chat" &&
      state.activeChat?.targetType === targetType &&
      state.activeChat?.targetId === targetId
    ) {
      renderCurrentConversation();
    }
    if (state.activeTab === "chats") renderChatsList();
  });

  socket.on("chat:read-receipt", ({ targetType, targetId, readerPhone, msgIds }) => {
    if (!Array.isArray(msgIds) || !msgIds.length) return;
    const set = new Set(msgIds);
    const list = getCachedMessages(targetType, targetId);
    let changed = false;
    list.forEach((m) => {
      if (set.has(m.id)) {
        m.readBy = Array.isArray(m.readBy) ? m.readBy : [];
        if (readerPhone && !m.readBy.includes(readerPhone)) {
          m.readBy.push(readerPhone);
          changed = true;
        }
      }
    });
    if (
      changed &&
      state.activeTab === "chat" &&
      state.activeChat?.targetType === targetType &&
      state.activeChat?.targetId === targetId
    ) {
      renderCurrentConversation();
    }
  });

  socket.on("group:pinned", ({ groupId, pinned }) => {
    const grp = findGroup(groupId);
    if (grp) grp.pinnedMessage = pinned;
    if (state.activeChat?.targetType === "group" && state.activeChat.targetId === groupId) {
      updatePinnedBanner(pinned);
    }
  });

  socket.on("meetup:updated", (spot) => {
    state.meetupSpot = spot;
    if (state.map) updateMapMarkers();
  });

  socket.on("expenses:updated", (expenses) => {
    state.expenses = Array.isArray(expenses) ? expenses : [];
    if (!el.expenseModal.hidden) renderExpenses();
  });

  socket.on("chat:typing", ({ targetType, targetId, name, isTyping }) => {
    const key = threadKey(targetType, targetId);
    if (!state.typingUsers.has(key)) state.typingUsers.set(key, new Set());
    const set = state.typingUsers.get(key);
    if (isTyping) set.add(name);
    else set.delete(name);
    updateTypingUI();
  });

  // Intentionally NO "call chal rhi hai" banner! Just keep WebRTC peer sync clean.
  socket.on("call:state", () => {});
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
      createPeerConnection({ id: from, name: "Friend", color: "#2563eb" });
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

  // Sync automatically whenever user returns to the app
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (!socket.connected) {
      socket.connect();
      return;
    }
    if (localStorage.getItem("rathore_logged_in") === "1") {
      flushOutbox();
      if (state.self?.isOwner) {
        socket.emit("users:list", {}, (res) => {
          if (res?.ok && Array.isArray(res.users)) {
            state.allUsers = res.users;
            renderAllUsersSection();
          }
        });
      }
      if (state.activeChat) {
        const cur = state.activeChat;
        socket.emit("chat:open", { targetType: cur.targetType, targetId: cur.targetId }, (openRes) => {
          if (!openRes?.ok) return;
          const merged = mergeMessages(
            getCachedMessages(cur.targetType, cur.targetId),
            openRes.messages || []
          );
          state.messagesCache.set(threadKey(cur.targetType, cur.targetId), merged);
          saveThreadBackup(cur.targetType, cur.targetId, merged);
          if (
            state.activeTab === "chat" &&
            state.activeChat?.targetType === cur.targetType &&
            state.activeChat?.targetId === cur.targetId
          ) {
            renderCurrentConversation();
          }
        });
      }
    }
  });

  setInterval(() => {
    if (state.self && state.contacts.some((c) => c.sharingLocation)) {
      renderContactsTab();
    }
  }, 15000);

  initLoginForm();
})();
