(() => {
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

  // State
  const state = {
    deviceId: getOrCreateDeviceId(),
    selfId: null,
    self: null,
    roomCode: "",
    maxSize: 20,
    members: [],
    groupMessages: [],
    activeDmPeer: null, // null = Group Chat, or { deviceId, name, color }
    unreadDms: new Map(), // peerDeviceId -> count
    selectedColor: AVATAR_COLORS[0],
    sharingLocation: false,
    watchId: null,
    lastCoords: null,
    typingUsers: new Map(),
    typingTimer: null,
    deferredInstallPrompt: null,
    activeTab: "chat",
    map: null,
    markers: new Map(),
    hasAutoFitted: false,
    // Call state
    activeCallState: null,
    inCall: false,
    callMode: "audio",
    localStream: null,
    micMuted: false,
    camEnabled: false,
    peers: new Map(), // peerId -> { pc, name, color, stream }
    isUploading: false,
  };

  // DOM
  const el = {
    toast: document.getElementById("toast"),
    joinScreen: document.getElementById("join-screen"),
    appScreen: document.getElementById("app-screen"),
    joinForm: document.getElementById("join-form"),
    nameInput: document.getElementById("name-input"),
    roomInput: document.getElementById("room-input"),
    generateCodeBtn: document.getElementById("generate-code-btn"),
    colorPicker: document.getElementById("color-picker"),
    joinError: document.getElementById("join-error"),
    headerRoomCode: document.getElementById("header-room-code"),
    onlineCount: document.getElementById("online-count"),
    connectionDot: document.getElementById("connection-dot"),
    copyInviteBtn: document.getElementById("copy-invite-btn"),
    friendsInviteBtn: document.getElementById("friends-invite-btn"),
    audioCallBtn: document.getElementById("audio-call-btn"),
    videoCallBtn: document.getElementById("video-call-btn"),
    locationToggleBtn: document.getElementById("location-toggle-btn"),
    locationToggleLabel: document.getElementById("location-toggle-label"),
    leaveRoomBtn: document.getElementById("leave-room-btn"),
    activeCallBanner: document.getElementById("active-call-banner"),
    activeCallText: document.getElementById("active-call-text"),
    joinActiveCallBtn: document.getElementById("join-active-call-btn"),
    messagesContainer: document.getElementById("messages-container"),
    dmBar: document.getElementById("dm-bar"),
    dmBackBtn: document.getElementById("dm-back-btn"),
    dmBarAvatar: document.getElementById("dm-bar-avatar"),
    dmBarName: document.getElementById("dm-bar-name"),
    friendsUnreadBadge: document.getElementById("friends-unread-badge"),
    typingIndicator: document.getElementById("typing-indicator"),
    chatForm: document.getElementById("chat-form"),
    chatInput: document.getElementById("chat-input"),
    mediaInput: document.getElementById("media-input"),
    attachMediaBtn: document.getElementById("attach-media-btn"),
    sendPinBtn: document.getElementById("send-pin-btn"),
    mapFriendsStrip: document.getElementById("map-friends-strip"),
    fitAllBtn: document.getElementById("fit-all-btn"),
    mapEmptyBanner: document.getElementById("map-empty-banner"),
    friendsList: document.getElementById("friends-list"),
    installPwaBtn: document.getElementById("install-pwa-btn"),
    navBtns: Array.from(document.querySelectorAll(".nav-btn")),
    tabPanels: {
      chat: document.getElementById("tab-chat"),
      map: document.getElementById("tab-map"),
      friends: document.getElementById("tab-friends"),
    },
    callOverlay: document.getElementById("call-overlay"),
    callTitle: document.getElementById("call-title"),
    callSubtitle: document.getElementById("call-subtitle"),
    callGrid: document.getElementById("call-grid"),
    toggleMicBtn: document.getElementById("toggle-mic-btn"),
    micLabel: document.getElementById("mic-label"),
    toggleCamBtn: document.getElementById("toggle-cam-btn"),
    camLabel: document.getElementById("cam-label"),
    endCallBtn: document.getElementById("end-call-btn"),
    lightbox: document.getElementById("lightbox"),
    lightboxImg: document.getElementById("lightbox-img"),
    lightboxClose: document.getElementById("lightbox-close"),
  };

  // Socket
  const socket = io({ autoConnect: true });

  // Toast helper
  let toastTimeout = null;
  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("show");
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      el.toast.classList.remove("show");
    }, 2800);
  }

  function escapeText(str) {
    return String(str ?? "");
  }

  function getInitials(name) {
    const parts = String(name || "?")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function formatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function formatAgo(ts) {
    const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (diffSec < 10) return "abhi";
    if (diffSec < 60) return `${diffSec}s pehle`;
    const mins = Math.round(diffSec / 60);
    if (mins < 60) return `${mins}m pehle`;
    return `${Math.round(mins / 60)}h pehle`;
  }

  function generateRoomCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  // Lightbox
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

  // Color picker setup
  function initColorPicker() {
    el.colorPicker.innerHTML = "";
    AVATAR_COLORS.forEach((color) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `color-swatch${color === state.selectedColor ? " selected" : ""}`;
      btn.style.background = color;
      btn.setAttribute("aria-label", `Select color ${color}`);
      btn.addEventListener("click", () => {
        state.selectedColor = color;
        Array.from(el.colorPicker.children).forEach((child) => {
          child.classList.remove("selected");
        });
        btn.classList.add("selected");
      });
      el.colorPicker.appendChild(btn);
    });
  }

  // Load saved preferences & auto-join if already joined once
  function initJoinForm() {
    const savedName = localStorage.getItem("yaarimap_name") || "";
    const savedRoom = localStorage.getItem("yaarimap_room") || "";
    const savedColor = localStorage.getItem("yaarimap_color");
    const hasJoined = localStorage.getItem("yaarimap_joined") === "1";
    const urlRoom = new URLSearchParams(window.location.search).get("room") || "";

    if (savedColor && AVATAR_COLORS.includes(savedColor)) {
      state.selectedColor = savedColor;
    } else {
      state.selectedColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    }

    initColorPicker();
    el.nameInput.value = savedName;
    el.roomInput.value = (urlRoom || savedRoom).toUpperCase().slice(0, 16);

    el.generateCodeBtn.addEventListener("click", () => {
      el.roomInput.value = generateRoomCode();
      showToast("Naya room code ready hai!");
    });

    el.roomInput.addEventListener("input", () => {
      el.roomInput.value = el.roomInput.value
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, "")
        .slice(0, 16);
    });

    el.joinForm.addEventListener("submit", (e) => {
      e.preventDefault();
      joinRoom(el.nameInput.value.trim(), el.roomInput.value.trim(), false);
    });

    // Skip Join screen completely if user already joined before
    if (hasJoined && savedName && savedRoom && (!urlRoom || urlRoom.toUpperCase() === savedRoom.toUpperCase())) {
      el.joinScreen.hidden = true;
      el.appScreen.hidden = false;
      el.headerRoomCode.textContent = savedRoom.toUpperCase();
      state.roomCode = savedRoom.toUpperCase();
      state.self = {
        id: null,
        name: savedName,
        color: state.selectedColor,
      };
      if (socket.connected) {
        joinRoom(savedName, savedRoom, true);
      }
    }
  }

  function showJoinError(msg) {
    el.joinError.textContent = msg;
    el.joinError.hidden = false;
  }

  function clearJoinError() {
    el.joinError.hidden = true;
    el.joinError.textContent = "";
  }

  function joinRoom(name, roomCode, silent = false) {
    clearJoinError();
    if (!name) return showJoinError("Apna naam likhein.");
    if (roomCode.length < 3) return showJoinError("Room code kam se kam 3 characters ka hona chahiye.");

    socket.emit(
      "room:join",
      {
        name,
        roomCode,
        color: state.selectedColor,
        deviceId: state.deviceId,
        silent,
      },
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
        state.members = res.members;
        state.hasAutoFitted = false;

        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set("room", res.roomCode);
        window.history.replaceState({}, "", nextUrl.toString());

        el.headerRoomCode.textContent = res.roomCode;
        el.joinScreen.hidden = true;
        el.appScreen.hidden = false;

        state.groupMessages = res.messages || [];
        if (!state.activeDmPeer) {
          el.messagesContainer.innerHTML = "";
          state.groupMessages.forEach(appendMessage);
          scrollChatToBottom(true);
        }

        renderMembers();
        updateActiveCallBanner(res.activeCall || null);

        // Silently resume live location if user previously granted it and kept it ON
        maybeAutoResumeLocation();

        if (!silent) {
          switchTab("chat");
          showToast(`Room ${res.roomCode} join ho gaya!`);
        }
      }
    );
  }

  function leaveRoom() {
    if (state.inCall) endCall();
    stopLocationSharing(false);
    socket.emit("room:leave");
    localStorage.removeItem("yaarimap_joined");
    state.roomCode = "";
    state.members = [];
    state.groupMessages = [];
    state.activeDmPeer = null;
    state.unreadDms.clear();
    el.dmBar.hidden = true;
    updateUnreadBadge();
    state.typingUsers.clear();
    updateTypingUI();
    updateActiveCallBanner(null);
    clearAllMarkers();

    el.appScreen.hidden = true;
    el.joinScreen.hidden = false;
    showToast("Aap room se bahar aa gaye.");
  }

  // Tabs
  function switchTab(tabName) {
    state.activeTab = tabName;
    el.navBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    Object.entries(el.tabPanels).forEach(([key, panel]) => {
      panel.classList.toggle("active", key === tabName);
    });

    if (tabName === "map") {
      ensureMap();
      setTimeout(() => {
        state.map.invalidateSize();
        updateMapMarkers();
        if (!state.hasAutoFitted) {
          fitAllLocations();
        }
      }, 60);
    } else if (tabName === "chat") {
      scrollChatToBottom(false);
    }
  }

  function updateUnreadBadge() {
    let total = 0;
    state.unreadDms.forEach((n) => (total += n));
    if (total > 0) {
      el.friendsUnreadBadge.textContent = total > 99 ? "99+" : String(total);
      el.friendsUnreadBadge.hidden = false;
    } else {
      el.friendsUnreadBadge.hidden = true;
    }
  }

  function openDmChat(member) {
    if (!member || !member.deviceId || member.deviceId === state.deviceId) return;
    state.activeDmPeer = {
      deviceId: member.deviceId,
      name: member.name,
      color: member.color || "#16a34a",
    };
    state.unreadDms.delete(member.deviceId);
    updateUnreadBadge();

    el.dmBarAvatar.textContent = getInitials(member.name);
    el.dmBarAvatar.style.background = state.activeDmPeer.color;
    el.dmBarName.textContent = member.name;
    el.dmBar.hidden = false;
    el.chatInput.placeholder = `${member.name} ko private message...`;
    el.typingIndicator.hidden = true;

    el.messagesContainer.innerHTML = "";
    switchTab("chat");

    socket.emit("dm:open", { peerDeviceId: member.deviceId }, (res) => {
      if (!res || !res.ok) {
        return showToast(res?.error || "Private chat nahi khuli.");
      }
      if (state.activeDmPeer?.deviceId !== member.deviceId) return;
      el.messagesContainer.innerHTML = "";
      (res.messages || []).forEach(appendMessage);
      scrollChatToBottom(true);
    });

    renderMembers();
  }

  function backToGroupChat() {
    state.activeDmPeer = null;
    el.dmBar.hidden = true;
    el.chatInput.placeholder = "Message likhein...";
    el.messagesContainer.innerHTML = "";
    state.groupMessages.forEach(appendMessage);
    scrollChatToBottom(true);
    updateTypingUI();
    renderMembers();
  }

  // Chat rendering (XSS-safe)
  function appendMessage(msg) {
    const row = document.createElement("div");

    if (msg.type === "system") {
      row.className = "msg-row system";
      const pill = document.createElement("div");
      pill.className = "system-pill";
      pill.textContent = escapeText(msg.text);
      row.appendChild(pill);
      el.messagesContainer.appendChild(row);
      return;
    }

    const isSelf =
      msg.senderId === state.selfId ||
      (Boolean(msg.senderDeviceId) && msg.senderDeviceId === state.deviceId);
    row.className = `msg-row ${isSelf ? "self" : "other"}`;

    if (!isSelf) {
      const sender = document.createElement("div");
      sender.className = "msg-sender";
      sender.style.color = msg.senderColor || "#0284c7";
      sender.textContent = escapeText(msg.senderName);
      row.appendChild(sender);
    }

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";

    if (msg.type === "media") {
      const wrap = document.createElement("div");
      wrap.className = "media-wrap";
      if (msg.mediaType === "video") {
        const video = document.createElement("video");
        video.className = "chat-video";
        video.src = msg.url;
        video.controls = true;
        video.playsInline = true;
        video.preload = "metadata";
        wrap.appendChild(video);
      } else {
        const img = document.createElement("img");
        img.className = "chat-photo";
        img.src = msg.url;
        img.alt = msg.caption || "Shared photo";
        img.loading = "lazy";
        img.addEventListener("click", () => openLightbox(msg.url));
        wrap.appendChild(img);
      }
      if (msg.caption) {
        const cap = document.createElement("div");
        cap.textContent = escapeText(msg.caption);
        wrap.appendChild(cap);
      }
      bubble.appendChild(wrap);
    } else if (msg.type === "location") {
      const card = document.createElement("div");
      card.className = "location-card";

      const title = document.createElement("div");
      title.textContent = `📍 ${msg.senderName} ne location bheji`;
      card.appendChild(title);

      const coords = document.createElement("div");
      coords.style.fontSize = "0.78rem";
      coords.style.color = "#475569";
      coords.textContent = `${Number(msg.lat).toFixed(5)}, ${Number(msg.lng).toFixed(5)}${
        msg.accuracy ? ` (±${msg.accuracy}m)` : ""
      }`;
      card.appendChild(coords);

      const viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "location-card-btn";
      viewBtn.textContent = "Map par Dekho";
      viewBtn.addEventListener("click", () => {
        focusCoordinates(msg.lat, msg.lng, `${msg.senderName} ka pin`);
      });
      card.appendChild(viewBtn);

      bubble.appendChild(card);
    } else {
      const textDiv = document.createElement("div");
      textDiv.textContent = escapeText(msg.text);
      bubble.appendChild(textDiv);
    }

    const timeDiv = document.createElement("div");
    timeDiv.className = "msg-time";
    timeDiv.textContent = formatTime(msg.timestamp || Date.now());
    bubble.appendChild(timeDiv);

    row.appendChild(bubble);
    el.messagesContainer.appendChild(row);
  }

  function scrollChatToBottom(force) {
    const c = el.messagesContainer;
    const nearBottom = c.scrollHeight - c.scrollTop - c.clientHeight < 140;
    if (force || nearBottom) {
      c.scrollTop = c.scrollHeight;
    }
  }

  function updateTypingUI() {
    const names = Array.from(state.typingUsers.values()).filter(Boolean);
    if (names.length === 0) {
      el.typingIndicator.hidden = true;
      el.typingIndicator.textContent = "";
      return;
    }
    el.typingIndicator.hidden = false;
    el.typingIndicator.textContent =
      names.length === 1
        ? `${names[0]} likh rahe hain...`
        : `${names.slice(0, 2).join(", ")} likh rahe hain...`;
  }

  // Photo / Video Upload
  async function handleMediaSelect(file) {
    if (!file || state.isUploading) return;
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      return showToast("Sirf photo ya video select karein.");
    }
    if (file.size > 20 * 1024 * 1024) {
      return showToast("File 20 MB se chhoti honi chahiye.");
    }

    state.isUploading = true;
    showToast(file.type.startsWith("video/") ? "Video bhej rahe hain..." : "Photo bhej rahe hain...");

    try {
      const res = await fetch("/api/upload", {
        method: "POST",
        headers: {
          "Content-Type": file.type || "application/octet-stream",
        },
        body: file,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        return showToast(data.error || "Upload fail ho gaya.");
      }

      if (state.activeDmPeer) {
        socket.emit("dm:send-media", {
          peerDeviceId: state.activeDmPeer.deviceId,
          url: data.url,
          mediaType: data.mediaType,
          caption: el.chatInput.value.trim(),
        });
      } else {
        socket.emit("chat:send-media", {
          url: data.url,
          mediaType: data.mediaType,
          caption: el.chatInput.value.trim(),
        });
      }
      el.chatInput.value = "";
    } catch {
      showToast("Network error: upload nahi hua.");
    } finally {
      state.isUploading = false;
      el.mediaInput.value = "";
    }
  }

  // Members & Map UI
  function renderMembers() {
    const count = state.members.length;
    el.onlineCount.textContent = `${count}/${state.maxSize} online`;

    el.friendsList.innerHTML = "";
    state.members.forEach((m) => {
      const card = document.createElement("div");
      card.className = "friend-card";

      const info = document.createElement("div");
      info.className = "friend-info";

      const avatar = document.createElement("div");
      avatar.className = "avatar";
      avatar.style.background = m.color || "#3b82f6";
      avatar.textContent = getInitials(m.name);

      const textWrap = document.createElement("div");
      const nameDiv = document.createElement("div");
      nameDiv.className = "friend-name";
      nameDiv.textContent = m.id === state.selfId ? `${m.name} (Aap)` : m.name;

      const statusDiv = document.createElement("div");
      statusDiv.className = `friend-status${m.sharingLocation ? " sharing" : ""}`;
      statusDiv.textContent = m.sharingLocation && m.location
        ? `Live Location ON • ${formatAgo(m.location.updatedAt)}${
            m.location.accuracy ? ` (±${m.location.accuracy}m)` : ""
          }`
        : "Location OFF";

      textWrap.appendChild(nameDiv);
      textWrap.appendChild(statusDiv);
      info.appendChild(avatar);
      info.appendChild(textWrap);
      card.appendChild(info);

      const actions = document.createElement("div");
      actions.className = "friend-actions";

      if (m.id !== state.selfId && m.deviceId) {
        const unread = state.unreadDms.get(m.deviceId) || 0;
        if (unread > 0) {
          const pill = document.createElement("span");
          pill.className = "unread-pill";
          pill.textContent = unread > 99 ? "99+" : String(unread);
          actions.appendChild(pill);
        }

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

      if (actions.children.length > 0) {
        card.appendChild(actions);
      }

      el.friendsList.appendChild(card);
    });

    el.mapFriendsStrip.innerHTML = "";
    state.members.forEach((m) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `strip-chip${m.sharingLocation ? "" : " offline"}`;

      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.background = m.sharingLocation ? m.color : "#94a3b8";

      const label = document.createElement("span");
      label.textContent = m.id === state.selfId ? "Aap" : m.name;

      chip.appendChild(dot);
      chip.appendChild(label);
      chip.addEventListener("click", () => {
        if (m.sharingLocation && m.location) {
          focusMember(m);
        } else {
          showToast(`${m.name} ki live location abhi OFF hai.`);
        }
      });

      el.mapFriendsStrip.appendChild(chip);
    });

    if (state.map) {
      updateMapMarkers();
    }
  }

  function ensureMap() {
    if (state.map) return;
    state.map = L.map("map", { zoomControl: true }).setView([20.5937, 78.9629], 5);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(state.map);
  }

  function createAvatarIcon(member) {
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(member.color) ? member.color : "#2563eb";
    const initials = getInitials(member.name);
    const shortName = member.id === state.selfId ? "Aap" : member.name.slice(0, 14);

    const wrapper = document.createElement("div");
    wrapper.className = "custom-marker";

    const badge = document.createElement("div");
    badge.className = "marker-badge";
    badge.style.background = safeColor;
    badge.textContent = initials;

    const label = document.createElement("div");
    label.className = "marker-label";
    label.textContent = shortName;

    wrapper.appendChild(badge);
    wrapper.appendChild(label);

    return L.divIcon({
      html: wrapper.outerHTML,
      className: "",
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    });
  }

  function updateMapMarkers() {
    if (!state.map) return;

    const activeIds = new Set();
    let sharingCount = 0;

    state.members.forEach((m) => {
      if (!m.sharingLocation || !m.location) return;
      sharingCount++;
      activeIds.add(m.id);

      const latlng = [m.location.lat, m.location.lng];
      const popupEl = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = m.id === state.selfId ? `${m.name} (Aap)` : m.name;
      const meta = document.createElement("div");
      meta.style.fontSize = "12px";
      meta.style.marginTop = "2px";
      meta.textContent = `Updated: ${formatAgo(m.location.updatedAt)}${
        m.location.accuracy ? ` (±${m.location.accuracy}m)` : ""
      }`;
      popupEl.appendChild(title);
      popupEl.appendChild(meta);

      if (state.markers.has(m.id)) {
        const marker = state.markers.get(m.id);
        marker.setLatLng(latlng);
        marker.setPopupContent(popupEl);
      } else {
        const marker = L.marker(latlng, { icon: createAvatarIcon(m) })
          .bindPopup(popupEl)
          .addTo(state.map);
        state.markers.set(m.id, marker);
      }
    });

    Array.from(state.markers.entries()).forEach(([id, marker]) => {
      if (!activeIds.has(id)) {
        state.map.removeLayer(marker);
        state.markers.delete(id);
      }
    });

    el.mapEmptyBanner.hidden = sharingCount > 0;
  }

  function clearAllMarkers() {
    if (!state.map) return;
    state.markers.forEach((marker) => state.map.removeLayer(marker));
    state.markers.clear();
  }

  function fitAllLocations() {
    if (!state.map) return;
    const markers = Array.from(state.markers.values());
    if (markers.length === 0) return;
    state.hasAutoFitted = true;
    if (markers.length === 1) {
      state.map.setView(markers[0].getLatLng(), 15, { animate: true });
    } else {
      const group = L.featureGroup(markers);
      state.map.fitBounds(group.getBounds().pad(0.28), { animate: true });
    }
  }

  function focusMember(member) {
    if (!member?.location) return;
    switchTab("map");
    setTimeout(() => {
      ensureMap();
      state.map.invalidateSize();
      state.map.setView([member.location.lat, member.location.lng], 16, { animate: true });
      const marker = state.markers.get(member.id);
      if (marker) marker.openPopup();
    }, 100);
  }

  let tempPinMarker = null;
  function focusCoordinates(lat, lng, label) {
    switchTab("map");
    setTimeout(() => {
      ensureMap();
      state.map.invalidateSize();
      if (tempPinMarker) state.map.removeLayer(tempPinMarker);
      tempPinMarker = L.marker([lat, lng]).addTo(state.map);
      const popup = document.createElement("div");
      popup.textContent = label;
      tempPinMarker.bindPopup(popup).openPopup();
      state.map.setView([lat, lng], 16, { animate: true });
    }, 100);
  }

  // Privacy Toggle: Live Location ON/OFF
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
        } else if (perm.state === "denied") {
          return;
        }
      } catch {}
    }

    if (granted) {
      startLocationSharing(true);
    }
  }

  function startLocationSharing(silent = false) {
    if (!navigator.geolocation) {
      if (!silent) showToast("Is browser mein GPS/Location support nahi hai.");
      return;
    }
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
        };
        state.lastCoords = coords;
        socket.emit("location:update", coords);
      },
      (err) => {
        if (err.code === 1) {
          localStorage.removeItem("yaarimap_loc_granted");
          localStorage.setItem("yaarimap_loc_on", "0");
        }
        if (!silent) {
          let msg = "Location permission denied ya GPS off hai.";
          if (err.code === 2) msg = "Location signal nahi mil raha.";
          if (err.code === 3) msg = "Location fetch timeout ho gaya.";
          showToast(msg);
        }
        stopLocationSharing(true, err.code === 1);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  function stopLocationSharing(emitStop = true, userTurnedOff = true) {
    if (state.watchId !== null) {
      navigator.geolocation.clearWatch(state.watchId);
      state.watchId = null;
    }
    const wasSharing = state.sharingLocation;
    state.sharingLocation = false;
    if (userTurnedOff) {
      localStorage.setItem("yaarimap_loc_on", "0");
    }
    updateLocationToggleUI();
    if (emitStop && wasSharing) {
      socket.emit("location:stop");
      if (userTurnedOff) showToast("Live location OFF kar di gayi.");
    }
  }

  function emitLocationPin(coords) {
    if (state.activeDmPeer) {
      socket.emit(
        "dm:share-location-pin",
        { ...coords, peerDeviceId: state.activeDmPeer.deviceId },
        (res) => {
          if (!res?.ok) showToast(res?.error || "Pin share nahi ho paaya.");
        }
      );
    } else {
      socket.emit("chat:share-location-pin", coords, (res) => {
        if (!res?.ok) showToast(res?.error || "Pin share nahi ho paaya.");
      });
    }
  }

  function sendOneTapLocationPin() {
    if (state.lastCoords) {
      emitLocationPin(state.lastCoords);
      return;
    }
    if (!navigator.geolocation) {
      return showToast("Is browser mein Location support nahi hai.");
    }

    showToast("Current location nikal rahe hain...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        state.lastCoords = coords;
        emitLocationPin(coords);
      },
      () => showToast("Location access allow karein."),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  }

  // ===== WEBRTC GROUP AUDIO / VIDEO CALL =====
  function updateActiveCallBanner(callState) {
    state.activeCallState = callState;
    if (!callState || state.inCall) {
      el.activeCallBanner.hidden = true;
      return;
    }
    const count = callState.participants?.length || 0;
    const typeLabel = callState.mode === "video" ? "Video Call" : "Audio Call";
    el.activeCallText.textContent = `${callState.startedByName} ki ${typeLabel} (${count} joined)`;
    el.activeCallBanner.hidden = false;
  }

  function renderCallGrid() {
    el.callGrid.innerHTML = "";

    // Self tile
    el.callGrid.appendChild(
      createCallTile("self", `${state.self?.name || "Aap"} (Aap)`, state.self?.color || "#16a34a", state.localStream, state.camEnabled, true)
    );

    // Remote peers
    state.peers.forEach((peer, id) => {
      const hasVideo = peer.stream && peer.stream.getVideoTracks().some((t) => t.enabled);
      el.callGrid.appendChild(
        createCallTile(id, peer.name, peer.color, peer.stream, hasVideo, false)
      );
    });

    const total = 1 + state.peers.size;
    el.callSubtitle.textContent = `${total} participant${total === 1 ? "" : "s"}`;
  }

  function createCallTile(id, name, color, stream, showVideo, isLocal) {
    const tile = document.createElement("div");
    tile.className = "call-tile";
    tile.dataset.peerId = id;

    if (stream && showVideo) {
      const video = document.createElement("video");
      video.srcObject = stream;
      video.autoplay = true;
      video.playsInline = true;
      video.muted = isLocal;
      tile.appendChild(video);
    } else {
      const avatar = document.createElement("div");
      avatar.className = "call-tile-avatar";
      avatar.style.background = color || "#2563eb";
      avatar.textContent = getInitials(name);
      tile.appendChild(avatar);

      if (stream && !isLocal) {
        const audio = document.createElement("audio");
        audio.srcObject = stream;
        audio.autoplay = true;
        tile.appendChild(audio);
      }
    }

    const label = document.createElement("div");
    label.className = "call-tile-name";
    label.textContent = escapeText(name);
    tile.appendChild(label);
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

    if (state.localStream) {
      state.localStream.getTracks().forEach((track) => {
        pc.addTrack(track, state.localStream);
      });
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        socket.emit("call:signal", {
          to: peerInfo.id,
          signal: { type: "candidate", candidate: e.candidate },
        });
      }
    };

    pc.ontrack = (e) => {
      const peerEntry = state.peers.get(peerInfo.id);
      if (peerEntry) {
        peerEntry.stream = e.streams[0];
        renderCallGrid();
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        removePeer(peerInfo.id);
      }
    };

    state.peers.set(peerInfo.id, {
      pc,
      name: peerInfo.name || "Friend",
      color: peerInfo.color || "#2563eb",
      stream: null,
    });

    return pc;
  }

  function removePeer(peerId) {
    const entry = state.peers.get(peerId);
    if (!entry) return;
    try {
      entry.pc.close();
    } catch {}
    state.peers.delete(peerId);
    renderCallGrid();
  }

  async function startOrJoinCall(mode) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return showToast("Is device/browser par calling supported nahi hai.");
    }
    if (state.inCall) return;

    const wantVideo = mode === "video";
    try {
      state.localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: wantVideo ? { facingMode: "user" } : false,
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
      if (!res || !res.ok) {
        showToast(res?.error || "Call join nahi ho paayi.");
        endCall();
        return;
      }

      for (const peer of res.peers || []) {
        const pc = createPeerConnection(peer);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit("call:signal", {
          to: peer.id,
          signal: { type: "offer", sdp: pc.localDescription },
        });
      }
      renderCallGrid();
    });
  }

  function endCall() {
    if (state.inCall) {
      socket.emit("call:leave");
    }
    state.peers.forEach((entry) => {
      try {
        entry.pc.close();
      } catch {}
    });
    state.peers.clear();

    if (state.localStream) {
      state.localStream.getTracks().forEach((t) => t.stop());
      state.localStream = null;
    }

    state.inCall = false;
    state.camEnabled = false;
    state.micMuted = false;
    el.callOverlay.hidden = true;
    updateActiveCallBanner(state.activeCallState);
  }

  async function toggleMic() {
    if (!state.localStream) return;
    state.micMuted = !state.micMuted;
    state.localStream.getAudioTracks().forEach((t) => {
      t.enabled = !state.micMuted;
    });
    updateCallControlLabels();
  }

  async function toggleCam() {
    if (!state.localStream) return;
    const videoTracks = state.localStream.getVideoTracks();
    if (videoTracks.length > 0) {
      state.camEnabled = !state.camEnabled;
      videoTracks.forEach((t) => {
        t.enabled = state.camEnabled;
      });
      updateCallControlLabels();
      renderCallGrid();
      return;
    }

    // Upgrade audio call to video by grabbing camera track
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
      });
      const vTrack = camStream.getVideoTracks()[0];
      state.localStream.addTrack(vTrack);
      state.camEnabled = true;

      for (const [peerId, entry] of state.peers.entries()) {
        entry.pc.addTrack(vTrack, state.localStream);
        const offer = await entry.pc.createOffer();
        await entry.pc.setLocalDescription(offer);
        socket.emit("call:signal", {
          to: peerId,
          signal: { type: "offer", sdp: entry.pc.localDescription },
        });
      }
      updateCallControlLabels();
      renderCallGrid();
    } catch {
      showToast("Camera permission nahi mili.");
    }
  }

  // Copy Invite Link
  async function copyInviteLink() {
    if (!state.roomCode) return;
    const url = `${window.location.origin}/?room=${encodeURIComponent(state.roomCode)}`;
    const shareText = `YaariMap group join karo! Room Code: ${state.roomCode}\n${url}`;

    try {
      if (navigator.share) {
        await navigator.share({ title: "YaariMap Invite", text: shareText });
        return;
      }
    } catch {}

    try {
      await navigator.clipboard.writeText(url);
      showToast("Invite link copy ho gaya!");
    } catch {
      window.prompt("Is link ko copy karein:", url);
    }
  }

  // Event Listeners
  el.navBtns.forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  el.locationToggleBtn.addEventListener("click", () => {
    if (state.sharingLocation) stopLocationSharing(true);
    else startLocationSharing();
  });

  el.audioCallBtn.addEventListener("click", () => startOrJoinCall("audio"));
  el.videoCallBtn.addEventListener("click", () => startOrJoinCall("video"));
  el.joinActiveCallBtn.addEventListener("click", () => {
    const mode = state.activeCallState?.mode || "audio";
    startOrJoinCall(mode);
  });
  el.toggleMicBtn.addEventListener("click", toggleMic);
  el.toggleCamBtn.addEventListener("click", toggleCam);
  el.endCallBtn.addEventListener("click", endCall);

  el.attachMediaBtn.addEventListener("click", () => el.mediaInput.click());
  el.mediaInput.addEventListener("change", () => {
    const file = el.mediaInput.files?.[0];
    if (file) handleMediaSelect(file);
  });

  el.leaveRoomBtn.addEventListener("click", leaveRoom);
  el.dmBackBtn.addEventListener("click", backToGroupChat);
  el.copyInviteBtn.addEventListener("click", copyInviteLink);
  el.friendsInviteBtn.addEventListener("click", copyInviteLink);
  el.sendPinBtn.addEventListener("click", sendOneTapLocationPin);

  el.fitAllBtn.addEventListener("click", () => {
    if (state.markers.size === 0) return showToast("Abhi kisi ki live location ON nahi hai.");
    fitAllLocations();
  });

  el.chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = el.chatInput.value.trim();
    if (!text) return;

    if (state.activeDmPeer) {
      socket.emit(
        "dm:send",
        { peerDeviceId: state.activeDmPeer.deviceId, text },
        (res) => {
          if (!res?.ok) showToast(res?.error || "Message send nahi hua.");
        }
      );
    } else {
      socket.emit("chat:send", { text }, (res) => {
        if (!res?.ok) showToast(res?.error || "Message send nahi hua.");
      });
    }
    el.chatInput.value = "";
    socket.emit("chat:typing", false);
  });

  el.chatInput.addEventListener("input", () => {
    socket.emit("chat:typing", el.chatInput.value.trim().length > 0);
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(() => {
      socket.emit("chat:typing", false);
    }, 1800);
  });

  // Socket Events
  socket.on("connect", () => {
    el.connectionDot.classList.add("online");
    const hasJoined = localStorage.getItem("yaarimap_joined") === "1";
    const savedName = localStorage.getItem("yaarimap_name") || state.self?.name || "";
    const savedRoom = localStorage.getItem("yaarimap_room") || state.roomCode || "";

    if (hasJoined && savedName && savedRoom) {
      joinRoom(savedName, savedRoom, true);
    }
  });

  socket.on("disconnect", () => {
    el.connectionDot.classList.remove("online");
  });

  socket.on("chat:message", (msg) => {
    state.groupMessages.push(msg);
    if (state.groupMessages.length > 200) {
      state.groupMessages.splice(0, state.groupMessages.length - 200);
    }
    if (!state.activeDmPeer) {
      appendMessage(msg);
      scrollChatToBottom(msg.senderId === state.selfId);
    }
  });

  socket.on("dm:message", (msg) => {
    const otherDeviceId =
      msg.senderDeviceId === state.deviceId
        ? msg.recipientDeviceId
        : msg.senderDeviceId;

    const viewingThisDm =
      state.activeTab === "chat" &&
      state.activeDmPeer &&
      state.activeDmPeer.deviceId === otherDeviceId;

    if (viewingThisDm) {
      appendMessage(msg);
      scrollChatToBottom(
        msg.senderId === state.selfId || msg.senderDeviceId === state.deviceId
      );
    } else if (msg.senderDeviceId !== state.deviceId) {
      const prev = state.unreadDms.get(otherDeviceId) || 0;
      state.unreadDms.set(otherDeviceId, prev + 1);
      updateUnreadBadge();
      renderMembers();
      const preview =
        msg.type === "media"
          ? msg.mediaType === "video"
            ? "Video bheji"
            : "Photo bheji"
          : msg.type === "location"
          ? "Location pin bheja"
          : msg.text.slice(0, 40);
      showToast(`💬 ${msg.senderName} (Private): ${preview}`);
    }
  });

  socket.on("chat:typing", ({ id, name, isTyping }) => {
    if (id === state.selfId) return;
    if (isTyping) state.typingUsers.set(id, name);
    else state.typingUsers.delete(id);
    updateTypingUI();
  });

  socket.on("room:members", (payload) => {
    if (!payload || !Array.isArray(payload.members)) return;
    state.members = payload.members;
    state.maxSize = payload.maxSize || state.maxSize;
    renderMembers();
  });

  socket.on("call:state", (callState) => {
    updateActiveCallBanner(callState || null);
  });

  socket.on("call:peer-joined", ({ peer }) => {
    if (!state.inCall || !peer || peer.id === state.selfId) return;
    if (!state.peers.has(peer.id)) {
      createPeerConnection(peer);
      renderCallGrid();
    }
  });

  socket.on("call:peer-left", ({ id }) => {
    removePeer(id);
  });

  socket.on("call:signal", async ({ from, signal }) => {
    if (!state.inCall || !from || !signal) return;
    let entry = state.peers.get(from);
    if (!entry) {
      const m = state.members.find((x) => x.id === from) || { id: from, name: "Friend", color: "#2563eb" };
      createPeerConnection(m);
      entry = state.peers.get(from);
    }
    const pc = entry.pc;

    try {
      if (signal.type === "offer") {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("call:signal", {
          to: from,
          signal: { type: "answer", sdp: pc.localDescription },
        });
      } else if (signal.type === "answer") {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
      } else if (signal.type === "candidate" && signal.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
      }
    } catch {}
  });

  // PWA Service Worker & Install Prompt
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    });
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
    if (state.roomCode && state.members.some((m) => m.sharingLocation)) {
      renderMembers();
    }
  }, 15000);

  initJoinForm();
})();
