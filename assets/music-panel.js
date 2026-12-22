(() => {
  const PREFS_KEY = "strada-music-prefs-v3";
  const SC_KEY = "strada-sc-prefs-v1";
  const defaultPrefs = { volume: 0.85, muted: false, shuffle: false, repeat: "all", open: false, tab: "local", speedVol: false };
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
  let filterNode = null;
  let gainNode = null;
  let analyserNode = null;
  let tunnelWetGain = null;
  let tunnelActive = false;
  let speedBoostScale = 1;
  let menuMuffled = false;
  let scVolScale = 1;
  let scFadeRaf = 0;
  let lastScDuck = 1;

  const getUserVol = () => (prefs.muted ? 0 : Math.max(0, Math.min(1.5, Number(prefs.volume) || 0)));

  const computeScVolume = (userVol) => {
    if (prefs.muted || userVol <= 0) return 0;
    const base = Math.min(100, userVol * 155 * speedBoostScale);
    return Math.max(0, Math.min(100, Math.round(base * scVolScale)));
  };

  const syncScGameDuck = () => {
    const audioEngine = window.__stradaMap?.app?.audio;
    if (!audioEngine || typeof audioEngine.setScDuck !== "function") return;
    const userVol = getUserVol();
    const active = prefs.tab === "sc" && scPlaying && !prefs.muted && userVol > 0.01;
    const effVol = userVol * speedBoostScale;
    const target = active ? Math.max(0.25, Math.min(1, 1 - effVol * 0.58)) : 1;
    if (Math.abs(target - lastScDuck) > 0.005) {
      lastScDuck = target;
      audioEngine.setScDuck(target);
    }
  };

  const applyGain = () => {
    const userVol = getUserVol();
    const target = userVol * speedBoostScale * (menuMuffled ? 0.72 : 1);
    if (gainNode && audioCtx) {
      const now = audioCtx.currentTime;
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(target, now);
      audio.volume = 1;
    } else {
      audio.volume = Math.min(1, target);
    }
    if (scWidget) {
      try { scWidget.setVolume(computeScVolume(userVol)); } catch {}
    }
    syncScGameDuck();
  };

  const setMenuMuffle = (active) => {
    const next = !!active;
    if (next === menuMuffled) return;
    menuMuffled = next;

    // Local Web Audio low-pass feedback-killer fade (0.4s)
    if (audioCtx && filterNode && gainNode) {
      const now = audioCtx.currentTime;
      const dur = 0.4;
      const targetFreq = next ? 520 : 20000;
      const targetGain = getUserVol() * speedBoostScale * (next ? 0.72 : 1);
      const curFreq = Math.max(60, Math.min(20000, filterNode.frequency.value || (next ? 20000 : 520)));
      const curGain = Math.max(0, gainNode.gain.value);

      filterNode.frequency.cancelScheduledValues(now);
      filterNode.frequency.setValueAtTime(curFreq, now);
      filterNode.frequency.exponentialRampToValueAtTime(targetFreq, now + dur);

      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(curGain, now);
      gainNode.gain.linearRampToValueAtTime(targetGain, now + dur);
    } else {
      applyGain();
    }

    // SoundCloud smooth volume duck fade (0.4s)
    cancelAnimationFrame(scFadeRaf);
    const startScale = scVolScale;
    const endScale = next ? 0.45 : 1;
    const startTime = performance.now();
    const stepSc = (t) => {
      const p = Math.min(1, (t - startTime) / 400);
      const ease = p * p * (3 - 2 * p);
      scVolScale = startScale + (endScale - startScale) * ease;
      if (scWidget) {
        try {
          scWidget.setVolume(computeScVolume(getUserVol()));
        } catch {}
      }
      if (p < 1) scFadeRaf = requestAnimationFrame(stepSc);
    };
    scFadeRaf = requestAnimationFrame(stepSc);
  };

  const ensureAudioGraph = () => {
    if (audioCtx) {
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      applyGain();
      return;
    }
    try {
      audioCtx = new Ctx();
      const src = audioCtx.createMediaElementSource(audio);
      filterNode = audioCtx.createBiquadFilter();
      filterNode.type = "lowpass";
      filterNode.Q.value = 0.7;
      filterNode.frequency.value = menuMuffled ? 520 : 20000;
      gainNode = audioCtx.createGain();
      gainNode.gain.value = getUserVol() * speedBoostScale * (menuMuffled ? 0.72 : 1);
      analyserNode = audioCtx.createAnalyser();
      analyserNode.fftSize = 64;
      analyserNode.smoothingTimeConstant = 0.72;

      // Parallel tunnel echo delay branch
      const delay = audioCtx.createDelay(0.5);
      delay.delayTime.value = 0.145;
      const echoLp = audioCtx.createBiquadFilter();
      echoLp.type = "lowpass";
      echoLp.frequency.value = 1800;
      const feedback = audioCtx.createGain();
      feedback.gain.value = 0.36;
      tunnelWetGain = audioCtx.createGain();
      tunnelWetGain.gain.value = 0;

      src.connect(filterNode);
      filterNode.connect(gainNode);
      gainNode.connect(analyserNode);
      analyserNode.connect(audioCtx.destination);
      gainNode.connect(delay);
      delay.connect(echoLp);
      echoLp.connect(feedback);
      feedback.connect(delay);
      echoLp.connect(tunnelWetGain);
      tunnelWetGain.connect(audioCtx.destination);

      audio.volume = 1;
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    } catch {
      audioCtx = null;
      filterNode = null;
      gainNode = null;
      analyserNode = null;
      tunnelWetGain = null;
      applyGain();
    }
  };

  const AUDIO_RE = /\.(mp3|opus|m4a|flac|ogg|wav)$/i;
  let localTracks = [];
  let localIndex = -1;
  let searchQuery = "";
  let errorStreak = 0;

  // SoundCloud hidden widget state
  const scHiddenHost = document.createElement("div");
  scHiddenHost.id = "strada-sc-hidden-host";
  scHiddenHost.setAttribute("aria-hidden", "true");
  document.body.appendChild(scHiddenHost);

  let scIframe = null;
  let scWidget = null;
  let scPlaying = false;
  let scTracks = []; // [{ title, duration }]
  let scIndex = -1;
  let scDuration = 0;
  let scLoading = false;
  let scApiPromise = null;

  const formatTitle = (name) =>
    name.replace(/^.*[\\/]/, "").replace(AUDIO_RE, "").replace(/[_]+/g, " ").trim() || "Untitled";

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

  const formatScSound = (sound, fallbackIdx) => {
    if (!sound) return `Track ${(fallbackIdx ?? 0) + 1}`;
    const title = (sound.title || "").trim();
    const user = (sound.user?.username || "").trim();
    if (!title) return `Track ${(fallbackIdx ?? 0) + 1}`;
    return user && !title.toLowerCase().includes(user.toLowerCase()) ? `${title} — ${user}` : title;
  };

  const buildScEmbedUrl = (url) =>
    "https://w.soundcloud.com/player/?url=" +
    encodeURIComponent(url.trim()) +
    "&color=%23ffd164&auto_play=false&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false&visual=false";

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

  // Build DOM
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
            <div class="sm-sc-bar">
              <div class="sm-sc-form">
                <input class="sm-sc-input" type="url" placeholder="Paste SoundCloud track or playlist URL..." autocomplete="off" spellcheck="false" aria-label="SoundCloud URL" value="${escapeHtml(scPrefs.url)}">
                <button class="sm-add-btn" data-act="sc-load" type="button">Load</button>
              </div>
              <div class="sm-sc-err" hidden></div>
              <div class="sm-sc-recents"></div>
            </div>
            <div class="sm-search-row">
              <input class="sm-search" type="search" placeholder="Search songs... (Ctrl+F)" autocomplete="off" spellcheck="false" aria-label="Search songs">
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
              <button class="sm-add-btn sm-speedvol-btn ${prefs.speedVol ? "active" : ""}" data-act="speedvol" title="Speed-adaptive volume (+18% at highway speed)">Auto</button>
              <button class="sm-add-btn sm-folder-btn" data-act="folder" title="Choose a local music folder">+ Folder</button>
              <input class="sm-folder-input" type="file" webkitdirectory multiple accept=".mp3,.opus,.m4a,.flac,.ogg,.wav,audio/*" hidden>
            </div>
            <div class="sm-list"></div>
          </div>
        </div>
      </div>
      <div class="sm-progress-line" title="Click to seek"><div class="sm-progress-fill"></div><canvas class="sm-viz" width="368" height="6"></canvas></div>
    </div>
  `;

  document.body.appendChild(root);

  const elTitle = root.querySelector(".sm-title");
  const elSearch = root.querySelector(".sm-search");
  const elList = root.querySelector(".sm-list");
  const elVol = root.querySelector(".sm-vol");
  const elFolderBtn = root.querySelector(".sm-folder-btn");
  const elFolderInput = root.querySelector(".sm-folder-input");
  const elProgressLine = root.querySelector(".sm-progress-line");
  const elProgressFill = root.querySelector(".sm-progress-fill");
  const elScBar = root.querySelector(".sm-sc-bar");
  const elScInput = root.querySelector(".sm-sc-input");
  const elScErr = root.querySelector(".sm-sc-err");
  const elScRecents = root.querySelector(".sm-sc-recents");
  const icPlay = root.querySelector(".ic-play");
  const icPause = root.querySelector(".ic-pause");
  const icVol = root.querySelector(".ic-vol");
  const icMuted = root.querySelector(".ic-muted");

  const setProgress = (ratio) => {
    const r = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
    elProgressFill.style.transform = `scaleX(${r})`;
  };

  const activeTracks = () => (prefs.tab === "sc" ? scTracks : localTracks);
  const activeIndex = () => (prefs.tab === "sc" ? scIndex : localIndex);

  const updateBarTitle = () => {
    const list = activeTracks();
    const idx = activeIndex();
    if (prefs.tab === "sc") {
      if (scLoading && !list.length) elTitle.textContent = "Loading SoundCloud...";
      else if (idx >= 0 && list[idx]) elTitle.textContent = list[idx].title;
      else if (scPrefs.url) elTitle.textContent = shortScLabel(scPrefs.url);
      else elTitle.textContent = "SoundCloud";
      return;
    }
    if (!list.length) elTitle.textContent = "Music";
    else if (idx >= 0 && list[idx]) elTitle.textContent = list[idx].title;
    else elTitle.textContent = `${list.length} track${list.length === 1 ? "" : "s"}`;
  };

  const renderList = () => {
    updateBarTitle();
    const list = activeTracks();
    const cur = activeIndex();
    if (!list.length) {
      if (prefs.tab === "sc") {
        elList.innerHTML = scLoading
          ? `<div class="sm-empty">Loading tracks from SoundCloud...</div>`
          : `<div class="sm-empty">Paste a <code>soundcloud.com</code> track or playlist URL above and click <code>Load</code>.</div>`;
      } else {
        elList.innerHTML = `<div class="sm-empty">Click <code>+ Folder</code> to pick a local music folder<br>or drag &amp; drop audio files here.<br>Press <code>Ctrl+F</code> to search.</div>`;
      }
      return;
    }
    const q = searchQuery.trim().toLowerCase();
    const matches = [];
    for (let idx = 0; idx < list.length; idx++) {
      const t = list[idx];
      if (!q || t.title.toLowerCase().includes(q)) matches.push({ t, idx });
    }
    if (!matches.length) {
      elList.innerHTML = `<div class="sm-empty">No songs matching <code>${escapeHtml(searchQuery.trim())}</code></div>`;
      return;
    }
    elList.innerHTML = matches
      .map(
        ({ t, idx }) =>
          `<div class="sm-track ${idx === cur ? "current" : ""}" data-idx="${idx}">
            <span class="sm-track-num">${idx + 1}</span>
            <span class="sm-track-name">${escapeHtml(t.title)}</span>
          </div>`
      )
      .join("");
  };

  const syncPlayState = () => {
    const playing = prefs.tab === "sc" ? scPlaying : !audio.paused && !audio.ended;
    root.classList.toggle("playing", playing);
    icPlay.style.display = playing ? "none" : "";
    icPause.style.display = playing ? "" : "none";
    syncScGameDuck();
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

  const refreshScState = () => {
    if (!scWidget) return;
    try {
      scWidget.getCurrentSoundIndex((idx) => {
        if (typeof idx === "number" && idx >= 0) scIndex = idx;
        scWidget.getCurrentSound((sound) => {
          if (sound) {
            if (Number.isFinite(sound.duration) && sound.duration > 0) scDuration = sound.duration;
            if (scIndex >= 0 && scTracks[scIndex]) {
              scTracks[scIndex].title = formatScSound(sound, scIndex);
            } else if (sound.title && !scTracks.length) {
              scTracks = [{ title: formatScSound(sound, 0), duration: sound.duration || 0 }];
              scIndex = 0;
            }
          }
          renderList();
        });
      });
      scWidget.isPaused((p) => {
        scPlaying = !p;
        syncPlayState();
      });
    } catch {}
  };

  const bindScWidget = (iframe) => {
    scWidget = null;
    scPlaying = false;
    scTracks = [];
    scIndex = -1;
    scDuration = 0;
    scLoading = true;
    setProgress(0);
    syncPlayState();
    renderList();

    ensureScApi().then((Widget) => {
      if (!Widget || iframe !== scIframe) return;
      try {
        const w = Widget(iframe);
        scWidget = w;
        const ev = Widget.Events || {
          READY: "ready",
          PLAY: "play",
          PAUSE: "pause",
          FINISH: "finish",
          PLAY_PROGRESS: "playProgress",
        };
        w.bind(ev.READY, () => {
          if (iframe !== scIframe) return;
          scLoading = false;
          applyGain();
          w.getSounds((sounds) => {
            if (iframe !== scIframe) return;
            if (Array.isArray(sounds) && sounds.length) {
              scTracks = sounds.map((s, i) => ({
                title: formatScSound(s, i),
                duration: s?.duration || 0,
              }));
            }
            refreshScState();
          });
        });
        w.bind(ev.PLAY, () => {
          if (iframe !== scIframe) return;
          scPlaying = true;
          scLoading = false;
          syncPlayState();
          refreshScState();
        });
        w.bind(ev.PAUSE, () => {
          if (iframe !== scIframe) return;
          scPlaying = false;
          syncPlayState();
        });
        w.bind(ev.PLAY_PROGRESS, (e) => {
          if (iframe !== scIframe || prefs.tab !== "sc") return;
          if (e && Number.isFinite(e.relativePosition)) setProgress(e.relativePosition);
        });
        w.bind(ev.FINISH, () => {
          if (iframe !== scIframe) return;
          scPlaying = false;
          syncPlayState();
          if (prefs.repeat === "one") {
            try { w.seekTo(0); w.play(); } catch {}
          } else if (prefs.shuffle && scTracks.length > 1) {
            let next = scIndex;
            while (next === scIndex) next = Math.floor(Math.random() * scTracks.length);
            try { w.skip(next); w.play(); } catch {}
          }
          setTimeout(() => { if (iframe === scIframe) refreshScState(); }, 280);
        });
      } catch {
        scLoading = false;
        renderList();
      }
    });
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

    scHiddenHost.innerHTML = "";
    scIframe = document.createElement("iframe");
    scIframe.allow = "autoplay";
    scIframe.referrerPolicy = "origin";
    scIframe.title = "SoundCloud audio engine";
    scIframe.src = buildScEmbedUrl(url);
    scHiddenHost.appendChild(scIframe);
    bindScWidget(scIframe);
  };

  const syncTab = () => {
    const tab = prefs.tab === "sc" ? "sc" : "local";
    prefs.tab = tab;
    root.querySelectorAll(".sm-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    elScBar.classList.toggle("active", tab === "sc");
    elFolderBtn.style.display = tab === "sc" ? "none" : "";
    setProgress(0);
    if (tab === "sc") {
      audio.pause();
      if (scPrefs.url && !scIframe) {
        loadSoundCloud(scPrefs.url);
      } else {
        renderList();
      }
    } else {
      if (scWidget) {
        try { scWidget.pause(); } catch {}
      } else {
        sendScCmd("pause");
      }
      scPlaying = false;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setProgress(audio.currentTime / audio.duration);
      }
      renderList();
    }
    syncPlayState();
  };

  const revokeTracks = () => {
    for (const t of localTracks) {
      if (t.revoke && t.url) {
        try { URL.revokeObjectURL(t.url); } catch {}
      }
    }
  };

  const loadLocalTrack = (idx, autoplay = true) => {
    if (!localTracks.length) return;
    localIndex = ((idx % localTracks.length) + localTracks.length) % localTracks.length;
    audio.src = localTracks[localIndex].url;
    setProgress(0);
    renderList();
    if (autoplay) {
      if (scWidget) {
        try { scWidget.pause(); } catch {}
      } else {
        sendScCmd("pause");
      }
      scPlaying = false;
      ensureAudioGraph();
      audio.play().catch((err) => console.warn("[STRADA Music] Play failed:", localTracks[localIndex]?.title, err));
    }
  };

  const nextLocal = (autoplay = true) => {
    if (!localTracks.length) return;
    if (prefs.shuffle && localTracks.length > 1) {
      let next = localIndex;
      while (next === localIndex) next = Math.floor(Math.random() * localTracks.length);
      loadLocalTrack(next, autoplay);
    } else {
      loadLocalTrack(localIndex + 1, autoplay);
    }
  };

  const prevLocal = () => {
    if (!localTracks.length) return;
    if (audio.currentTime > 3) audio.currentTime = 0;
    else loadLocalTrack(localIndex - 1, !audio.paused);
  };

  const blurOnAction = (el) => {
    if (el && typeof el.blur === "function") el.blur();
  };

  elProgressLine.addEventListener("click", (e) => {
    const rect = elProgressLine.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    if (prefs.tab === "sc") {
      if (scWidget && scDuration > 0) {
        try { scWidget.seekTo(ratio * scDuration); setProgress(ratio); } catch {}
      }
    } else if (Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = ratio * audio.duration;
      setProgress(ratio);
    }
  });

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
      const idx = Number(trackEl.dataset.idx);
      if (prefs.tab === "sc") {
        scIndex = idx;
        renderList();
        if (scWidget) {
          try { scWidget.skip(idx); scWidget.play(); } catch {}
          setTimeout(refreshScState, 280);
        }
      } else {
        loadLocalTrack(idx, true);
      }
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
      if (!localTracks.length) {
        elFolderInput.click();
        return;
      }
      if (localIndex < 0) loadLocalTrack(0, true);
      else if (audio.paused) {
        if (scWidget) {
          try { scWidget.pause(); } catch {}
        } else {
          sendScCmd("pause");
        }
        ensureAudioGraph();
        audio.play().catch((err) => console.warn("[STRADA Music] Play failed:", localTracks[localIndex]?.title, err));
      } else {
        audio.pause();
      }
    } else if (act === "next") {
      if (prefs.tab === "sc") {
        if (scWidget) {
          if (prefs.shuffle && scTracks.length > 1) {
            let next = scIndex;
            while (next === scIndex) next = Math.floor(Math.random() * scTracks.length);
            try { scWidget.skip(next); scWidget.play(); } catch {}
          } else {
            try { scWidget.next(); } catch { sendScCmd("next"); }
          }
        } else {
          sendScCmd("next");
        }
        setTimeout(refreshScState, 300);
      } else nextLocal(!audio.paused || localIndex < 0);
    } else if (act === "prev") {
      if (prefs.tab === "sc") {
        if (scWidget) {
          try { scWidget.prev(); } catch { sendScCmd("prev"); }
        } else {
          sendScCmd("prev");
        }
        setTimeout(refreshScState, 300);
      } else prevLocal();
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
    } else if (act === "speedvol") {
      prefs.speedVol = !prefs.speedVol;
      actEl.classList.toggle("active", prefs.speedVol);
      if (!prefs.speedVol) { speedBoostScale = 1; applyGain(); }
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
          savePrefs();
          syncOpenState();
        }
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
        const idx = Number(first.dataset.idx);
        if (prefs.tab === "sc") {
          scIndex = idx;
          renderList();
          if (scWidget) {
            try { scWidget.skip(idx); scWidget.play(); } catch {}
            setTimeout(refreshScState, 280);
          }
        } else {
          loadLocalTrack(idx, true);
        }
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

  audio.addEventListener("play", () => { errorStreak = 0; syncPlayState(); });
  audio.addEventListener("pause", syncPlayState);
  audio.addEventListener("error", () => {
    syncPlayState();
    if (!localTracks.length) return;
    console.warn("[STRADA Music] Unsupported/failed track:", localTracks[localIndex]?.title, audio.error);
    errorStreak++;
    if (errorStreak < Math.min(localTracks.length, 5)) nextLocal(true);
    else elTitle.textContent = "Audio format unsupported";
  });
  audio.addEventListener("ended", () => {
    if (prefs.repeat === "one") {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else nextLocal(true);
  });
  audio.addEventListener("timeupdate", () => {
    if (prefs.tab !== "local" || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    setProgress(audio.currentTime / audio.duration);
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
    localTracks = audioFiles.map((f) => ({ title: formatTitle(f.name), url: URL.createObjectURL(f), revoke: true }));
    searchQuery = "";
    elSearch.value = "";
    errorStreak = 0;
    loadLocalTrack(0, true);
  };

  const appendLocalFiles = (fileList) => {
    const audioFiles = filterAudioFiles(fileList).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    );
    if (!audioFiles.length) return;
    const startIdx = localTracks.length;
    for (const f of audioFiles) localTracks.push({ title: formatTitle(f.name), url: URL.createObjectURL(f), revoke: true });
    if (localIndex < 0) loadLocalTrack(startIdx, true);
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
      if (Array.isArray(list) && list.length && !localTracks.length) {
        localTracks = list
          .filter((item) => typeof item === "string" && item.trim())
          .map((file) => ({
            title: formatTitle(file),
            url: "./music/" + encodeURIComponent(file).replace(/%2F/g, "/"),
          }));
        localIndex = 0;
        audio.src = localTracks[0].url;
        if (prefs.tab === "local") renderList();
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

  // Observe #overlay to trigger 0.4s feedback-killer muffle when entering/leaving menus
  const overlayEl = document.getElementById("overlay");
  if (overlayEl) {
    const syncOverlayMuffle = () => setMenuMuffle(!overlayEl.hidden);
    syncOverlayMuffle();
    const menuObs = new MutationObserver(syncOverlayMuffle);
    menuObs.observe(overlayEl, { attributes: true, attributeFilter: ["hidden", "class"] });
  }
  window.addEventListener("strada-map-ready", syncScGameDuck);

  // Driving media hotkeys: [ prev, ] next, \ play/pause
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    if (e.target?.closest?.("input,textarea,select,[contenteditable]")) return;
    if (e.key === "[") {
      e.preventDefault();
      root.querySelector('[data-act="prev"]')?.click();
    } else if (e.key === "]") {
      e.preventDefault();
      root.querySelector('[data-act="next"]')?.click();
    } else if (e.key === "\\") {
      e.preventDefault();
      root.querySelector('[data-act="play"]')?.click();
    }
  });

  // Tunnel echo + speed-adaptive volume + bottom micro-visualizer loop
  const elViz = root.querySelector(".sm-viz");
  const vizCtx = elViz?.getContext("2d");
  const vizBins = new Uint8Array(32);
  let lastSpeedVolTick = 0;

  const audioLoop = (now) => {
    requestAnimationFrame(audioLoop);
    const mapApi = window.__stradaMap;

    // 1. Tunnel echo wet gain smooth ramp (0.35s)
    if (tunnelWetGain && audioCtx && mapApi?.game?.u?.under) {
      const inTunnel = mapApi.game.u.under.value > 0.1;
      if (inTunnel !== tunnelActive) {
        tunnelActive = inTunnel;
        const t = audioCtx.currentTime;
        tunnelWetGain.gain.cancelScheduledValues(t);
        tunnelWetGain.gain.setValueAtTime(tunnelWetGain.gain.value, t);
        tunnelWetGain.gain.linearRampToValueAtTime(inTunnel ? 0.36 : 0, t + 0.35);
      }
    }

    // 2. Speed-adaptive volume (+0% at <=60 km/h to +18% at >=240 km/h)
    if (prefs.speedVol && mapApi?.state && now - lastSpeedVolTick > 140) {
      lastSpeedVolTick = now;
      const kmh = Math.abs(mapApi.state.vel || 0) * 3.6;
      const ratio = Math.max(0, Math.min(1, (kmh - 60) / 180));
      const targetScale = 1 + ratio * 0.18;
      if (Math.abs(targetScale - speedBoostScale) > 0.01) {
        speedBoostScale = targetScale;
        if (!menuMuffled) applyGain();
      }
    }

    // 3. Subtle bottom-line audio visualizer (local audio Web Audio analyser)
    if (vizCtx && elViz) {
      const w = elViz.width, h = elViz.height;
      vizCtx.clearRect(0, 0, w, h);
      if (analyserNode && prefs.tab === "local" && !audio.paused && !audio.ended) {
        analyserNode.getByteFrequencyData(vizBins);
        const accent = getComputedStyle(document.documentElement).getPropertyValue("--strada-accent").trim() || "#ffd164";
        vizCtx.fillStyle = accent;
        const bars = 28;
        const bw = w / bars;
        for (let i = 0; i < bars; i++) {
          const v = (vizBins[i] || 0) / 255;
          const bh = Math.max(0, v * h);
          if (bh > 0.4) vizCtx.fillRect(i * bw + 1, h - bh, bw - 2, bh);
        }
      }
    }
  };
  requestAnimationFrame(audioLoop);
})();
