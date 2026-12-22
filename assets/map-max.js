(() => {
  let mapApi = null;
  let open = false;
  let zoomMode = "full"; // "full" | "follow"
  let rafId = 0;
  let routePoints = null;
  let bounds = null;
  let lastToScreen = null;
  let hoverTarget = null; // { d, sx, sy }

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
          <span><i class="mm-dot" style="background:var(--strada-accent,#ffd164)"></i>You</span>
          <span><i class="mm-dot" style="background:#d9e2e6"></i>Traffic</span>
          <span><i class="mm-dot" style="background:#7fb8d8"></i>Tunnel</span>
          <span><i class="mm-dot" style="background:#e8a85c"></i>Bridge</span>
          <span><i class="mm-dot" style="background:#9ef0d0"></i>Stage</span>
          <span style="opacity:0.9">Click route to teleport</span>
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
    for (let d = 0; d <= roadLength; d += 35) {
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

  function getAccent() {
    return getComputedStyle(document.documentElement).getPropertyValue("--strada-accent").trim() || "#ffd164";
  }

  function draw() {
    if (!open || !mapApi) return;
    buildRouteCache();
    const { w, h, dpr } = resizeCanvas();
    const { state, app, roadToWorld, roadHeading, roadLength, stages, endName, tunnels, bridges } = mapApi;
    const accent = getAccent();
    const imperial = !!app.prefs?.imperial;
    const distScale = imperial ? 0.000621371 : 0.001;
    const unit = imperial ? "mi" : "km";
    elSub.textContent = `${currentStageName(state.d)}  ·  ${(state.d * distScale).toFixed(2)} / ${(roadLength * distScale).toFixed(1)} ${unit}`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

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
      const scale = 0.28;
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
    lastToScreen = toScreen;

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

    // Progress highlight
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
    ctx.strokeStyle = accent;
    ctx.lineWidth = zoomMode === "follow" ? 4.5 : 2.8;
    ctx.stroke();

    // Stage markers
    ctx.font = "500 11px Bahnschrift, Segoe UI, sans-serif";
    ctx.textBaseline = "middle";
    const markers = [...(stages || []).map((s) => ({ name: s.name, d: s.start })), { name: endName || "Finish", d: roadLength }];
    for (const m of markers) {
      const p = roadToWorld(m.d, 0);
      const [sx, sy] = toScreen(p.x, p.z);
      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;
      ctx.fillStyle = m.d === roadLength ? accent : "#9ef0d0";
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

    // Teleport hover reticle
    if (hoverTarget) {
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(hoverTarget.sx, hoverTarget.sy, 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      const lbl = `Click to teleport · ${currentStageName(hoverTarget.d)} (${(hoverTarget.d * distScale).toFixed(1)} ${unit})`;
      ctx.font = "500 11px Bahnschrift, Segoe UI, sans-serif";
      const tw = ctx.measureText(lbl).width + 14;
      const bx = Math.min(w - tw - 10, Math.max(10, hoverTarget.sx + 14));
      const by = Math.max(24, hoverTarget.sy - 14);
      ctx.fillStyle = "rgba(9, 13, 18, 0.9)";
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.fillRect(bx, by - 11, tw, 22);
      ctx.strokeRect(bx, by - 11, tw, 22);
      ctx.fillStyle = "#fffcf2";
      ctx.fillText(lbl, bx + 7, by);
      ctx.restore();
    }

    // Player heading arrow
    const hd = roadHeading(state.d) + (state.yaw || 0);
    const fx = Math.sin(hd), fz = -Math.cos(hd);
    const angle = Math.atan2(fz, fx);
    ctx.save();
    ctx.translate(ppx, ppy);
    ctx.rotate(angle);
    ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = accent;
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

  function findNearestRoutePoint(clientX, clientY) {
    if (!routePoints || !lastToScreen) return null;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let best = null;
    let bestDist = 28;
    for (let i = 0; i < routePoints.length; i++) {
      const pt = routePoints[i];
      const [sx, sy] = lastToScreen(pt.x, pt.z);
      const dist = Math.hypot(sx - mx, sy - my);
      if (dist < bestDist) {
        bestDist = dist;
        best = { d: pt.d, sx, sy };
      }
    }
    return best;
  }

  canvas.addEventListener("pointermove", (e) => {
    if (!open) return;
    hoverTarget = findNearestRoutePoint(e.clientX, e.clientY);
    canvas.style.cursor = hoverTarget ? "pointer" : "default";
  });
  canvas.addEventListener("pointerleave", () => {
    hoverTarget = null;
    canvas.style.cursor = "default";
  });
  canvas.addEventListener("click", (e) => {
    if (!open || !mapApi) return;
    const target = findNearestRoutePoint(e.clientX, e.clientY);
    if (!target) return;
    const { state, game, app } = mapApi;
    state.d = Math.max(0, Math.min(mapApi.roadLength - 8, target.d));
    state.l = 1.75;
    state.yaw = 0;
    state.sideVel = 0;
    state.rot = 0;
    state.lat = 0;
    state.vel = Math.min(state.vel || 0, 22);
    state.hitTimer = 0;
    state.updateTraffic?.(0);
    game.force = true;
    app.invalidate?.();
    setOpen(false);
  });

  function setOpen(next) {
    if (!mapApi) return;
    open = !!next;
    hoverTarget = null;
    overlay.classList.toggle("open", open);
    cancelAnimationFrame(rafId);
    if (open) draw();
  }

  function toggle() { setOpen(!open); }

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
