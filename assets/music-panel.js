(() => {
  const PREFS_KEY = "strada-music-prefs-v3";
  const SC_KEY = "strada-sc-prefs-v1";
  const defaultPrefs = { volume: 0.85, muted: false, shuffle: false, repeat: "all", open: false, tab: "local" };
  let prefs = { ...defaultPrefs };
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    if (saved && typeof saved === "object") prefs = { ...defaultPrefs, ...saved };
  } catch {}

  let scPrefs = { url: "", recents: [] };
  try {
    const savedSc = JSON.parse(localStorage.getItem(SC_KEY) || "{}");
    if (savedSc && typeof savedSc === "object") {
      scPrefs.url = typeof savedSc.url === "string" ? savedSc.url : "";
      scPrefs.recents = Array.isArray(savedSc.recents) ? savedSc.recents.filter((u) => typeof u === "string") : [];
    }
  } catch {}

  const savePrefs = () => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  };
  const saveScPrefs = () => {
    try { localStorage.setItem(SC_KEY, JSON.stringify(scPrefs)); } catch {}
  };

  const audio = new Audio();
  audio.preload = "metadata";

  let audioCtx = null;
  let gainNode = null;
  const applyGain = () => {
    const target = prefs.muted ? 0 : Math.max(0, Math.min(1.5, Number(prefs.volume) || 0));
    if (gainNode) {
      gainNode.gain.value = target;
      audio.volume = 1;
    } else {
      audio.volume = Math.min(1, target);
    }
  };
  const ensureAudioGraph = () => {
    if (audioCtx) {
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      applyGain();
      return;
    }
    if (prefs.volume <= 1) {
      applyGain();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      audioCtx = new Ctx();
      const src = audioCtx.createMediaElementSource(audio);
      gainNode = audioCtx.createGain();
      src.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      applyGain();
    } catch {
      audioCtx = null;
      gainNode = null;
      applyGain();
    }
  };
  applyGain();

  const AUDIO_RE = /\.(mp3|opus|m4a|flac|ogg|wav)$/i;
  let tracks = [];
  let currentIndex = -1;
  let seeking = false;
  let searchQuery = "";
  let errorStreak = 0;

  const formatTitle = (name) =>
    name.replace(/^.*[\\/]/, "").replace(AUDIO_RE, "").replace(/[_]+/g, " ").trim() || "Untitled";

  const formatTime = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  const escapeHtml = (s) =>
    s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));

  const isSoundCloudUrl = (raw) => {
    try {
      const u = new URL(raw.trim());
      return /(^|\.)soundcloud\.com$/i.test(u.hostname);
    } catch {
      return false;
    }
  };

  const shortScLabel = (url) => {
    try {
      const u = new URL(url);
      const parts = u.pathname.split("/").filter(Boolean);
      return decodeURIComponent(parts.slice(-2).join(" / ") || u.hostname).replace(/[-_]+/g, " ");
    } catch {
      return url;
    }
  };

  const buildScEmbedUrl = (url) =>
    "https://w.soundcloud.com/player/?url=" +
    encodeURIComponent(url.trim()) +
    "&color=%23ffd164&auto_play=false&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false&visual=false";

  const root = document.createElement("aside");
  root.id = "strada-music";
  root.setAttribute("aria-label", "Background music player");
  if (prefs.open) root.classList.add("open");

  root.innerHTML = `
    <div class="sm-shell">
      <div class="sm-bar">
        <button class="sm-btn" data-act="prev" title="Previous track" aria-label="Previous track">
          <svg viewBox="0 0 16 16"><path d="M3 3h2v10H3V3zm3.5 5L13 3v10L6.5 8z"/></svg>
        </button>
        <button class="sm-btn sm-play" data-act="play" title="Play / Pause" aria-label="Play or Pause">
          <svg class="ic-play" viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5-9-5.5z"/></svg>
          <svg class="ic-pause" viewBox="0 0 16 16" style="display:none"><path d="M3.5 3h3v10h-3V3zm6 0h3v10h-3V3z"/></svg>
        </button>
        <button class="sm-btn" data-act="next" title="Next track" aria-label="Next track">
          <svg viewBox="0 0 16 16"><path d="M11 3h2v10h-2V3zM3 3l6.5 5L3 13V3z"/></svg>
        </button>
        <div class="sm-title-wrap" data-act="toggle" title="Toggle music panel">
          <span class="sm-dot"></span>
          <span class="sm-title">Music</span>
        </div>
        <button class="sm-btn" data-act="toggle" title="Expand / Collapse" aria-label="Toggle music panel">
          <svg class="ic-chev" viewBox="0 0 16 16"><path d="M4 6l4 4 4-4H4z"/></svg>
        </button>
      </div>
      <div class="sm-drawer-wrap">
        <div class="sm-drawer">
          <div class="sm-drawer-inner">
            <div class="sm-tabs" role="tablist">
              <button class="sm-tab" data-tab="local" role="tab" type="button">Local Folder</button>
              <button class="sm-tab" data-tab="sc" role="tab" type="button">SoundCloud</button>
            </div>
            <div class="sm-pane" data-pane="local">
              <div class="sm-search-row">
                <input class="sm-search" type="search" placeholder="Search songs... (Ctrl+F)" autocomplete="off" spellcheck="false" aria-label="Search songs">
              </div>
              <div class="sm-progress-row">
                <span class="sm-time cur">0:00</span>
                <input class="sm-seek" type="range" min="0" max="1000" value="0" aria-label="Seek">
                <span class="sm-time end">0:00</span>
              </div>
              <div class="sm-controls-row">
                <button class="sm-btn" data-act="mute" title="Mute / Unmute" aria-label="Mute">
                  <svg class="ic-vol" viewBox="0 0 16 16"><path d="M2 6h3l4-3.5v11L5 10H2V6zm9.2-1.8l1.1-1.1A6.5 6.5 0 0 1 14 8a6.5 6.5 0 0 1-1.7 4.9l-1.1-1.1A5 5 0 0 0 12.5 8c0-1.5-.5-2.8-1.3-3.8z"/></svg>
                  <svg class="ic-muted" viewBox="0 0 16 16" style="display:none"><path d="M2 6h3l4-3.5v11L5 10H2V6zm9.3.2L12.7 4.8 14 6.1 12.6 7.5 14 8.9l-1.3 1.3-1.4-1.4-1.4 1.4-1.3-1.3 1.4-1.4-1.4-1.4L10 4.8l1.3 1.4z"/></svg>
                </button>
                <input class="sm-vol" type="range" min="0" max="1.5" step="0.02" value="${prefs.volume}" aria-label="Volume">
                <div class="sm-spacer"></div>
                <button class="sm-btn ${prefs.shuffle ? "active" : ""}" data-act="shuffle" title="Shuffle" aria-label="Shuffle">
                  <svg viewBox="0 0 16 16"><path d="M11 2h3v3h-1.5V3.6L9.9 6.2 8.8 5.1 11.4 2.5H11V2zM2 4h3.2l6.6 7.5H12.5V10H14v3h-3v-1.5h.4L4.8 4H2V4zm0 8h2.8l2-2.3 1.1 1.1-2.5 2.7H2V12z"/></svg>
                </button>
                <button class="sm-btn ${prefs.repeat === "one" ? "active" : ""}" data-act="repeat" title="${prefs.repeat === "one" ? "Repeat: One" : "Repeat: All"}" aria-label="Repeat mode">
                  <svg viewBox="0 0 16 16"><path d="M11 2l3 2.5L11 7V5.2H4.5A1.5 1.5 0 0 0 3 6.7V9H1.5V6.7a3 3 0 0 1 3-3H11V2zm-6 12l-3-2.5L5 9v1.8h6.5a1.5 1.5 0 0 0 1.5-1.5V7h1.5v2.3a3 3 0 0 1-3 3H5V14z"/></svg>
                </button>
                <button class="sm-add-btn" data-act="folder" title="Choose a local music folder">+ Folder</button>
                <input class="sm-folder-input" type="file" webkitdirectory multiple accept=".mp3,.opus,.m4a,.flac,.ogg,.wav,audio/*" hidden>
              </div>
              <div class="sm-list"></div>
            </div>
            <div class="sm-pane" data-pane="sc">
              <div class="sm-sc-form">
                <input class="sm-sc-input" type="url" placeholder="Paste SoundCloud track or playlist URL..." autocomplete="off" spellcheck="false" aria-label="SoundCloud URL" value="${escapeHtml(scPrefs.url)}">
                <button class="sm-add-btn" data-act="sc-load" type="button">Load</button>
              </div>
              <div class="sm-sc-err" hidden></div>
              <div class="sm-sc-recents"></div>
              <div class="sm-sc-host"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(root);

  const elTitle = root.querySelector(".sm-title");
  const elSearch = root.querySelector(".sm-search");
  const elList = root.querySelector(".sm-list");
  const elSeek = root.querySelector(".sm-seek");
  const elCur = root.querySelector(".sm-time.cur");
  const elEnd = root.querySelector(".sm-time.end");
  const elVol = root.querySelector(".sm-vol");
  const elFolderInput = root.querySelector(".sm-folder-input");
  const icPlay = root.querySelector(".ic-play");
  const icPause = root.querySelector(".ic-pause");
  const icVol = root.querySelector(".ic-vol");
  const icMuted = root.querySelector(".ic-muted");

  const elScInput = root.querySelector(".sm-sc-input");
  const elScErr = root.querySelector(".sm-sc-err");
  const elScRecents = root.querySelector(".sm-sc-recents");
  const elScHost = root.querySelector(".sm-sc-host");
  let scIframe = null;
  let scWidget = null;
  let scPlaying = false;
  let scTrackTitle = "";
  let scApiPromise = null;

  const ensureScApi = () => {
    if (window.SC?.Widget) return Promise.resolve(window.SC.Widget);
    if (scApiPromise) return scApiPromise;
    scApiPromise = new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = "https://w.soundcloud.com/player/api.js";
      s.async = true;
      s.onload = () => resolve(window.SC?.Widget || null);
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
    return scApiPromise;
  };

  const sendScCmd = (method) => {
    if (!scIframe || !scIframe.contentWindow) return;
    try {
      scIframe.contentWindow.postMessage(JSON.stringify({ method }), "https://w.soundcloud.com");
    } catch {}
  };

  const updateBarTitle = () => {
    if (prefs.tab === "sc") {
      if (scTrackTitle) elTitle.textContent = scTrackTitle;
      else if (scPrefs.url) elTitle.textContent = "SoundCloud · " + shortScLabel(scPrefs.url);
      else elTitle.textContent = "SoundCloud";
      return;
    }
    if (!tracks.length) elTitle.textContent = "Music";
    else if (currentIndex >= 0 && tracks[currentIndex]) elTitle.textContent = tracks[currentIndex].title;
    else elTitle.textContent = `${tracks.length} track${tracks.length === 1 ? "" : "s"}`;
  };

  const onScSound = (sound) => {
    if (!sound || !sound.title) return;
    const user = sound.user?.username?.trim() || "";
    const title = sound.title.trim();
    scTrackTitle = user && !title.toLowerCase().includes(user.toLowerCase()) ? `${title} — ${user}` : title;
    updateBarTitle();
  };

  const refreshScTrack = () => {
    if (!scWidget) return;
    try {
      scWidget.getCurrentSound(onScSound);
      scWidget.isPaused((p) => {
        scPlaying = !p;
        syncPlayState();
      });
    } catch {}
  };

  const bindScWidget = (iframe) => {
    scWidget = null;
    scPlaying = false;
    scTrackTitle = "";
    syncPlayState();
    ensureScApi().then((Widget) => {
      if (!Widget || iframe !== scIframe) return;
      try {
        const w = Widget(iframe);
        scWidget = w;
        const ev = Widget.Events || { READY: "ready", PLAY: "play", PAUSE: "pause", FINISH: "finish" };
        w.bind(ev.READY, () => {
          if (iframe !== scIframe) return;
          refreshScTrack();
        });
        w.bind(ev.PLAY, () => {
          if (iframe !== scIframe) return;
          scPlaying = true;
          syncPlayState();
          try { w.getCurrentSound(onScSound); } catch {}
        });
        w.bind(ev.PAUSE, () => {
          if (iframe !== scIframe) return;
          scPlaying = false;
          syncPlayState();
        });
        w.bind(ev.FINISH, () => {
          if (iframe !== scIframe) return;
          scPlaying = false;
          syncPlayState();
          setTimeout(() => { if (iframe === scIframe) refreshScTrack(); }, 300);
        });
      } catch {}
    });
  };

  const renderScRecents = () => {
    if (!scPrefs.recents.length) {
      elScRecents.innerHTML = "";
      return;
    }
    elScRecents.innerHTML = scPrefs.recents
      .map(
        (u, i) =>
          `<span class="sm-sc-chip" data-sc-idx="${i}" title="${escapeHtml(u)}">
            <span class="sm-sc-chip-label">${escapeHtml(shortScLabel(u))}</span>
            <span class="sm-sc-chip-del" data-sc-del="${i}" title="Remove">×</span>
          </span>`
      )
      .join("");
  };

  const loadSoundCloud = (rawUrl) => {
    const url = (rawUrl || "").trim();
    if (!url || !isSoundCloudUrl(url)) {
      elScErr.textContent = "Please paste a valid soundcloud.com track or playlist URL.";
      elScErr.hidden = false;
      return;
    }
    elScErr.hidden = true;
    audio.pause();
    scPrefs.url = url;
    scPrefs.recents = [url, ...scPrefs.recents.filter((u) => u !== url)].slice(0, 5);
    saveScPrefs();
    renderScRecents();

    const isSet = /\/sets\/|\/likes|\/tracks/i.test(url);
    elScHost.innerHTML = "";
    scIframe = document.createElement("iframe");
    scIframe.className = "sm-sc-frame" + (isSet ? " tall" : "");
    scIframe.allow = "autoplay";
    scIframe.referrerPolicy = "origin";
    scIframe.title = "SoundCloud player";
    scIframe.src = buildScEmbedUrl(url);
    elScHost.appendChild(scIframe);
    bindScWidget(scIframe);
    updateBarTitle();
  };

  const syncTab = () => {
    const tab = prefs.tab === "sc" ? "sc" : "local";
    prefs.tab = tab;
    root.querySelectorAll(".sm-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    root.querySelectorAll(".sm-pane").forEach((p) => p.classList.toggle("active", p.dataset.pane === tab));
    if (tab === "sc") {
      audio.pause();
      if (scPrefs.url && !scIframe) {
        loadSoundCloud(scPrefs.url);
      } else if (!scIframe) {
        elScHost.innerHTML = `<div class="sm-empty">Paste any <code>soundcloud.com</code> track, artist, or playlist link above and click <code>Load</code>.</div>`;
      } else {
        refreshScTrack();
      }
      updateBarTitle();
    } else {
      if (scWidget) {
        try { scWidget.pause(); } catch {}
      } else {
        sendScCmd("pause");
      }
      scPlaying = false;
      renderList();
    }
    syncPlayState();
  };

  const syncPlayState = () => {
    const playing = prefs.tab === "sc" ? scPlaying : !audio.paused && !audio.ended;
    root.classList.toggle("playing", playing);
    icPlay.style.display = playing ? "none" : "";
    icPause.style.display = playing ? "" : "none";
  };

  const syncMuteState = () => {
    const isMuted = prefs.muted || prefs.volume === 0;
    icVol.style.display = isMuted ? "none" : "";
    icMuted.style.display = isMuted ? "" : "none";
    applyGain();
  };

  const syncOpenState = () => {
    root.classList.toggle("open", prefs.open);
  };

  const revokeTracks = () => {
    for (const t of tracks) {
      if (t.revoke && t.url) {
        try { URL.revokeObjectURL(t.url); } catch {}
      }
    }
  };

  const renderList = () => {
    if (!tracks.length) {
      if (prefs.tab === "local") elTitle.textContent = "Music";
      elList.innerHTML = `<div class="sm-empty">Click <code>+ Folder</code> to pick a local music folder<br>or drag &amp; drop audio files here.<br>Press <code>Ctrl+F</code> to search.</div>`;
      return;
    }
    if (prefs.tab === "local") {
      elTitle.textContent =
        currentIndex >= 0 && tracks[currentIndex]
          ? tracks[currentIndex].title
          : `${tracks.length} track${tracks.length === 1 ? "" : "s"}`;
    }
    const q = searchQuery.trim().toLowerCase();
    const matches = [];
    for (let idx = 0; idx < tracks.length; idx++) {
      const t = tracks[idx];
      if (!q || t.title.toLowerCase().includes(q)) matches.push({ t, idx });
    }
    if (!matches.length) {
      elList.innerHTML = `<div class="sm-empty">No songs matching <code>${escapeHtml(searchQuery.trim())}</code></div>`;
      return;
    }
    elList.innerHTML = matches
      .map(
        ({ t, idx }) =>
          `<div class="sm-track ${idx === currentIndex ? "current" : ""}" data-idx="${idx}">
            <span class="sm-track-num">${idx + 1}</span>
            <span class="sm-track-name">${escapeHtml(t.title)}</span>
          </div>`
      )
      .join("");
  };

  const loadTrack = (idx, autoplay = true) => {
    if (!tracks.length) return;
    currentIndex = ((idx % tracks.length) + tracks.length) % tracks.length;
    audio.src = tracks[currentIndex].url;
    elSeek.value = 0;
    elCur.textContent = "0:00";
    elEnd.textContent = "0:00";
    renderList();
    if (autoplay) {
      sendScCmd("pause");
      ensureAudioGraph();
      audio.play().catch((err) => console.warn("[STRADA Music] Play failed:", tracks[currentIndex]?.title, err));
    }
  };

  const nextTrack = (autoplay = true) => {
    if (!tracks.length) return;
    if (prefs.shuffle && tracks.length > 1) {
      let next = currentIndex;
      while (next === currentIndex) next = Math.floor(Math.random() * tracks.length);
      loadTrack(next, autoplay);
    } else {
      loadTrack(currentIndex + 1, autoplay);
    }
  };

  const prevTrack = () => {
    if (!tracks.length) return;
    if (audio.currentTime > 3) audio.currentTime = 0;
    else loadTrack(currentIndex - 1, !audio.paused);
  };

  const blurOnAction = (el) => {
    if (el && typeof el.blur === "function") el.blur();
  };

  root.addEventListener("click", (e) => {
    const tabEl = e.target.closest(".sm-tab");
    if (tabEl) {
      prefs.tab = tabEl.dataset.tab;
      savePrefs();
      syncTab();
      blurOnAction(tabEl);
      return;
    }
    const delEl = e.target.closest("[data-sc-del]");
    if (delEl) {
      const i = Number(delEl.dataset.scDel);
      scPrefs.recents.splice(i, 1);
      saveScPrefs();
      renderScRecents();
      return;
    }
    const chipEl = e.target.closest("[data-sc-idx]");
    if (chipEl) {
      const url = scPrefs.recents[Number(chipEl.dataset.scIdx)];
      if (url) {
        elScInput.value = url;
        loadSoundCloud(url);
      }
      return;
    }
    const trackEl = e.target.closest(".sm-track");
    if (trackEl) {
      loadTrack(Number(trackEl.dataset.idx), true);
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    const act = actEl.dataset.act;
    blurOnAction(actEl);
    if (act === "toggle") {
      prefs.open = !prefs.open;
      savePrefs();
      syncOpenState();
    } else if (act === "sc-load") {
      loadSoundCloud(elScInput.value);
    } else if (act === "play") {
      if (prefs.tab === "sc") {
        if (!scIframe && !scPrefs.url) {
          prefs.open = true;
          savePrefs();
          syncOpenState();
          return;
        }
        if (scWidget) {
          try { scWidget.toggle(); } catch { sendScCmd("toggle"); }
        } else {
          sendScCmd("toggle");
        }
        return;
      }
      if (!tracks.length) {
        elFolderInput.click();
        return;
      }
      if (currentIndex < 0) loadTrack(0, true);
      else if (audio.paused) {
        sendScCmd("pause");
        ensureAudioGraph();
        audio.play().catch((err) => console.warn("[STRADA Music] Play failed:", tracks[currentIndex]?.title, err));
      } else {
        audio.pause();
      }
    } else if (act === "next") {
      if (prefs.tab === "sc") {
        if (scWidget) {
          try { scWidget.next(); } catch { sendScCmd("next"); }
        } else {
          sendScCmd("next");
        }
        setTimeout(refreshScTrack, 350);
      } else nextTrack(!audio.paused || currentIndex < 0);
    } else if (act === "prev") {
      if (prefs.tab === "sc") {
        if (scWidget) {
          try { scWidget.prev(); } catch { sendScCmd("prev"); }
        } else {
          sendScCmd("prev");
        }
        setTimeout(refreshScTrack, 350);
      } else prevTrack();
    } else if (act === "mute") {
      prefs.muted = !prefs.muted;
      savePrefs();
      syncMuteState();
    } else if (act === "shuffle") {
      prefs.shuffle = !prefs.shuffle;
      actEl.classList.toggle("active", prefs.shuffle);
      savePrefs();
    } else if (act === "repeat") {
      prefs.repeat = prefs.repeat === "one" ? "all" : "one";
      actEl.classList.toggle("active", prefs.repeat === "one");
      actEl.title = prefs.repeat === "one" ? "Repeat: One" : "Repeat: All";
      savePrefs();
    } else if (act === "folder") {
      elFolderInput.click();
    }
  });

  elScInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      loadSoundCloud(elScInput.value);
      elScInput.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      elScInput.blur();
    }
  });

  window.addEventListener(
    "keydown",
    (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        root.classList.add("ready");
        if (!prefs.open) {
          prefs.open = true;
          syncOpenState();
        }
        if (prefs.tab !== "local") {
          prefs.tab = "local";
          syncTab();
        }
        savePrefs();
        requestAnimationFrame(() => {
          elSearch.focus();
          elSearch.select();
        });
      }
    },
    true
  );

  elSearch.addEventListener("input", () => {
    searchQuery = elSearch.value;
    renderList();
  });
  elSearch.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      const first = elList.querySelector(".sm-track");
      if (first) {
        loadTrack(Number(first.dataset.idx), true);
        elSearch.blur();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      searchQuery = "";
      elSearch.value = "";
      renderList();
      elSearch.blur();
    }
  });

  root.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key.startsWith("Arrow")) e.stopPropagation();
  });

  elVol.addEventListener("input", () => {
    prefs.volume = Number(elVol.value);
    if (prefs.volume > 0 && prefs.muted) prefs.muted = false;
    savePrefs();
    if (prefs.volume > 1 && !gainNode) ensureAudioGraph();
    syncMuteState();
  });
  elVol.addEventListener("change", () => blurOnAction(elVol));

  elSeek.addEventListener("input", () => {
    seeking = true;
    if (Number.isFinite(audio.duration)) {
      elCur.textContent = formatTime((Number(elSeek.value) / 1000) * audio.duration);
    }
  });
  elSeek.addEventListener("change", () => {
    if (Number.isFinite(audio.duration)) audio.currentTime = (Number(elSeek.value) / 1000) * audio.duration;
    seeking = false;
    blurOnAction(elSeek);
  });

  audio.addEventListener("play", () => { errorStreak = 0; syncPlayState(); });
  audio.addEventListener("pause", syncPlayState);
  audio.addEventListener("error", () => {
    syncPlayState();
    if (!tracks.length) return;
    console.warn("[STRADA Music] Unsupported/failed track:", tracks[currentIndex]?.title, audio.error);
    errorStreak++;
    if (errorStreak < Math.min(tracks.length, 5)) nextTrack(true);
    else elTitle.textContent = "Audio format unsupported";
  });
  audio.addEventListener("ended", () => {
    if (prefs.repeat === "one") {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else nextTrack(true);
  });
  audio.addEventListener("loadedmetadata", () => { elEnd.textContent = formatTime(audio.duration); });
  audio.addEventListener("timeupdate", () => {
    if (seeking || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    elCur.textContent = formatTime(audio.currentTime);
    elEnd.textContent = formatTime(audio.duration);
    elSeek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
  });

  const filterAudioFiles = (fileList) =>
    Array.from(fileList || []).filter((f) => AUDIO_RE.test(f.name) || (f.type && f.type.startsWith("audio/")));

  const replaceWithFolderFiles = (fileList) => {
    const audioFiles = filterAudioFiles(fileList).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    );
    if (!audioFiles.length) return;
    audio.pause();
    revokeTracks();
    tracks = audioFiles.map((f) => ({ title: formatTitle(f.name), url: URL.createObjectURL(f), revoke: true }));
    searchQuery = "";
    elSearch.value = "";
    errorStreak = 0;
    loadTrack(0, true);
  };

  const appendLocalFiles = (fileList) => {
    const audioFiles = filterAudioFiles(fileList).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    );
    if (!audioFiles.length) return;
    const startIdx = tracks.length;
    for (const f of audioFiles) tracks.push({ title: formatTitle(f.name), url: URL.createObjectURL(f), revoke: true });
    if (currentIndex < 0) loadTrack(startIdx, true);
    else renderList();
  };

  elFolderInput.addEventListener("change", () => {
    replaceWithFolderFiles(elFolderInput.files);
    elFolderInput.value = "";
  });

  root.addEventListener("dragover", (e) => { e.preventDefault(); root.classList.add("dragover"); });
  root.addEventListener("dragleave", () => root.classList.remove("dragover"));
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    root.classList.remove("dragover");
    appendLocalFiles(e.dataTransfer?.files);
  });

  syncOpenState();
  syncMuteState();
  renderScRecents();
  syncTab();

  fetch("./music/tracks.json", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => {
      if (Array.isArray(list) && list.length && !tracks.length) {
        tracks = list
          .filter((item) => typeof item === "string" && item.trim())
          .map((file) => ({
            title: formatTitle(file),
            url: "./music/" + encodeURIComponent(file).replace(/%2F/g, "/"),
          }));
        currentIndex = 0;
        audio.src = tracks[0].url;
        renderList();
      }
    })
    .catch(() => {});

  const checkReady = () => {
    const load = document.getElementById("load");
    if (!load || load.classList.contains("done")) {
      root.classList.add("ready");
      return true;
    }
    return false;
  };
  if (!checkReady()) {
    const obs = new MutationObserver(() => {
      if (checkReady()) obs.disconnect();
    });
    const loadEl = document.getElementById("load");
    if (loadEl) obs.observe(loadEl, { attributes: true, attributeFilter: ["class"] });
    obs.observe(document.body, { childList: true });
    setTimeout(() => root.classList.add("ready"), 12000);
  }
})();
