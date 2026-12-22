(() => {
  const ACCENTS = ["#ffd164", "#66e3ff", "#ff5a43", "#6ef0b4", "#b884ff", "#f4f4ed"];

  let api = null;
  let rafId = 0;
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
  const elTelemetry = root.querySelector(".sx-telemetry");
  const fillThr = root.querySelector(".sx-fill.thr");
  const fillBrk = root.querySelector(".sx-fill.brk");
  const fillNos = root.querySelector(".sx-fill.nos");
  const elGdot = root.querySelector(".sx-gdot");

  function applyPrefs(prefs) {
    const idx = Number(prefs?.hudAccent) || 0;
    const color = ACCENTS[idx] || ACCENTS[0];
    window.__stradaAccent = color;

    const docStyle = document.documentElement.style;
    docStyle.setProperty("--strada-accent", color);
    docStyle.setProperty("--gold", color);
    docStyle.setProperty("--accent", color);
    docStyle.setProperty("--amber", color);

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

    const needlePath = document.querySelector("#needle path");
    if (needlePath) needlePath.setAttribute("fill", color);

    elTelemetry.style.display = prefs?.telemetry === false ? "none" : "flex";

    if (api?.app?.hud) api.app.hud.nextMap = 0;
  }

  window.__stradaExtras = { applyPrefs };

  function tick() {
    rafId = requestAnimationFrame(tick);
    if (!api) return;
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

    // Keep tachometer needle matched if redline rebuild recreated SVG
    const needlePath = document.querySelector("#needle path");
    if (needlePath && window.__stradaAccent && needlePath.getAttribute("fill") !== window.__stradaAccent) {
      needlePath.setAttribute("fill", window.__stradaAccent);
    }

    // Silent near-miss boost refill (+18%)
    if (state.vel > 22 && state.nearby?.length && !state.wrecked) {
      for (let i = 0; i < state.nearby.length; i++) {
        const tc = state.nearby[i];
        if (!tc || !tc.active || passedSet.has(tc)) continue;
        if (Math.abs(tc.d - state.d) < 3.4 && Math.abs(tc.l - state.l) < 2.65) {
          passedSet.add(tc);
          state.boostTank = Math.min(1, (state.boostTank ?? 1) + 0.18);
        }
      }
    }
  }

  const init = () => {
    if (!window.__stradaMap) return;
    api = window.__stradaMap;
    root.classList.add("ready");
    applyPrefs(api.app.prefs);
    tick();
  };
  if (window.__stradaMap) init();
  else window.addEventListener("strada-map-ready", init, { once: true });
})();
