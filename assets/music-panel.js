(() => {
  const PREFS_KEY = "strada-music-prefs-v2";
  const defaultPrefs = { volume: 1.4, muted: false, shuffle: false, repeat: "all", open: false };
  let prefs = { ...defaultPrefs };
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    if (saved && typeof saved === "object") prefs = { ...defaultPrefs, ...saved };
  } catch {}

  const savePrefs = () => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  };

  const audio = new Audio();
  audio.preload = "metadata";
  audio.crossOrigin = "anonymous";

  // Web Audio boost chain (allows >100% gain without clipping over loud engine SFX)
  let audioCtx = null;
  let gainNode = null;
  const ensureAudioGraph = () => {
    if (audioCtx) {
      if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      audioCtx = new Ctx();
      const src = audioCtx.createMediaElementSource(audio);
      gainNode = audioCtx.createGain();
      const comp = audioCtx.createDynamicsCompressor();
      comp.threshold.value = -3;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      src.connect(gainNode);
      gainNode.connect(comp);
      comp.connect(audioCtx.destination);
      gainNode.gain.value = prefs.muted ? 0 : prefs.volume;
      audio.volume = 1;
    } catch {
      audioCtx = null;
      gainNode = null;
    }
  };
  audio.volume = prefs.muted ? 0 : Math.min(1, prefs.volume);

  let tracks = []; // { title, url, revoke? }
  let currentIndex = -1;
  let seeking = false;

  const formatTitle = (name) =>
    name
      .replace(/^.*[\\/]/, "")
      .replace(/\.(mp3|opus|m4a|flac|ogg|wav)$/i, "")
      .replace(/[_]+/g, " ")
      .trim() || "Untitled";

  const formatTime = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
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
      <div class="sm-drawer">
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
          <input class="sm-vol" type="range" min="0" max="3" step="0.05" value="${prefs.volume}" aria-label="Volume">
          <div class="sm-spacer"></div>
          <button class="sm-btn ${prefs.shuffle ? "active" : ""}" data-act="shuffle" title="Shuffle" aria-label="Shuffle">
            <svg viewBox="0 0 16 16"><path d="M11 2h3v3h-1.5V3.6L9.9 6.2 8.8 5.1 11.4 2.5H11V2zM2 4h3.2l6.6 7.5H12.5V10H14v3h-3v-1.5h.4L4.8 4H2V4zm0 8h2.8l2-2.3 1.1 1.1-2.5 2.7H2V12z"/></svg>
          </button>
          <button class="sm-btn ${prefs.repeat === "one" ? "active" : ""}" data-act="repeat" title="Repeat: All / One" aria-label="Repeat mode">
            <svg viewBox="0 0 16 16"><path d="M11 2l3 2.5L11 7V5.2H4.5A1.5 1.5 0 0 0 3 6.7V9H1.5V6.7a3 3 0 0 1 3-3H11V2zm-6 12l-3-2.5L5 9v1.8h6.5a1.5 1.5 0 0 0 1.5-1.5V7h1.5v2.3a3 3 0 0 1-3 3H5V14z"/></svg>
          </button>
          <button class="sm-add-btn" data-act="pick" title="Load local MP3 files">+ MP3</button>
          <input class="sm-file-input" type="file" accept=".mp3,.opus,.m4a,.flac,.ogg,.wav,audio/*" multiple hidden>
        </div>
        <div class="sm-list"></div>
      </div>
    </div>
  `;

  document.body.appendChild(root);

  const elTitle = root.querySelector(".sm-title");
  const elList = root.querySelector(".sm-list");
  const elSeek = root.querySelector(".sm-seek");
  const elCur = root.querySelector(".sm-time.cur");
  const elEnd = root.querySelector(".sm-time.end");
  const elVol = root.querySelector(".sm-vol");
  const elFileInput = root.querySelector(".sm-file-input");
  const icPlay = root.querySelector(".ic-play");
  const icPause = root.querySelector(".ic-pause");
  const icVol = root.querySelector(".ic-vol");
  const icMuted = root.querySelector(".ic-muted");
  const icChev = root.querySelector(".ic-chev");

  const syncPlayState = () => {
    const playing = !audio.paused && !audio.ended;
    root.classList.toggle("playing", playing);
    icPlay.style.display = playing ? "none" : "";
    icPause.style.display = playing ? "" : "none";
  };

  const syncMuteState = () => {
    const isMuted = prefs.muted || prefs.volume === 0;
    icVol.style.display = isMuted ? "none" : "";
    icMuted.style.display = isMuted ? "" : "none";
    const targetGain = prefs.muted ? 0 : prefs.volume;
    if (gainNode) {
      gainNode.gain.value = targetGain;
      audio.volume = 1;
    } else {
      audio.volume = Math.min(1, targetGain);
    }
  };

  const syncOpenState = () => {
    root.classList.toggle("open", prefs.open);
    icChev.style.transform = prefs.open ? "rotate(180deg)" : "";
  };

  const renderList = () => {
    if (!tracks.length) {
      elTitle.textContent = "No MP3s";
      elList.innerHTML = `<div class="sm-empty">Drop <code>.mp3</code> files into <code>music/</code><br>or drag &amp; drop MP3s here.</div>`;
      return;
    }
    if (currentIndex >= 0 && tracks[currentIndex]) {
      elTitle.textContent = tracks[currentIndex].title;
    } else {
      elTitle.textContent = `${tracks.length} track${tracks.length === 1 ? "" : "s"}`;
    }
    elList.innerHTML = tracks
      .map(
        (t, idx) =>
          `<div class="sm-track ${idx === currentIndex ? "current" : ""}" data-idx="${idx}">
            <span class="sm-track-num">${idx + 1}</span>
            <span class="sm-track-name">${t.title.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]))}</span>
          </div>`
      )
      .join("");
  };

  let errorStreak = 0;
  const loadTrack = (idx, autoplay = true) => {
    if (!tracks.length) return;
    currentIndex = ((idx % tracks.length) + tracks.length) % tracks.length;
    audio.src = tracks[currentIndex].url;
    elSeek.value = 0;
    elCur.textContent = "0:00";
    elEnd.textContent = "0:00";
    renderList();
    if (autoplay) {
      ensureAudioGraph();
      audio.play().catch((err) => {
        console.warn("[STRADA Music] Play failed:", tracks[currentIndex]?.title, err);
      });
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
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
    } else {
      loadTrack(currentIndex - 1, !audio.paused);
    }
  };

  // Prevent driving key hijacking on any interaction
  const blurOnAction = (el) => {
    if (el && typeof el.blur === "function") el.blur();
  };

  root.addEventListener("click", (e) => {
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
    } else if (act === "play") {
      if (!tracks.length) {
        elFileInput.click();
        return;
      }
      if (currentIndex < 0) {
        loadTrack(0, true);
      } else if (audio.paused) {
        ensureAudioGraph();
        audio.play().catch((err) => {
          console.warn("[STRADA Music] Play failed:", tracks[currentIndex]?.title, err);
        });
      } else {
        audio.pause();
      }
    } else if (act === "next") {
      nextTrack(!audio.paused || currentIndex < 0);
    } else if (act === "prev") {
      prevTrack();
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
    } else if (act === "pick") {
      elFileInput.click();
    }
  });

  // Prevent keydown inside panel from bubbling or locking focus
  root.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key.startsWith("Arrow")) e.stopPropagation();
  });

  elVol.addEventListener("input", () => {
    prefs.volume = Number(elVol.value);
    if (prefs.volume > 0 && prefs.muted) prefs.muted = false;
    savePrefs();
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
    if (Number.isFinite(audio.duration)) {
      audio.currentTime = (Number(elSeek.value) / 1000) * audio.duration;
    }
    seeking = false;
    blurOnAction(elSeek);
  });

  audio.addEventListener("play", () => {
    errorStreak = 0;
    syncPlayState();
  });
  audio.addEventListener("pause", syncPlayState);
  audio.addEventListener("error", () => {
    syncPlayState();
    if (!tracks.length) return;
    console.warn("[STRADA Music] Unsupported/failed track:", tracks[currentIndex]?.title, audio.error);
    errorStreak++;
    if (errorStreak < Math.min(tracks.length, 5)) {
      nextTrack(true);
    } else {
      elTitle.textContent = "Audio format unsupported";
    }
  });
  audio.addEventListener("ended", () => {
    if (prefs.repeat === "one") {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else {
      nextTrack(true);
    }
  });
  audio.addEventListener("loadedmetadata", () => {
    elEnd.textContent = formatTime(audio.duration);
  });
  audio.addEventListener("timeupdate", () => {
    if (seeking || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    elCur.textContent = formatTime(audio.currentTime);
    elEnd.textContent = formatTime(audio.duration);
    elSeek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
  });

  const addLocalFiles = (fileList) => {
    const mp3s = Array.from(fileList || []).filter((f) => /\.(mp3|opus|m4a|flac|ogg|wav)$/i.test(f.name) || f.type.startsWith("audio/"));
    if (!mp3s.length) return;
    const startIdx = tracks.length;
    for (const f of mp3s) {
      tracks.push({ title: formatTitle(f.name), url: URL.createObjectURL(f), revoke: true });
    }
    if (currentIndex < 0) {
      loadTrack(startIdx, true);
    } else {
      renderList();
    }
  };

  elFileInput.addEventListener("change", () => {
    addLocalFiles(elFileInput.files);
    elFileInput.value = "";
  });

  root.addEventListener("dragover", (e) => {
    e.preventDefault();
    root.classList.add("dragover");
  });
  root.addEventListener("dragleave", () => root.classList.remove("dragover"));
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    root.classList.remove("dragover");
    addLocalFiles(e.dataTransfer?.files);
  });

  syncOpenState();
  syncMuteState();

  // Load music/tracks.json from music/ subfolder
  fetch("./music/tracks.json", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : []))
    .then((list) => {
      if (Array.isArray(list)) {
        tracks = list
          .filter((item) => typeof item === "string" && item.trim())
          .map((file) => ({
            title: formatTitle(file),
            url: "./music/" + encodeURIComponent(file).replace(/%2F/g, "/"),
          }));
      }
      renderList();
      if (tracks.length) {
        currentIndex = 0;
        audio.src = tracks[0].url;
        renderList();
      }
    })
    .catch(() => renderList());

  // Show music panel once loading screen finishes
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
