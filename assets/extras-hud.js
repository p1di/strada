(() => {
  const ACCENTS = ["#ffd164", "#66e3ff", "#ff5a43", "#6ef0b4", "#b884ff", "#f4f4ed"];
  const BEST_KEY = "strada-best-combo-v1";
  let bestCombo = 0;
  try { bestCombo = Number(localStorage.getItem(BEST_KEY)) || 0; } catch {}

  let api = null;
  let rafId = 0;
  let lastTime = 0;

  // Combo state
  let comboScore = 0;
  let comboMult = 1;
  let comboTimer = 0;
  let comboLabel = "";
  let passedSet = new WeakSet();

  // Rewind key state
  window.__stradaRewindHeld = false;
  window.__stradaRewindActive = false;

  const isTyping = (t) => !!t?.closest?.("input,textarea,select,[contenteditable]");
  window.addEventListener("keydown", (e) => {
    if (e.code === "Backspace" && !isTyping(e.target) && api && !api.app.menu.page) {
      e.preventDefault();
      window.__stradaRewindHeld = true;
    }
  });
  window.addEventListener("keyup", (e) => {
    if (e.code === "Backspace") window.__stradaRewindHeld = false;
  });
  window.addEventListener("blur", () => {
    window.__stradaRewindHeld = false;
  });

  // Build HUD DOM
  const root = document.createElement("div");
  root.id = "strada-extras";
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = `
    <div class="sx-rewind">⏪ Rewinding</div>
    <div class="sx-combo">
      <span class="sx-combo-label">Drift</span>
      <span class="sx-combo-score">0</span>
      <span class="sx-combo-mult">×1</span>
    </div>
    <div class="sx-telemetry">
      <div class="sx-bars">
        <div class="sx-bar-row"><span>THR</span><div class="sx-track"><div class="sx-fill thr"></div></div></div>
        <div class="sx-bar-row"><span>BRK</span><div class="sx-track"><div class="sx-fill brk"></div></div></div>
        <div class="sx-bar-row"><span>NOS</span><div class="sx-track"><div class="sx-fill nos"></div></div></div>
      </div>
      <div class="sx-gbox"><div class="sx-gdot"></div></div>
    </div>
  `;
  document.body.appendChild(root);

  const elRewind = root.querySelector(".sx-rewind");
  const elCombo = root.querySelector(".sx-combo");
  const elComboLabel = root.querySelector(".sx-combo-label");
  const elComboScore = root.querySelector(".sx-combo-score");
  const elComboMult = root.querySelector(".sx-combo-mult");
  const elTelemetry = root.querySelector(".sx-telemetry");
  const fillThr = root.querySelector(".sx-fill.thr");
  const fillBrk = root.querySelector(".sx-fill.brk");
  const fillNos = root.querySelector(".sx-fill.nos");
  const elGdot = root.querySelector(".sx-gdot");

  // 3D Custom Licence Plate mesh
  let plateMesh = null;
  let plateCanvas = null;
  let plateTex = null;
  let lastPlateKey = "";

  function updatePlate() {
    if (!api || !api.T || !api.game?.car?.shell) return;
    const text = (api.app.prefs?.plateText || "").trim().toUpperCase().slice(0, 10);
    const carId = api.state.carId;
    const shell = api.game.car.shell;
    if (!text) {
      if (plateMesh) plateMesh.visible = false;
      lastPlateKey = "";
      return;
    }
    const key = carId + "|" + text;
    if (plateMesh && plateMesh.parent === shell && key === lastPlateKey) {
      plateMesh.visible = true;
      return;
    }
    const { T, carGeom } = api;
    if (!plateCanvas) {
      plateCanvas = document.createElement("canvas");
      plateCanvas.width = 512;
      plateCanvas.height = 112;
    }
    const ctx = plateCanvas.getContext("2d");
    // Crisp Italian/EU plate graphic
    ctx.fillStyle = "#f2f1ea";
    ctx.fillRect(0, 0, 512, 112);
    ctx.fillStyle = "#164694";
    ctx.fillRect(0, 0, 58, 112);
    ctx.fillRect(454, 0, 58, 112);
    ctx.fillStyle = "#ffd140";
    ctx.beginPath();
    ctx.arc(29, 34, 12, 0, Math.PI * 2);
    ctx.strokeStyle = "#ffd140";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([2.5, 3.8]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 28px Bahnschrift, Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("I", 29, 80);
    ctx.strokeStyle = "#1c1f24";
    ctx.lineWidth = 5;
    ctx.strokeRect(2.5, 2.5, 507, 107);
    ctx.fillStyle = "#14171a";
    ctx.font = "700 62px Bahnschrift, Consolas, monospace";
    ctx.fillText(text, 256, 60);

    if (!plateTex) {
      plateTex = new T.Texture();
      plateTex.image = plateCanvas;
    }
    plateTex.needsUpdate = true;

    if (!plateMesh) {
      const geo = new T.BufferGeometry();
      const hw = 0.26, hh = 0.056;
      geo.setAttribute("position", new T.BufferAttribute(new Float32Array([
        -hw, -hh, 0,  hw, -hh, 0,  hw, hh, 0,
        -hw, -hh, 0,  hw,  hh, 0, -hw, hh, 0,
      ]), 3));
      geo.setAttribute("uv", new T.BufferAttribute(new Float32Array([
        0, 0, 1, 0, 1, 1,
        0, 0, 1, 1, 0, 1,
      ]), 2));
      const mat = new T.ShaderMaterial({
        uniforms: { uMap: { value: plateTex } },
        vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `uniform sampler2D uMap; varying vec2 vUv; void main(){ gl_FragColor=texture2D(uMap,vUv); }`,
      });
      plateMesh = new T.Mesh(geo, mat);
      plateMesh.layers.set(0);
    }

    const tail = (carGeom?.[carId]?.tail ?? 2.25) + 0.035;
    const py = [0.53, 0.49, 0.56][carId] ?? 0.52;
    plateMesh.position.set(0, py, tail);
    plateMesh.rotation.set(-0.08, 0, 0);
    if (plateMesh.parent !== shell) shell.add(plateMesh);
    plateMesh.visible = true;
    lastPlateKey = key;
  }

  function applyPrefs(prefs) {
    const idx = Number(prefs?.hudAccent) || 0;
    const color = ACCENTS[idx] || ACCENTS[0];
    document.documentElement.style.setProperty("--strada-accent", color);
    const hud = document.getElementById("hud");
    if (hud) {
      hud.style.setProperty("--accent", color);
      hud.style.setProperty("--gold", color);
    }
    const overlay = document.getElementById("overlay");
    if (overlay) {
      overlay.style.setProperty("--gold", color);
      overlay.style.setProperty("--accent", color);
    }
    elTelemetry.style.display = prefs?.telemetry === false ? "none" : "flex";
    updatePlate();
  }

  window.__stradaExtras = { applyPrefs, updatePlate };

  function addCombo(pts, label) {
    comboScore += pts;
    comboLabel = label;
    comboTimer = 2.2;
    elComboLabel.textContent = label;
  }

  function tick(now) {
    rafId = requestAnimationFrame(tick);
    if (!api) return;
    const dt = lastTime ? Math.min(0.05, (now - lastTime) * 0.001) : 0.016;
    lastTime = now;
    const { state, app } = api;
    const inMenu = !!app.menu.page;
    root.hidden = inMenu || app.hideHud;
    if (root.hidden) return;

    // Rewind pill
    elRewind.classList.toggle("show", !!window.__stradaRewindActive);

    // Telemetry bars & G-force reticle
    fillThr.style.transform = `scaleX(${Math.max(0, Math.min(1, state.throttle || 0))})`;
    fillBrk.style.transform = `scaleX(${Math.max(0, Math.min(1, state.brake || 0))})`;
    fillNos.style.transform = `scaleX(${Math.max(0, Math.min(1, state.boostTank ?? 1))})`;
    const gx = Math.max(-1, Math.min(1, (state.ay || 0) / 14)) * 13;
    const gy = Math.max(-1, Math.min(1, -(state.ax || 0) / 14)) * 13;
    elGdot.style.transform = `translate(${gx.toFixed(1)}px, ${gy.toFixed(1)}px)`;

    // Drift detection
    if (state.vel > 12 && (Math.abs(state.slide || 0) > 0.16 || (Math.abs(state.yaw || 0) > 0.18 && (state.slipRatio || 0) > 0.12))) {
      const rate = Math.round(state.vel * (12 + Math.abs(state.yaw || 0) * 60) * dt);
      if (rate > 0) addCombo(rate, "Drift");
      if (comboScore > 1200) comboMult = Math.min(5, 1 + Math.floor(comboScore / 1500));
    }

    // Near-miss detection (also refills +18% Boost!)
    if (state.vel > 22 && state.nearby?.length && !state.wrecked) {
      for (let i = 0; i < state.nearby.length; i++) {
        const tc = state.nearby[i];
        if (!tc || !tc.active || passedSet.has(tc)) continue;
        if (Math.abs(tc.d - state.d) < 3.4 && Math.abs(tc.l - state.l) < 2.65) {
          passedSet.add(tc);
          comboMult = Math.min(5, comboMult + 1);
          addCombo(Math.round(250 + state.vel * 6), "Near Miss");
          state.boostTank = Math.min(1, (state.boostTank ?? 1) + 0.18);
        }
      }
    }

    if (comboTimer > 0) {
      comboTimer -= dt;
      elCombo.classList.add("show");
      elComboScore.textContent = (comboScore * comboMult).toLocaleString();
      elComboMult.textContent = `×${comboMult}`;
      if (comboTimer <= 0) {
        const total = comboScore * comboMult;
        if (total > bestCombo) {
          bestCombo = total;
          try { localStorage.setItem(BEST_KEY, String(bestCombo)); } catch {}
        }
        comboScore = 0;
        comboMult = 1;
        elCombo.classList.remove("show");
      }
    }

    // Re-attach plate if car changed
    if (api.game?.car?.shell && (!plateMesh || plateMesh.parent !== api.game.car.shell)) {
      updatePlate();
    }
  }

  const init = () => {
    if (!window.__stradaMap) return;
    api = window.__stradaMap;
    root.classList.add("ready");
    applyPrefs(api.app.prefs);
    tick(performance.now());
  };
  if (window.__stradaMap) init();
  else window.addEventListener("strada-map-ready", init, { once: true });
})();
