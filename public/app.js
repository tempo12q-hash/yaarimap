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

  // State
  const state = {
    selfId: null,
    self: null,
    roomCode: "",
    maxSize: 10,
    members: [],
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
    locationToggleBtn: document.getElementById("location-toggle-btn"),
    locationToggleLabel: document.getElementById("location-toggle-label"),
    leaveRoomBtn: document.getElementById("leave-room-btn"),
    messagesContainer: document.getElementById("messages-container"),
    typingIndicator: document.getElementById("typing-indicator"),
    chatForm: document.getElementById("chat-form"),
    chatInput: document.getElementById("chat-input"),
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
    }, 2600);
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

  // Load saved preferences & URL ?room=
  function initJoinForm() {
    const savedName = localStorage.getItem("yaarimap_name") || "";
    const savedRoom = localStorage.getItem("yaarimap_room") || "";
    const savedColor = localStorage.getItem("yaarimap_color");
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
      joinRoom(el.nameInput.value.trim(), el.roomInput.value.trim());
    });
  }

  function showJoinError(msg) {
    el.joinError.textContent = msg;
    el.joinError.hidden = false;
  }

  function clearJoinError() {
    el.joinError.hidden = true;
    el.joinError.textContent = "";
  }

  function joinRoom(name, roomCode) {
    clearJoinError();
    if (!name) return showJoinError("Apna naam likhein.");
    if (roomCode.length < 3) return showJoinError("Room code kam se kam 3 characters ka hona chahiye.");

    socket.emit(
      "room:join",
      { name, roomCode, color: state.selectedColor },
      (res) => {
        if (!res || !res.ok) {
          return showJoinError(res?.error || "Room join nahi ho paaya.");
        }

        localStorage.setItem("yaarimap_name", res.self.name);
        localStorage.setItem("yaarimap_room", res.roomCode);
        localStorage.setItem("yaarimap_color", res.self.color);

        state.selfId = res.selfId;
        state.self = res.self;
        state.roomCode = res.roomCode;
        state.maxSize = res.maxSize;
        state.members = res.members;
        state.hasAutoFitted = false;

        // Update URL quietly so user can easily share
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set("room", res.roomCode);
        window.history.replaceState({}, "", nextUrl.toString());

        el.headerRoomCode.textContent = res.roomCode;
        el.joinScreen.hidden = true;
        el.appScreen.hidden = false;

        el.messagesContainer.innerHTML = "";
        (res.messages || []).forEach(appendMessage);
        scrollChatToBottom(true);

        renderMembers();
        switchTab("chat");
        showToast(`Room ${res.roomCode} join ho gaya!`);
      }
    );
  }

  function leaveRoom() {
    stopLocationSharing(false);
    socket.emit("room:leave");
    state.roomCode = "";
    state.members = [];
    state.typingUsers.clear();
    updateTypingUI();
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

    const isSelf = msg.senderId === state.selfId;
    row.className = `msg-row ${isSelf ? "self" : "other"}`;

    if (!isSelf) {
      const sender = document.createElement("div");
      sender.className = "msg-sender";
      sender.style.color = msg.senderColor || "#38bdf8";
      sender.textContent = escapeText(msg.senderName);
      row.appendChild(sender);
    }

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";

    if (msg.type === "location") {
      const card = document.createElement("div");
      card.className = "location-card";

      const title = document.createElement("div");
      title.textContent = `📍 ${msg.senderName} ne location bheji`;
      card.appendChild(title);

      const coords = document.createElement("div");
      coords.style.fontSize = "0.78rem";
      coords.style.color = "#cbd5e1";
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
    const nearBottom = c.scrollHeight - c.scrollTop - c.clientHeight < 120;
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

  // Members & Map UI
  function renderMembers() {
    const count = state.members.length;
    el.onlineCount.textContent = `${count}/${state.maxSize} online`;

    // Friends list tab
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

      if (m.sharingLocation && m.location) {
        const viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "btn btn-secondary btn-sm";
        viewBtn.textContent = "Map";
        viewBtn.addEventListener("click", () => {
          focusMember(m);
        });
        card.appendChild(viewBtn);
      }

      el.friendsList.appendChild(card);
    });

    // Map strip chips
    el.mapFriendsStrip.innerHTML = "";
    state.members.forEach((m) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `strip-chip${m.sharingLocation ? "" : " offline"}`;

      const dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.style.background = m.sharingLocation ? m.color : "#64748b";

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
    state.map = L.map("map", {
      zoomControl: true,
    }).setView([20.5937, 78.9629], 5); // Default view: India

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
        const marker = L.marker(latlng, {
          icon: createAvatarIcon(m),
        })
          .bindPopup(popupEl)
          .addTo(state.map);
        state.markers.set(m.id, marker);
      }
    });

    // Remove markers for friends who stopped sharing or left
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
    if (markers.length === 0) {
      return;
    }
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
      if (tempPinMarker) {
        state.map.removeLayer(tempPinMarker);
      }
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

  function startLocationSharing() {
    if (!navigator.geolocation) {
      showToast("Is browser mein GPS/Location support nahi hai.");
      return;
    }

    state.sharingLocation = true;
    updateLocationToggleUI();
    showToast("Live location ON ho rahi hai...");

    state.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        state.lastCoords = coords;
        socket.emit("location:update", coords);
      },
      (err) => {
        let msg = "Location permission denied ya GPS off hai.";
        if (err.code === 2) msg = "Location signal nahi mil raha.";
        if (err.code === 3) msg = "Location fetch timeout ho gaya.";
        showToast(msg);
        stopLocationSharing(true);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      }
    );
  }

  function stopLocationSharing(emitStop = true) {
    if (state.watchId !== null) {
      navigator.geolocation.clearWatch(state.watchId);
      state.watchId = null;
    }
    const wasSharing = state.sharingLocation;
    state.sharingLocation = false;
    updateLocationToggleUI();
    if (emitStop && wasSharing) {
      socket.emit("location:stop");
      showToast("Live location OFF kar di gayi.");
    }
  }

  function sendOneTapLocationPin() {
    if (state.lastCoords) {
      socket.emit("chat:share-location-pin", state.lastCoords, (res) => {
        if (!res?.ok) showToast(res?.error || "Pin share nahi ho paaya.");
      });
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
        socket.emit("chat:share-location-pin", coords, (res) => {
          if (!res?.ok) showToast(res?.error || "Pin share nahi ho paaya.");
        });
      },
      () => {
        showToast("Location access allow karein (ya HTTPS use karein).");
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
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
    } catch {
      // User cancelled or share unsupported, fallback to copy
    }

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
    if (state.sharingLocation) {
      stopLocationSharing(true);
    } else {
      startLocationSharing();
    }
  });

  el.leaveRoomBtn.addEventListener("click", leaveRoom);
  el.copyInviteBtn.addEventListener("click", copyInviteLink);
  el.friendsInviteBtn.addEventListener("click", copyInviteLink);
  el.sendPinBtn.addEventListener("click", sendOneTapLocationPin);

  el.fitAllBtn.addEventListener("click", () => {
    if (state.markers.size === 0) {
      return showToast("Abhi kisi ki live location ON nahi hai.");
    }
    fitAllLocations();
  });

  el.chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = el.chatInput.value.trim();
    if (!text) return;

    socket.emit("chat:send", { text }, (res) => {
      if (!res?.ok) {
        showToast(res?.error || "Message send nahi hua.");
      }
    });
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
    // Auto-rejoin if disconnected while in a room
    if (state.roomCode && state.self) {
      socket.emit(
        "room:join",
        {
          name: state.self.name,
          roomCode: state.roomCode,
          color: state.self.color,
        },
        (res) => {
          if (res?.ok) {
            state.selfId = res.selfId;
            state.members = res.members;
            renderMembers();
            if (state.sharingLocation && state.lastCoords) {
              socket.emit("location:update", state.lastCoords);
            }
          }
        }
      );
    }
  });

  socket.on("disconnect", () => {
    el.connectionDot.classList.remove("online");
  });

  socket.on("chat:message", (msg) => {
    appendMessage(msg);
    scrollChatToBottom(msg.senderId === state.selfId);
  });

  socket.on("chat:typing", ({ id, name, isTyping }) => {
    if (id === state.selfId) return;
    if (isTyping) {
      state.typingUsers.set(id, name);
    } else {
      state.typingUsers.delete(id);
    }
    updateTypingUI();
  });

  socket.on("room:members", (payload) => {
    if (!payload || !Array.isArray(payload.members)) return;
    state.members = payload.members;
    state.maxSize = payload.maxSize || state.maxSize;
    renderMembers();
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

  // Periodically refresh "ago" labels
  setInterval(() => {
    if (state.roomCode && state.members.some((m) => m.sharingLocation)) {
      renderMembers();
    }
  }, 15000);

  initJoinForm();
})();
