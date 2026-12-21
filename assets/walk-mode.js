(() => {
  const MAX_BONES = 52;
  const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const CT_ARRAY = {
    5120: Int8Array,
    5121: Uint8Array,
    5122: Int16Array,
    5123: Uint16Array,
    5125: Uint32Array,
    5126: Float32Array,
  };
  const CT_SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

  const VERT_SHADER = `
    attribute vec4 aJoints;
    attribute vec4 aWeights;
    uniform mat4 uBones[${MAX_BONES}];
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vPosW;
    void main() {
      mat4 skinMat =
        aWeights.x * uBones[int(aJoints.x + 0.5)] +
        aWeights.y * uBones[int(aJoints.y + 0.5)] +
        aWeights.z * uBones[int(aJoints.z + 0.5)] +
        aWeights.w * uBones[int(aJoints.w + 0.5)];
      vec4 localPos = skinMat * vec4(position, 1.0);
      vec3 localNrm = mat3(skinMat) * normal;
      vec4 worldPos = modelMatrix * localPos;
      vPosW = worldPos.xyz;
      vNormalW = normalize(mat3(modelMatrix) * localNrm);
      vUv = uv;
      gl_Position = projectionMatrix * viewMatrix * worldPos;
    }
  `;

  const FRAG_SHADER = `
    uniform sampler2D uMap;
    uniform float uHasMap;
    uniform vec3 uBaseColor;
    uniform vec3 uSunDir;
    uniform float uDusk;
    uniform vec3 uEyePos;
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vPosW;
    void main() {
      vec3 albedo = uHasMap > 0.5 ? texture2D(uMap, vUv).rgb : uBaseColor;
      albedo = pow(max(albedo, vec3(0.0001)), vec3(2.2)) * uBaseColor;
      vec3 n = normalize(vNormalW);
      vec3 l = normalize(uSunDir);
      vec3 v = normalize(uEyePos - vPosW);
      vec3 h = normalize(l + v);
      float ndl = max(dot(n, l), 0.0);
      float hemi = n.y * 0.5 + 0.5;
      vec3 sunCol = mix(vec3(1.18, 1.06, 0.9), vec3(1.3, 0.68, 0.36), uDusk);
      vec3 skyCol = mix(vec3(0.58, 0.72, 0.95), vec3(0.32, 0.3, 0.45), uDusk);
      vec3 groundCol = mix(vec3(0.24, 0.22, 0.2), vec3(0.11, 0.09, 0.09), uDusk);
      vec3 ambient = mix(groundCol, skyCol, hemi) * 0.82;
      float spec = pow(max(dot(n, h), 0.0), 28.0) * 0.22 * ndl;
      float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.16;
      vec3 col = albedo * (ambient + sunCol * ndl * 1.15) + sunCol * (spec + rim * 0.5);
      // Simple ACES-like tone map + sRGB
      col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
      col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  let bridge = null;
  let modelPromise = null;
  let human = null;

  const keys = new Set();
  let dragging = false;
  let lastDragX = 0;
  let lastDragY = 0;

  // Walk state
  const walk = {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    d: 0,
    l: 0,
    charYaw: 0,
    camYaw: 0,
    camPitch: 0.24,
    camDist: 4.4,
    speed: 0,
    animName: "Idle",
    animTimes: { Idle: 0, Walk: 0, Run: 0 },
    animWeights: { Idle: 1, Walk: 0, Run: 0 },
    update: updateWalk,
    positionCamera: positionWalkCamera,
    toggle: toggleWalk,
  };
  window.__stradaWalk = walk;

  // UI
  const ui = document.createElement("div");
  ui.id = "strada-walk-ui";
  ui.innerHTML = `
    <div class="sw-hint">WASD Walk · Shift Run · Drag / Q E Look · Scroll Zoom · G Enter Car</div>
    <button class="sw-btn" type="button" aria-label="Exit or enter car">
      <span class="sw-key">G</span>
      <span class="sw-label">Exit car</span>
    </button>
  `;
  document.body.appendChild(ui);
  const btn = ui.querySelector(".sw-btn");
  const label = ui.querySelector(".sw-label");

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    btn.blur();
    toggleWalk();
  });

  function readAccessor(gltf, bin, accIdx) {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const numComp = TYPE_COUNT[acc.type];
    const Ctor = CT_ARRAY[acc.componentType];
    const compSize = CT_SIZE[acc.componentType];
    const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || numComp * compSize;
    const count = acc.count;
    const out = new Ctor(count * numComp);
    const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    for (let i = 0; i < count; i++) {
      const base = byteOffset + i * stride;
      for (let c = 0; c < numComp; c++) {
        const off = base + c * compSize;
        let v = 0;
        if (acc.componentType === 5126) v = dv.getFloat32(off, true);
        else if (acc.componentType === 5123) v = dv.getUint16(off, true);
        else if (acc.componentType === 5125) v = dv.getUint32(off, true);
        else if (acc.componentType === 5121) v = dv.getUint8(off);
        else if (acc.componentType === 5120) v = dv.getInt8(off);
        else if (acc.componentType === 5122) v = dv.getInt16(off, true);
        out[i * numComp + c] = v;
      }
    }
    return { data: out, count, numComp };
  }

  function toFloatArray(accObj) {
    return accObj.data instanceof Float32Array ? accObj.data : Float32Array.from(accObj.data);
  }

  function findKeyframe(times, t) {
    const n = times.length;
    if (n <= 1 || t <= times[0]) return [0, 0, 0];
    if (t >= times[n - 1]) return [n - 1, n - 1, 0];
    let lo = 0,
      hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= t) lo = mid;
      else hi = mid;
    }
    const span = times[hi] - times[lo];
    return [lo, hi, span > 1e-6 ? (t - times[lo]) / span : 0];
  }

  function slerpArray(a, b, f, out) {
    let ax = a[0],
      ay = a[1],
      az = a[2],
      aw = a[3];
    let bx = b[0],
      by = b[1],
      bz = b[2],
      bw = b[3];
    let dot = ax * bx + ay * by + az * bz + aw * bw;
    if (dot < 0) {
      dot = -dot;
      bx = -bx;
      by = -by;
      bz = -bz;
      bw = -bw;
    }
    let s0, s1;
    if (1 - dot > 1e-5) {
      const omega = Math.acos(Math.min(1, dot));
      const sinO = Math.sin(omega);
      s0 = Math.sin((1 - f) * omega) / sinO;
      s1 = Math.sin(f * omega) / sinO;
    } else {
      s0 = 1 - f;
      s1 = f;
    }
    out[0] = ax * s0 + bx * s1;
    out[1] = ay * s0 + by * s1;
    out[2] = az * s0 + bz * s1;
    out[3] = aw * s0 + bw * s1;
  }

  async function loadHuman() {
    if (human) return human;
    if (modelPromise) return modelPromise;
    modelPromise = (async () => {
      const { T, game } = bridge;
      const res = await fetch("./models/human.glb");
      if (!res.ok) throw new Error("Failed to load models/human.glb: " + res.status);
      const buf = await res.arrayBuffer();
      const dv = new DataView(buf);
      const magic = dv.getUint32(0, true);
      if (magic !== 0x46546c67) throw new Error("Invalid GLB magic header");
      const jsonLen = dv.getUint32(12, true);
      const jsonBytes = new Uint8Array(buf, 20, jsonLen);
      const gltf = JSON.parse(new TextDecoder().decode(jsonBytes));
      const binStart = 20 + jsonLen + 8;
      const binLen = dv.getUint32(20 + jsonLen, true);
      const bin = new Uint8Array(buf, binStart, binLen);

      // Decode textures
      const textures = [];
      for (const texDef of gltf.textures || []) {
        const imgDef = gltf.images[texDef.source];
        const bv = gltf.bufferViews[imgDef.bufferView];
        const slice = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
        const blob = new Blob([slice], { type: imgDef.mimeType || "image/jpeg" });
        const bitmap = await createImageBitmap(blob, { imageOrientation: "none" });
        const tex = new T.Texture();
        tex.image = bitmap;
        tex.flipY = false;
        tex.needsUpdate = true;
        textures.push(tex);
      }

      // Build node hierarchy state
      const nodes = gltf.nodes.map((nd) => ({
        children: nd.children || [],
        baseT: nd.translation ? nd.translation.slice() : [0, 0, 0],
        baseR: nd.rotation ? nd.rotation.slice() : [0, 0, 0, 1],
        baseS: nd.scale ? nd.scale.slice() : [1, 1, 1],
        t: nd.translation ? nd.translation.slice() : [0, 0, 0],
        r: nd.rotation ? nd.rotation.slice() : [0, 0, 0, 1],
        s: nd.scale ? nd.scale.slice() : [1, 1, 1],
        localMat: new T.Matrix4(),
        worldMat: new T.Matrix4(),
      }));
      const rootNodes = (gltf.scenes?.[gltf.scene || 0]?.nodes) || [0];

      // Parse skins
      const skins = (gltf.skins || []).map((sk) => {
        const ibmRaw = readAccessor(gltf, bin, sk.inverseBindMatrices);
        const invBinds = [];
        for (let i = 0; i < sk.joints.length; i++) {
          const m = new T.Matrix4();
          m.fromArray(ibmRaw.data, i * 16);
          invBinds.push(m);
        }
        const boneMats = [];
        for (let i = 0; i < MAX_BONES; i++) boneMats.push(new T.Matrix4());
        return { joints: sk.joints, invBinds, boneMats };
      });

      // Parse animations
      const clips = {};
      for (const anim of gltf.animations || []) {
        let duration = 0;
        const channels = anim.channels.map((ch) => {
          const samp = anim.samplers[ch.sampler];
          const times = readAccessor(gltf, bin, samp.input).data;
          const values = readAccessor(gltf, bin, samp.output).data;
          if (times.length && times[times.length - 1] > duration) {
            duration = times[times.length - 1];
          }
          return {
            node: ch.target.node,
            path: ch.target.path,
            times,
            values,
          };
        });
        clips[anim.name] = { name: anim.name, duration: duration || 1, channels };
      }

      // Build meshes
      const group = new T.Group();
      group.visible = false;
      const skinMaterials = [];
      const tempQuat = new T.Quaternion();
      const tempPos = new T.Vector3();
      const tempScale = new T.Vector3();

      for (const nd of gltf.nodes) {
        if (nd.mesh === undefined) continue;
        const meshDef = gltf.meshes[nd.mesh];
        const skin = skins[nd.skin ?? 0];
        for (const prim of meshDef.primitives) {
          const geo = new T.BufferGeometry();
          const pos = readAccessor(gltf, bin, prim.attributes.POSITION);
          const nrm = readAccessor(gltf, bin, prim.attributes.NORMAL);
          const uv = readAccessor(gltf, bin, prim.attributes.TEXCOORD_0);
          const joints = readAccessor(gltf, bin, prim.attributes.JOINTS_0);
          const weights = readAccessor(gltf, bin, prim.attributes.WEIGHTS_0);

          geo.setAttribute("position", new T.BufferAttribute(toFloatArray(pos), 3));
          geo.setAttribute("normal", new T.BufferAttribute(toFloatArray(nrm), 3));
          geo.setAttribute("uv", new T.BufferAttribute(toFloatArray(uv), 2));
          geo.setAttribute("aJoints", new T.BufferAttribute(toFloatArray(joints), 4));
          geo.setAttribute("aWeights", new T.BufferAttribute(toFloatArray(weights), 4));
          if (prim.indices !== undefined) {
            const idx = readAccessor(gltf, bin, prim.indices);
            geo.setIndex(new T.BufferAttribute(idx.data, 1));
          }

          const matDef = gltf.materials?.[prim.material] || {};
          const pbr = matDef.pbrMetallicRoughness || {};
          const baseTex =
            pbr.baseColorTexture !== undefined ? textures[pbr.baseColorTexture.index] : null;
          const bcf = pbr.baseColorFactor || [1, 1, 1, 1];

          const mat = new T.ShaderMaterial({
            vertexShader: VERT_SHADER,
            fragmentShader: FRAG_SHADER,
            uniforms: {
              uBones: { value: skin.boneMats },
              uMap: { value: baseTex },
              uHasMap: { value: baseTex ? 1.0 : 0.0 },
              uBaseColor: { value: new T.Vector3(bcf[0], bcf[1], bcf[2]) },
              uSunDir: { value: new T.Vector3(0.4, 0.8, 0.3) },
              uDusk: { value: 0 },
              uEyePos: { value: new T.Vector3() },
            },
          });
          const mesh = new T.Mesh(geo, mat);
          mesh.frustumCulled = false;
          mesh.layers.set(0);
          group.add(mesh);
          skinMaterials.push(mat);
        }
      }

      game.scene.add(group);

      const qA = [0, 0, 0, 1];
      const qB = [0, 0, 0, 1];
      const qOut = [0, 0, 0, 1];
      const tmpMat = new T.Matrix4();

      function updatePose(weights, times) {
        // Reset nodes to base TRS
        for (let i = 0; i < nodes.length; i++) {
          const nd = nodes[i];
          nd.t[0] = nd.baseT[0];
          nd.t[1] = nd.baseT[1];
          nd.t[2] = nd.baseT[2];
          nd.r[0] = nd.baseR[0];
          nd.r[1] = nd.baseR[1];
          nd.r[2] = nd.baseR[2];
          nd.r[3] = nd.baseR[3];
          nd.s[0] = nd.baseS[0];
          nd.s[1] = nd.baseS[1];
          nd.s[2] = nd.baseS[2];
        }

        // Accumulate blended animation channels
        const activeClips = ["Idle", "Walk", "Run"].filter(
          (name) => clips[name] && weights[name] > 0.001
        );
        if (activeClips.length) {
          const accumT = new Map();
          const accumR = new Map();
          const accumS = new Map();
          const accumW = new Map();

          for (const name of activeClips) {
            const clip = clips[name];
            const w = weights[name];
            const t = ((times[name] % clip.duration) + clip.duration) % clip.duration;
            for (const ch of clip.channels) {
              const [i0, i1, f] = findKeyframe(ch.times, t);
              if (ch.path === "translation") {
                const vx = ch.values[i0 * 3] + (ch.values[i1 * 3] - ch.values[i0 * 3]) * f;
                const vy = ch.values[i0 * 3 + 1] + (ch.values[i1 * 3 + 1] - ch.values[i0 * 3 + 1]) * f;
                const vz = ch.values[i0 * 3 + 2] + (ch.values[i1 * 3 + 2] - ch.values[i0 * 3 + 2]) * f;
                let a = accumT.get(ch.node);
                if (!a) { a = [0, 0, 0, 0]; accumT.set(ch.node, a); }
                a[0] += vx * w; a[1] += vy * w; a[2] += vz * w; a[3] += w;
              } else if (ch.path === "scale") {
                const vx = ch.values[i0 * 3] + (ch.values[i1 * 3] - ch.values[i0 * 3]) * f;
                const vy = ch.values[i0 * 3 + 1] + (ch.values[i1 * 3 + 1] - ch.values[i0 * 3 + 1]) * f;
                const vz = ch.values[i0 * 3 + 2] + (ch.values[i1 * 3 + 2] - ch.values[i0 * 3 + 2]) * f;
                let a = accumS.get(ch.node);
                if (!a) { a = [0, 0, 0, 0]; accumS.set(ch.node, a); }
                a[0] += vx * w; a[1] += vy * w; a[2] += vz * w; a[3] += w;
              } else if (ch.path === "rotation") {
                qA[0] = ch.values[i0 * 4]; qA[1] = ch.values[i0 * 4 + 1];
                qA[2] = ch.values[i0 * 4 + 2]; qA[3] = ch.values[i0 * 4 + 3];
                qB[0] = ch.values[i1 * 4]; qB[1] = ch.values[i1 * 4 + 1];
                qB[2] = ch.values[i1 * 4 + 2]; qB[3] = ch.values[i1 * 4 + 3];
                slerpArray(qA, qB, f, qOut);
                let a = accumR.get(ch.node);
                if (!a) {
                  a = [qOut[0] * w, qOut[1] * w, qOut[2] * w, qOut[3] * w];
                  accumR.set(ch.node, a);
                  accumW.set(ch.node, w);
                } else {
                  const dot = a[0] * qOut[0] + a[1] * qOut[1] + a[2] * qOut[2] + a[3] * qOut[3];
                  const sign = dot < 0 ? -1 : 1;
                  a[0] += qOut[0] * w * sign;
                  a[1] += qOut[1] * w * sign;
                  a[2] += qOut[2] * w * sign;
                  a[3] += qOut[3] * w * sign;
                  accumW.set(ch.node, accumW.get(ch.node) + w);
                }
              }
            }
          }

          for (const [ni, a] of accumT) {
            const inv = 1 / a[3];
            nodes[ni].t[0] = a[0] * inv;
            nodes[ni].t[1] = a[1] * inv;
            nodes[ni].t[2] = a[2] * inv;
          }
          for (const [ni, a] of accumS) {
            const inv = 1 / a[3];
            nodes[ni].s[0] = a[0] * inv;
            nodes[ni].s[1] = a[1] * inv;
            nodes[ni].s[2] = a[2] * inv;
          }
          for (const [ni, a] of accumR) {
            const len = Math.hypot(a[0], a[1], a[2], a[3]) || 1;
            nodes[ni].r[0] = a[0] / len;
            nodes[ni].r[1] = a[1] / len;
            nodes[ni].r[2] = a[2] / len;
            nodes[ni].r[3] = a[3] / len;
          }
        }

        // Compute world matrices
        function updateNode(ni, parentMat) {
          const nd = nodes[ni];
          tempPos.set(nd.t[0], nd.t[1], nd.t[2]);
          tempQuat.set(nd.r[0], nd.r[1], nd.r[2], nd.r[3]);
          tempScale.set(nd.s[0], nd.s[1], nd.s[2]);
          nd.localMat.compose(tempPos, tempQuat, tempScale);
          if (parentMat) nd.worldMat.multiplyMatrices(parentMat, nd.localMat);
          else nd.worldMat.copy(nd.localMat);
          for (const ci of nd.children) updateNode(ci, nd.worldMat);
        }
        for (const ri of rootNodes) updateNode(ri, null);

        // Update skin bone matrices
        for (const sk of skins) {
          for (let j = 0; j < sk.joints.length; j++) {
            tmpMat.multiplyMatrices(nodes[sk.joints[j]].worldMat, sk.invBinds[j]);
            sk.boneMats[j].copy(tmpMat);
          }
        }
      }

      human = { group, skinMaterials, updatePose, clips };
      updatePose({ Idle: 1, Walk: 0, Run: 0 }, { Idle: 0, Walk: 0, Run: 0 });
      return human;
    })();
    return modelPromise;
  }

  function projectToRoad(x, z, hintD) {
    const { roadToWorld, roadHeading, roadLength } = bridge;
    let d = Math.max(0, Math.min(roadLength, hintD));
    for (let iter = 0; iter < 6; iter++) {
      const p = roadToWorld(d, 0);
      const h = roadHeading(d);
      const fx = Math.sin(h),
        fz = -Math.cos(h);
      const dx = x - p.x,
        dz = z - p.z;
      const step = dx * fx + dz * fz;
      d = Math.max(0, Math.min(roadLength, d + step));
      if (Math.abs(step) < 0.01) break;
    }
    const p = roadToWorld(d, 0);
    const h = roadHeading(d);
    const rx = Math.cos(h),
      rz = Math.sin(h);
    const l = (x - p.x) * rx + (z - p.z) * rz;
    return { d, l };
  }

  function sampleTerrainY(d, l) {
    const { groundY } = bridge;
    return Math.max(0.05, groundY(d, l));
  }

  async function toggleWalk() {
    if (!bridge || bridge.app.menu.page) return;
    if (walk.active) {
      walk.active = false;
      if (human) human.group.visible = false;
      ui.classList.remove("walking");
      label.textContent = "Exit car";
      bridge.app.invalidate();
      return;
    }

    // Enter walk mode
    const { state, roadToWorld, roadHeading } = bridge;
    if (state.autopilot) state.toggleCruise();
    state.vel = 0;
    state.sideVel = 0;
    state.rot = 0;
    state.throttle = 0;
    state.brake = 1;

    label.textContent = "Loading...";
    try {
      await loadHuman();
    } catch (err) {
      console.error("[STRADA Walk]", err);
      label.textContent = "Exit car";
      return;
    }

    const spawnD = state.d;
    const spawnL = state.l - 1.75;
    const pos = roadToWorld(spawnD, spawnL);
    const h = roadHeading(spawnD) + (state.yaw || 0);
    walk.d = spawnD;
    walk.l = spawnL;
    walk.x = pos.x;
    walk.z = pos.z;
    walk.y = sampleTerrainY(spawnD, spawnL);
    walk.charYaw = h;
    walk.camYaw = h;
    walk.camPitch = 0.24;
    walk.speed = 0;
    walk.animWeights = { Idle: 1, Walk: 0, Run: 0 };
    walk.active = true;
    human.group.visible = true;
    ui.classList.add("walking");
    label.textContent = "Enter car";
    bridge.app.invalidate();
  }

  function updateWalk(dt) {
    if (!walk.active || !human || !bridge) return;
    const { game, T } = bridge;
    dt = Math.min(dt, 0.05);

    // Camera keyboard orbit (Q/E)
    const orbitSpeed = 2.0;
    if (keys.has("KeyQ")) walk.camYaw += orbitSpeed * dt;
    if (keys.has("KeyE")) walk.camYaw -= orbitSpeed * dt;

    // Movement input relative to camera yaw
    let fwd = 0,
      strafe = 0;
    if (keys.has("KeyW") || keys.has("ArrowUp")) fwd += 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) fwd -= 1;
    if (keys.has("KeyD") || keys.has("ArrowRight")) strafe += 1;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) strafe -= 1;

    const moving = fwd !== 0 || strafe !== 0;
    const running = moving && (keys.has("ShiftLeft") || keys.has("ShiftRight"));
    const targetSpeed = running ? 6.2 : moving ? 2.25 : 0;
    walk.speed += (targetSpeed - walk.speed) * Math.min(1, dt * 9);

    if (moving) {
      const len = Math.hypot(fwd, strafe) || 1;
      fwd /= len;
      strafe /= len;
      const fx = Math.sin(walk.camYaw),
        fz = -Math.cos(walk.camYaw);
      const rx = Math.cos(walk.camYaw),
        rz = Math.sin(walk.camYaw);
      const mx = fx * fwd + rx * strafe;
      const mz = fz * fwd + rz * strafe;
      walk.x += mx * walk.speed * dt;
      walk.z += mz * walk.speed * dt;

      // Soldier.glb faces -Z by default in upright local space
      const desiredYaw = Math.atan2(-mx, -mz);
      let diff = desiredYaw - walk.charYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      walk.charYaw += diff * Math.min(1, dt * 11);
    }

    // Track road projection & off-road terrain elevation
    const proj = projectToRoad(walk.x, walk.z, walk.d);
    walk.d = proj.d;
    walk.l = proj.l;
    const targetY = sampleTerrainY(walk.d, walk.l);
    walk.y += (targetY - walk.y) * Math.min(1, dt * 18);

    // Smooth animation blending
    const tIdle = running ? 0 : moving ? 0 : 1;
    const tWalk = !running && moving ? 1 : 0;
    const tRun = running ? 1 : 0;
    const blend = Math.min(1, dt * 9);
    walk.animWeights.Idle += (tIdle - walk.animWeights.Idle) * blend;
    walk.animWeights.Walk += (tWalk - walk.animWeights.Walk) * blend;
    walk.animWeights.Run += (tRun - walk.animWeights.Run) * blend;
    walk.animTimes.Idle += dt;
    walk.animTimes.Walk += dt * 1.1;
    walk.animTimes.Run += dt * 1.05;

    human.updatePose(walk.animWeights, walk.animTimes);
    human.group.position.set(walk.x, walk.y, walk.z);
    human.group.rotation.set(0, walk.charYaw, 0);
    human.group.updateMatrixWorld(true);

    // Sync lighting uniforms from game sky rig
    const sunDir = game.u.sun?.value;
    const dusk = game.u.dusk?.value ?? 0;
    const eyePos = game.u.eyePos?.value;
    for (const mat of human.skinMaterials) {
      if (sunDir) mat.uniforms.uSunDir.value.copy(sunDir);
      mat.uniforms.uDusk.value = dusk;
      if (eyePos) mat.uniforms.uEyePos.value.copy(eyePos);
    }
  }

  function positionWalkCamera(camera, eyePosUniform) {
    const targetY = walk.y + 1.48;
    const horiz = Math.cos(walk.camPitch) * walk.camDist;
    const vert = Math.sin(walk.camPitch) * walk.camDist;
    let cx = walk.x - Math.sin(walk.camYaw) * horiz;
    let cz = walk.z + Math.cos(walk.camYaw) * horiz;
    let cy = targetY + vert;
    const cp = projectToRoad(cx, cz, walk.d);
    const minGround = sampleTerrainY(cp.d, cp.l) + 0.35;
    if (cy < minGround) cy = minGround;

    camera.near = 0.15;
    camera.fov = 56;
    camera.position.set(cx, cy, cz);
    camera.lookAt(walk.x, targetY, walk.z);
    if (eyePosUniform) eyePosUniform.copy(camera.position);
  }

  // Input listeners
  window.addEventListener("keydown", (e) => {
    if (e.target?.closest?.("input,textarea,select,[contenteditable]")) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    keys.add(e.code);
    if (e.code === "KeyG" && !e.repeat && bridge && !bridge.app.menu.page) {
      e.preventDefault();
      toggleWalk();
    }
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => keys.clear());

  window.addEventListener("pointerdown", (e) => {
    if (!walk.active || bridge?.app.menu.page) return;
    if (e.target?.closest?.("#strada-music,#strada-walk-ui,#overlay")) return;
    dragging = true;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
  });
  window.addEventListener("pointermove", (e) => {
    if (!dragging || !walk.active) return;
    const dx = e.clientX - lastDragX;
    const dy = e.clientY - lastDragY;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    walk.camYaw -= dx * 0.0055;
    walk.camPitch = Math.max(-0.2, Math.min(1.15, walk.camPitch + dy * 0.0045));
  });
  window.addEventListener("pointerup", () => (dragging = false));
  window.addEventListener("pointercancel", () => (dragging = false));
  window.addEventListener(
    "wheel",
    (e) => {
      if (!walk.active || bridge?.app.menu.page) return;
      if (e.target?.closest?.("#strada-music")) return;
      walk.camDist = Math.max(2.2, Math.min(10, walk.camDist + e.deltaY * 0.004));
    },
    { passive: true }
  );

  // Initialize when bridge is ready
  const initBridge = () => {
    if (window.__stradaBridge) {
      bridge = window.__stradaBridge;
      ui.classList.add("ready");
      // Preload human GLB quietly in the background
      setTimeout(() => loadHuman().catch(() => {}), 2500);
    }
  };
  if (window.__stradaBridge) initBridge();
  else window.addEventListener("strada-ready", initBridge, { once: true });
})();
