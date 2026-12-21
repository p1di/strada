(() => {
  let mapApi = null;
  let open = false;
  let zoomMode = "full"; // "full" | "follow"
  let rafId = 0;
  let routePoints = null; // sampled [{d, x, z}]
  let bounds = null;

  const overlay = document.createElement("div");
  overlay.id = "strada-map-max";
  overlay.setAttribute("aria-label", "Maximized route map");
  overlay.innerHTML = `
    <div class="mm-card" role="dialog" aria-modal="false">
      <div class="mm-head">
        <div class="mm-title-group">
          <div class="mm-title">Passo Sera · Route Map</div>
          <div class="mm-sub"></div>
        </div>
        <div class="mm-actions">
          <button class="mm-btn active" data-mode="full" type="button">Full route</button>
          <button class="mm-btn" data-mode="follow" type="button">Follow car</button>
          <button class="mm-btn mm-close" data-act="close" type="button" title="Close (M / Esc)" aria-label="Close map">×</button>
        </div>
      </div>
      <div class="mm-body">
        <canvas></canvas>
        <div class="mm-legend">
          <span><i class="mm-dot" style="background:#ffd164"></i>You</span>
          <span><i class="mm-dot" style="background:#d9e2e6"></i>Traffic</span>
          <span><i class="mm-dot" style="background:#7fb8d8"></i>Tunnel</span>
          <span><i class="mm-dot" style="background:#e8a85c"></i>Bridge</span>
          <span><i class="mm-dot" style="background:#9ef0d0"></i>Stage</span>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const canvas = overlay.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const elSub = overlay.querySelector(".mm-sub");

  function buildRouteCache() {
    if (routePoints || !mapApi) return;
    const { roadToWorld, roadLength } = mapApi;
    const pts = [];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const step = 40;
    for (let d = 0; d <= roadLength; d += step) {
      const p = roadToWorld(d, 0);
      pts.push({ d, x: p.x, z: p.z });
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const endP = roadToWorld(roadLength, 0);
    pts.push({ d: roadLength, x: endP.x, z: endP.z });
    routePoints = pts;
    bounds = { minX, maxX, minZ, maxZ, w: Math.max(1, maxX - minX), h: Math.max(1, maxZ - minZ) };
  }

  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { w: rect.width, h: rect.height, dpr };
  }

  function currentStageName(d) {
    const stages = mapApi.stages || [];
    let name = stages[0]?.name || "";
    for (const s of stages) if (d >= s.start) name = s.name;
    return name;
  }

  function inAnyRange(d, ranges) {
    if (!ranges) return false;
    for (let i = 0; i < ranges.length; i++) {
      if (d >= ranges[i][0] && d <= ranges[i][1]) return true;
    }
    return false;
  }

  function draw() {
    if (!open || !mapApi) return;
    buildRouteCache();
    const { w, h, dpr } = resizeCanvas();
    const { state, app, roadToWorld, roadHeading, roadLength, stages, endName, tunnels, bridges } = mapApi;
    const imperial = !!app.prefs?.imperial;
    const distScale = imperial ? 0.000621371 : 0.001;
    const unit = imperial ? "mi" : "km";
    elSub.textContent = `${currentStageName(state.d)}  ·  ${(state.d * distScale).toFixed(2)} / ${(roadLength * distScale).toFixed(1)} ${unit}`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Subtle background grid
    ctx.strokeStyle = "rgba(255,255,255,0.045)";
    ctx.lineWidth = 1;
    const grid = 48;
    ctx.beginPath();
    for (let x = grid; x < w; x += grid) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = grid; y < h; y += grid) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();

    const playerPos = roadToWorld(state.d, state.l);
    let toScreen;
    if (zoomMode === "follow") {
      const scale = 0.28; // px per meter (~1800m across)
      toScreen = (wx, wz) => [w * 0.5 + (wx - playerPos.x) * scale, h * 0.5 + (wz - playerPos.z) * scale];
    } else {
      const pad = 48;
      const sx = (w - pad * 2) / bounds.w;
      const sz = (h - pad * 2) / bounds.h;
      const scale = Math.min(sx, sz);
      const cx = (bounds.minX + bounds.maxX) * 0.5;
      const cz = (bounds.minZ + bounds.maxZ) * 0.5;
      toScreen = (wx, wz) => [w * 0.5 + (wx - cx) * scale, h * 0.5 + (wz - cz) * scale];
    }

    // Main route outline & core
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < routePoints.length; i++) {
      const [sx, sy] = toScreen(routePoints[i].x, routePoints[i].z);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = "rgba(8, 12, 16, 0.9)";
    ctx.lineWidth = zoomMode === "follow" ? 11 : 7;
    ctx.stroke();
    ctx.strokeStyle = "rgba(232, 236, 232, 0.65)";
    ctx.lineWidth = zoomMode === "follow" ? 5.5 : 3;
    ctx.stroke();

    // Tunnels & bridges overlays
    const drawRanges = (ranges, color) => {
      if (!ranges) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = zoomMode === "follow" ? 6 : 3.6;
      for (const [a, b] of ranges) {
        ctx.beginPath();
        for (let d = a; d <= b; d += 25) {
          const p = roadToWorld(d, 0);
          const [sx, sy] = toScreen(p.x, p.z);
          if (d === a) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        const pe = roadToWorld(b, 0);
        const [ex, ey] = toScreen(pe.x, pe.z);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
    };
    drawRanges(tunnels, "#7fb8d8");
    drawRanges(bridges, "#e8a85c");

    // Driven progress highlight in gold
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < routePoints.length; i++) {
      const pt = routePoints[i];
      if (pt.d > state.d) break;
      const [sx, sy] = toScreen(pt.x, pt.z);
      if (!started) { ctx.moveTo(sx, sy); started = true; }
      else ctx.lineTo(sx, sy);
    }
    const [ppx, ppy] = toScreen(playerPos.x, playerPos.z);
    if (started) ctx.lineTo(ppx, ppy);
    ctx.strokeStyle = "#ffd164";
    ctx.lineWidth = zoomMode === "follow" ? 4.5 : 2.8;
    ctx.stroke();

    // Stage markers & labels
    ctx.font = "500 11px Bahnschrift, Segoe UI, sans-serif";
    ctx.textBaseline = "middle";
    const markers = [...(stages || []).map((s) => ({ name: s.name, d: s.start })), { name: endName || "Finish", d: roadLength }];
    for (const m of markers) {
      const p = roadToWorld(m.d, 0);
      const [sx, sy] = toScreen(p.x, p.z);
      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;
      ctx.fillStyle = m.d === roadLength ? "#ffd164" : "#9ef0d0";
      ctx.beginPath();
      ctx.arc(sx, sy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(8,12,16,0.9)";
      ctx.lineWidth = 3;
      ctx.strokeText(m.name, sx + 8, sy);
      ctx.fillStyle = "#f4f4ed";
      ctx.fillText(m.name, sx + 8, sy);
    }

    // Traffic dots
    const traffic = state.traffic || [];
    ctx.fillStyle = "rgba(220, 232, 238, 0.85)";
    for (let i = 0; i < traffic.length; i++) {
      const tc = traffic[i];
      if (!tc.active) continue;
      const tp = roadToWorld(tc.d, tc.l);
      const [tx, ty] = toScreen(tp.x, tp.z);
      if (tx < -10 || tx > w + 10 || ty < -10 || ty > h + 10) continue;
      ctx.beginPath();
      ctx.arc(tx, ty, zoomMode === "follow" ? 3.8 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player heading arrow
    const hd = roadHeading(state.d) + (state.yaw || 0);
    const fx = Math.sin(hd), fz = -Math.cos(hd);
    const angle = Math.atan2(fz, fx);
    ctx.save();
    ctx.translate(ppx, ppy);
    ctx.rotate(angle);
    // Soft glow
    ctx.fillStyle = "rgba(255, 209, 100, 0.25)";
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffd164";
    ctx.strokeStyle = "#0b0f13";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    rafId = requestAnimationFrame(draw);
  }

  function setOpen(next) {
    if (!mapApi) return;
    open = !!next;
    overlay.classList.toggle("open", open);
    cancelAnimationFrame(rafId);
    if (open) {
      draw();
    }
  }

  function toggle() {
    setOpen(!open);
  }

  window.__stradaMapMax = { toggle, open: () => setOpen(true), close: () => setOpen(false), isOpen: () => open };

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay || e.target.closest('[data-act="close"]')) {
      setOpen(false);
      return;
    }
    const modeBtn = e.target.closest("[data-mode]");
    if (modeBtn) {
      zoomMode = modeBtn.dataset.mode;
      overlay.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("active", b === modeBtn));
      modeBtn.blur();
    }
  });

  // Allow closing with M or Esc even when map overlay is open
  window.addEventListener("keydown", (e) => {
    if (!open) return;
    if (e.target?.closest?.("input,textarea,select,[contenteditable]")) return;
    if (e.code === "KeyM" || e.code === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  }, true);

  window.addEventListener("resize", () => { if (open) resizeCanvas(); });

  // Clicking the bottom-left minimap also opens the maximized map
  document.addEventListener("click", (e) => {
    if (e.target.closest?.(".navigator") && mapApi && !mapApi.app.menu.page) {
      e.stopPropagation();
      toggle();
    }
  });

  const init = () => {
    if (window.__stradaMap) mapApi = window.__stradaMap;
  };
  if (window.__stradaMap) init();
  else window.addEventListener("strada-map-ready", init, { once: true });
})();
