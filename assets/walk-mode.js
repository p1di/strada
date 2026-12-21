(() => {
  const MAX_BONES = 52;
  const HUMAN_SCALE = 1.72 / 23.4; // HVGirl.glb skinned height is ~23.4 units -> 1.72m
  const WALKER_RADIUS = 0.34;
  const GRAVITY = -22;
  const JUMP_IMPULSE = 7.8;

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
      vec3 albedo = uHasMap > 0.5
        ? pow(max(texture2D(uMap, vUv).rgb, vec3(0.0001)), vec3(2.2)) * uBaseColor
        : uBaseColor;
      vec3 n = normalize(vNormalW);
      vec3 l = normalize(uSunDir);
      vec3 v = normalize(uEyePos - vPosW);
      vec3 h = normalize(l + v);
      float ndl = max(dot(n, l), 0.0);
      float hemi = n.y * 0.5 + 0.5;
      vec3 sunCol = mix(vec3(1.18, 1.06, 0.92), vec3(1.3, 0.72, 0.4), uDusk);
      vec3 skyCol = mix(vec3(0.62, 0.75, 0.96), vec3(0.35, 0.32, 0.48), uDusk);
      vec3 groundCol = mix(vec3(0.28, 0.25, 0.22), vec3(0.13, 0.11, 0.1), uDusk);
      vec3 ambient = mix(groundCol, skyCol, hemi) * 0.9;
      float spec = pow(max(dot(n, h), 0.0), 22.0) * 0.16 * ndl;
      float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.12;
      vec3 col = albedo * (ambient + sunCol * ndl * 1.15) + sunCol * (spec + rim * 0.4);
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
  let peekTimer = 0;
  let enterCandidate = null; // null | { kind: "player" | "traffic", car?, dist }

  const walk = {
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vy: 0,
    grounded: true,
    d: 0,
    l: 0,
    charYaw: 0,
    camYaw: 0,
    camPitch: 0.24,
    camDist: 4.3,
    speed: 0,
    sprintToggle: false,
    animTimes: { Idle: 0, Walk: 0, Back: 0 },
    animWeights: { Idle: 1, Walk: 0, Back: 0 },
    update: updateWalk,
    positionCamera: positionWalkCamera,
    toggle: toggleWalk,
  };
  window.__stradaWalk = walk;

  // UI
  const ui = document.createElement("div");
  ui.id = "strada-walk-ui";
  ui.innerHTML = `
    <div class="sw-hint">WASD Move · E Sprint · Space Jump · Drag Peek · G Enter/Exit</div>
    <div class="sw-actions">
      <button class="sw-btn sw-btn-walk-only" data-act="sprint" type="button" aria-label="Toggle sprint">
        <span class="sw-key">E</span>
        <span class="sw-sprint-label">Sprint: OFF</span>
      </button>
      <button class="sw-btn sw-btn-walk-only" data-act="jump" type="button" aria-label="Jump">
        <span class="sw-key">Space</span>
        <span>Jump</span>
      </button>
      <button class="sw-btn sw-btn-main" data-act="toggle" type="button" aria-label="Exit or enter car">
        <span class="sw-key">G</span>
        <span class="sw-label">Exit car</span>
      </button>
    </div>
  `;
  document.body.appendChild(ui);
  const btnMain = ui.querySelector(".sw-btn-main");
  const labelMain = ui.querySelector(".sw-label");
  const btnSprint = ui.querySelector('[data-act="sprint"]');
  const labelSprint = ui.querySelector(".sw-sprint-label");
  const btnJump = ui.querySelector('[data-act="jump"]');

  const syncSprintUI = () => {
    btnSprint.classList.toggle("active", walk.sprintToggle);
    labelSprint.textContent = walk.sprintToggle ? "Sprint: ON" : "Sprint: OFF";
  };

  function doJump() {
    if (!walk.active || !walk.grounded) return;
    walk.vy = JUMP_IMPULSE;
    walk.grounded = false;
  }

  btnMain.addEventListener("click", (e) => {
    e.stopPropagation();
    btnMain.blur();
    toggleWalk();
  });
  btnSprint.addEventListener("click", (e) => {
    e.stopPropagation();
    btnSprint.blur();
    walk.sprintToggle = !walk.sprintToggle;
    syncSprintUI();
  });
  btnJump.addEventListener("click", (e) => {
    e.stopPropagation();
    btnJump.blur();
    doJump();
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

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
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
      if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("Invalid GLB magic header");
      const jsonLen = dv.getUint32(12, true);
      const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
      const binStart = 20 + jsonLen + 8;
      const binLen = dv.getUint32(20 + jsonLen, true);
      const bin = new Uint8Array(buf, binStart, binLen);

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
      const rootNodes = gltf.scenes?.[gltf.scene || 0]?.nodes || [0];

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

      // Resolve clips cleanly for HVGirl.glb (Idle, Walking, WalkingBack) or fallback
      const rawClips = {};
      for (const anim of gltf.animations || []) {
        let duration = 0;
        const channels = anim.channels.map((ch) => {
          const samp = anim.samplers[ch.sampler];
          const times = readAccessor(gltf, bin, samp.input).data;
          const values = readAccessor(gltf, bin, samp.output).data;
          if (times.length && times[times.length - 1] > duration) duration = times[times.length - 1];
          return { node: ch.target.node, path: ch.target.path, times, values };
        });
        rawClips[anim.name] = { name: anim.name, duration: duration || 1, channels };
      }
      const clipNames = Object.keys(rawClips);
      const findClip = (re) => rawClips[clipNames.find((n) => re.test(n))] || null;
      const clips = {
        Idle: findClip(/^idle/i) || rawClips[clipNames[0]],
        Walk: findClip(/^walking$|^walk$/i) || findClip(/walk/i) || rawClips[clipNames[0]],
        Back: findClip(/back/i) || findClip(/^walking$|^walk$/i) || rawClips[clipNames[0]],
      };

      const group = new T.Group();
      group.visible = false;
      group.scale.setScalar(HUMAN_SCALE);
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
          const uv = prim.attributes.TEXCOORD_0 !== undefined
            ? readAccessor(gltf, bin, prim.attributes.TEXCOORD_0)
            : null;
          const joints = readAccessor(gltf, bin, prim.attributes.JOINTS_0);
          const weights = readAccessor(gltf, bin, prim.attributes.WEIGHTS_0);

          geo.setAttribute("position", new T.BufferAttribute(toFloatArray(pos), 3));
          geo.setAttribute("normal", new T.BufferAttribute(toFloatArray(nrm), 3));
          geo.setAttribute(
            "uv",
            new T.BufferAttribute(uv ? toFloatArray(uv) : new Float32Array(pos.count * 2), 2)
          );
          geo.setAttribute("aJoints", new T.BufferAttribute(toFloatArray(joints), 4));
          geo.setAttribute("aWeights", new T.BufferAttribute(toFloatArray(weights), 4));
          if (prim.indices !== undefined) {
            geo.setIndex(new T.BufferAttribute(readAccessor(gltf, bin, prim.indices).data, 1));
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
        for (let i = 0; i < nodes.length; i++) {
          const nd = nodes[i];
          nd.t[0] = nd.baseT[0]; nd.t[1] = nd.baseT[1]; nd.t[2] = nd.baseT[2];
          nd.r[0] = nd.baseR[0]; nd.r[1] = nd.baseR[1]; nd.r[2] = nd.baseR[2]; nd.r[3] = nd.baseR[3];
          nd.s[0] = nd.baseS[0]; nd.s[1] = nd.baseS[1]; nd.s[2] = nd.baseS[2];
        }

        const activeClips = ["Idle", "Walk", "Back"].filter(
          (name) => clips[name] && weights[name] > 0.001
        );
        if (activeClips.length) {
          const accumT = new Map();
          const accumR = new Map();
          const accumS = new Map();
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
                } else {
                  const dot = a[0] * qOut[0] + a[1] * qOut[1] + a[2] * qOut[2] + a[3] * qOut[3];
                  const sign = dot < 0 ? -1 : 1;
                  a[0] += qOut[0] * w * sign;
                  a[1] += qOut[1] * w * sign;
                  a[2] += qOut[2] * w * sign;
                  a[3] += qOut[3] * w * sign;
                }
              }
            }
          }
          for (const [ni, a] of accumT) {
            const inv = 1 / a[3];
            nodes[ni].t[0] = a[0] * inv; nodes[ni].t[1] = a[1] * inv; nodes[ni].t[2] = a[2] * inv;
          }
          for (const [ni, a] of accumS) {
            const inv = 1 / a[3];
            nodes[ni].s[0] = a[0] * inv; nodes[ni].s[1] = a[1] * inv; nodes[ni].s[2] = a[2] * inv;
          }
          for (const [ni, a] of accumR) {
            const len = Math.hypot(a[0], a[1], a[2], a[3]) || 1;
            nodes[ni].r[0] = a[0] / len; nodes[ni].r[1] = a[1] / len;
            nodes[ni].r[2] = a[2] / len; nodes[ni].r[3] = a[3] / len;
          }
        }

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

        for (const sk of skins) {
          for (let j = 0; j < sk.joints.length; j++) {
            tmpMat.multiplyMatrices(nodes[sk.joints[j]].worldMat, sk.invBinds[j]);
            sk.boneMats[j].copy(tmpMat);
          }
        }
      }

      human = { group, skinMaterials, updatePose };
      updatePose({ Idle: 1, Walk: 0, Back: 0 }, { Idle: 0, Walk: 0, Back: 0 });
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
      const step = (x - p.x) * fx + (z - p.z) * fz;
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

  function getCarBox(carObj, isPlayer) {
    const { carSpecs, carGeom, roadToWorld, roadHeading, roadY } = bridge;
    const id = (isPlayer ? carObj.carId : carObj.id) % carSpecs.length;
    const spec = carSpecs[id] || carSpecs[0];
    const geom = carGeom[id] || carGeom[0];
    const pos = roadToWorld(carObj.d, carObj.l);
    const gy = Math.max(0.05, roadY(carObj.d, carObj.l));
    const heading = roadHeading(carObj.d) + (carObj.yaw || 0) + (!isPlayer && carObj.sign < 0 ? Math.PI : 0);
    // Forward direction along car heading in world XZ
    const fx = Math.sin(heading),
      fz = -Math.cos(heading);
    const rx = Math.cos(heading),
      rz = Math.sin(heading);
    return {
      cx: pos.x,
      cz: pos.z,
      gy,
      fx,
      fz,
      rx,
      rz,
      halfW: spec.edge,
      nose: geom.nose,
      tail: geom.tail,
      name: spec.name,
    };
  }

  function resolveCarOBB(px, pz, py, box) {
    const dx = px - box.cx;
    const dz = pz - box.cz;
    // Project into car local axes: u = right, v = forward
    const u = dx * box.rx + dz * box.rz;
    const v = dx * box.fx + dz * box.fz;
    const minU = -box.halfW - WALKER_RADIUS;
    const maxU = box.halfW + WALKER_RADIUS;
    const minV = -box.tail - WALKER_RADIUS;
    const maxV = box.nose + WALKER_RADIUS;
    if (u <= minU || u >= maxU || v <= minV || v >= maxV) {
      return { x: px, z: pz, roof: -1e9, dist: Math.hypot(Math.max(minU - u, 0, u - maxU), Math.max(minV - v, 0, v - maxV)) };
    }
    // Check if walker is high enough to stand on the car roof
    if (py >= box.gy + 1.12) {
      return { x: px, z: pz, roof: box.gy + 1.28, dist: 0 };
    }
    // Push out along minimum penetration axis
    const pushLeft = u - minU;
    const pushRight = maxU - u;
    const pushBack = v - minV;
    const pushFront = maxV - v;
    const m = Math.min(pushLeft, pushRight, pushBack, pushFront);
    let nu = u,
      nv = v;
    if (m === pushLeft) nu = minU;
    else if (m === pushRight) nu = maxU;
    else if (m === pushBack) nv = minV;
    else nv = maxV;
    return {
      x: box.cx + box.rx * nu + box.fx * nv,
      z: box.cz + box.rz * nu + box.fz * nv,
      roof: -1e9,
      dist: 0,
    };
  }

  function resolveSurroundings(prevD, prevL, x, z, y) {
    const { roadToWorld, roadHeading, railEdge, tunnels, bridges, inRange, groundY, roadY, state, game } = bridge;
    let proj = projectToRoad(x, z, prevD);
    let d = proj.d;
    let l = proj.l;
    let changed = false;

    // 1. Tunnels & bridges exact lateral clamp
    const inTunnel = inRange(d, tunnels, 2);
    const inBridge = inRange(d, bridges, 2);
    if (inTunnel || inBridge) {
      const limR = railEdge(d, 1, state.rails) - WALKER_RADIUS;
      const limL = -(railEdge(d, -1, state.rails) - WALKER_RADIUS);
      if (l > limR) { l = limR; changed = true; }
      else if (l < limL) { l = limL; changed = true; }
    } else {
      // 2. Roadside guardrails: solid 1:1 barrier unless jumping over
      const rY = roadY(d, l);
      if (y < rY + 0.72) {
        const side = l >= 0 ? 1 : -1;
        const rEdge = railEdge(d, side, state.rails);
        const prevSide = prevL >= 0 ? 1 : -1;
        const prevAbs = Math.abs(prevL);
        const curAbs = Math.abs(l);
        if (side === prevSide) {
          if (prevAbs <= rEdge - 0.28 && curAbs > rEdge - 0.28) {
            l = side * (rEdge - 0.28);
            changed = true;
          } else if (prevAbs >= rEdge + 0.28 && curAbs < rEdge + 0.28) {
            l = side * (rEdge + 0.28);
            changed = true;
          }
        }
      }
    }

    // 3. Village buildings (1:1 plots)
    const plots = game.villages?.plots;
    if (plots && plots.length) {
      for (let i = 0; i < plots.length; i++) {
        const pl = plots[i];
        if (Math.abs(pl.d - d) > 25) continue;
        const hw = pl.width * 0.5 + WALKER_RADIUS;
        const hd = pl.depth * 0.5 + WALKER_RADIUS;
        const dd = d - pl.d;
        const dl = l - pl.l;
        if (Math.abs(dd) < hw && Math.abs(dl) < hd) {
          const px = hw - Math.abs(dd);
          const pz = hd - Math.abs(dl);
          if (px < pz) d = pl.d + (dd >= 0 ? hw : -hw);
          else l = pl.l + (dl >= 0 ? hd : -hd);
          changed = true;
        }
      }
    }

    if (changed) {
      const wp = roadToWorld(d, l);
      x = wp.x;
      z = wp.z;
    }

    // 4. Steep walls/cliffs & deep water
    const targetGround = groundY(d, l);
    if (targetGround - y > 0.68 || targetGround < -0.15) {
      const wp = roadToWorld(prevD, prevL);
      return { x: wp.x, z: wp.z, d: prevD, l: prevL, ground: Math.max(0.05, groundY(prevD, prevL)) };
    }

    return { x, z, d, l, ground: Math.max(0.05, targetGround) };
  }

  async function toggleWalk() {
    if (!bridge || bridge.app.menu.page) return;
    const { app, state, roadToWorld, roadHeading, groundY } = bridge;

    if (walk.active) {
      // Entering a car (traffic car if closest candidate, else player's parked car)
      if (enterCandidate && enterCandidate.kind === "traffic" && enterCandidate.car) {
        const tc = enterCandidate.car;
        const targetCarId = tc.id >= 0 && tc.id <= 2 ? tc.id : state.carId;
        state.d = tc.d;
        state.l = tc.l;
        state.vel = Math.max(0, tc.speed * (tc.sign > 0 ? 1 : 0));
        state.sideVel = 0;
        state.rot = 0;
        state.yaw = 0;
        state.throttle = 0;
        state.brake = 0;
        tc.active = false;
        walk.active = false;
        if (human) human.group.visible = false;
        ui.classList.remove("walking");
        labelMain.textContent = "Exit car";
        enterCandidate = null;
        if (targetCarId !== state.carId) {
          try { await app.select(targetCarId); } catch {}
        }
        app.invalidate();
        return;
      }

      walk.active = false;
      if (human) human.group.visible = false;
      ui.classList.remove("walking");
      labelMain.textContent = "Exit car";
      enterCandidate = null;
      app.invalidate();
      return;
    }

    // Exit player's car into walk mode
    if (state.autopilot) state.toggleCruise();
    state.vel = 0;
    state.sideVel = 0;
    state.rot = 0;
    state.throttle = 0;
    state.brake = 1;

    labelMain.textContent = "Loading...";
    try {
      await loadHuman();
    } catch (err) {
      console.error("[STRADA Walk]", err);
      labelMain.textContent = "Exit car";
      return;
    }

    const spawnD = state.d;
    const spawnL = state.l - 1.75;
    const pos = roadToWorld(spawnD, spawnL);
    const carHeading = roadHeading(spawnD) + (state.yaw || 0);
    // Character +Z faces forward along car heading: (sin(h), -cos(h)) -> atan2(sin(h), -cos(h))
    const initYaw = Math.atan2(Math.sin(carHeading), -Math.cos(carHeading));
    walk.d = spawnD;
    walk.l = spawnL;
    walk.x = pos.x;
    walk.z = pos.z;
    walk.y = Math.max(0.05, groundY(spawnD, spawnL));
    walk.vy = 0;
    walk.grounded = true;
    walk.charYaw = initYaw;
    walk.camYaw = initYaw;
    walk.camPitch = 0.24;
    walk.speed = 0;
    walk.sprintToggle = false;
    walk.animWeights = { Idle: 1, Walk: 0, Back: 0 };
    syncSprintUI();
    walk.active = true;
    human.group.visible = true;
    ui.classList.add("walking");
    labelMain.textContent = "Enter car";
    app.invalidate();
  }

  function updateWalk(dt) {
    if (!walk.active || !human || !bridge) return;
    const { game, state } = bridge;
    dt = Math.min(dt, 0.05);

    if (peekTimer > 0) peekTimer = Math.max(0, peekTimer - dt);

    // Controls: W/S forward/back, A/D turn/strafe relative to camera yaw
    const fwdIn = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const turnIn = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    const moving = fwdIn !== 0 || turnIn !== 0;
    const backOnly = fwdIn < 0 && turnIn === 0;
    const sprinting = moving && !backOnly && (walk.sprintToggle || keys.has("ShiftLeft") || keys.has("ShiftRight"));
    const targetSpeed = sprinting ? 6.0 : backOnly ? 1.75 : moving ? 2.4 : 0;
    walk.speed += (targetSpeed - walk.speed) * Math.min(1, dt * 10);

    const prevD = walk.d;
    const prevL = walk.l;
    let nextX = walk.x;
    let nextZ = walk.z;

    if (moving) {
      // Forward vector matches +Z rotated by camYaw: (sin(y), cos(y))
      // Right vector when looking toward forward: (-cos(y), sin(y))
      let fx = Math.sin(walk.camYaw),
        fz = Math.cos(walk.camYaw);
      let rx = -Math.cos(walk.camYaw),
        rz = Math.sin(walk.camYaw);
      const mag = Math.hypot(fwdIn, turnIn) || 1;
      const mx = (fx * fwdIn + rx * turnIn) / mag;
      const mz = (fz * fwdIn + rz * turnIn) / mag;
      nextX += mx * walk.speed * dt;
      nextZ += mz * walk.speed * dt;

      if (!backOnly) {
        const desiredYaw = Math.atan2(mx, mz);
        walk.charYaw += normalizeAngle(desiredYaw - walk.charYaw) * Math.min(1, dt * 10);
      }

      // Automatic 3rd-person camera follow behind character when not manually peeking
      if (!dragging && peekTimer <= 0 && !backOnly) {
        walk.camYaw += normalizeAngle(walk.charYaw - walk.camYaw) * Math.min(1, dt * 3.8);
      }
    }

    // 1. Resolve surroundings (guardrails, tunnels, bridges, villages, cliffs, water)
    const sur = resolveSurroundings(prevD, prevL, nextX, nextZ, walk.y);
    nextX = sur.x;
    nextZ = sur.z;
    let floorY = sur.ground;

    // 2. Yield traffic ONLY when walker is standing in their lane, and resolve 1:1 car hitboxes
    let bestCand = null;
    const playerBox = getCarBox(state, true);
    const pr = resolveCarOBB(nextX, nextZ, walk.y, playerBox);
    nextX = pr.x;
    nextZ = pr.z;
    if (pr.roof > floorY) floorY = pr.roof;
    if (pr.dist < 4.5) bestCand = { kind: "player", dist: pr.dist };

    const traffic = state.traffic || [];
    for (let i = 0; i < traffic.length; i++) {
      const tc = traffic[i];
      if (!tc.active) continue;
      const ahead = (sur.d - tc.d) * tc.sign;
      const latDiff = Math.abs(sur.l - tc.l);
      // Brake traffic car gently ONLY if walker stands in its lane ahead of it
      if (ahead > 0.5 && ahead < 26 && latDiff < 2.25) {
        tc.throttle = 0;
        tc.brake = 1;
        tc.delay = Math.max(tc.delay || 0, 0.25);
        const stopDecel = ahead < 8 ? 14 : 7.5;
        if (ahead < 4.2) tc.speed = Math.max(0, tc.speed - dt * 18);
        else tc.speed = Math.max(0, tc.speed - dt * stopDecel);
      }
      if (Math.abs(tc.d - sur.d) > 16) continue;
      const tb = getCarBox(tc, false);
      const tr = resolveCarOBB(nextX, nextZ, walk.y, tb);
      nextX = tr.x;
      nextZ = tr.z;
      if (tr.roof > floorY) floorY = tr.roof;
      if (tr.dist < 4.5 && (!bestCand || tr.dist < bestCand.dist)) {
        bestCand = { kind: "traffic", car: tc, dist: tr.dist, name: tb.name };
      }
    }

    enterCandidate = bestCand;
    if (bestCand && bestCand.kind === "traffic") {
      labelMain.textContent = "Enter " + (bestCand.name || "car");
    } else {
      labelMain.textContent = "Enter car";
    }

    walk.x = nextX;
    walk.z = nextZ;
    const finalProj = projectToRoad(walk.x, walk.z, sur.d);
    walk.d = finalProj.d;
    walk.l = finalProj.l;

    // Vertical gravity & jump physics (supports terrain + car roofs)
    if (!walk.grounded || walk.y > floorY + 0.04) {
      walk.vy += GRAVITY * dt;
      walk.y += walk.vy * dt;
      if (walk.y <= floorY) {
        walk.y = floorY;
        walk.vy = 0;
        walk.grounded = true;
      }
    } else {
      walk.y += (floorY - walk.y) * Math.min(1, dt * 18);
      walk.vy = 0;
      walk.grounded = true;
    }

    // Animation blending (Idle / Walking / WalkingBack)
    const tIdle = moving ? 0 : 1;
    const tWalk = moving && !backOnly ? 1 : 0;
    const tBack = backOnly ? 1 : 0;
    const blend = Math.min(1, dt * 10);
    walk.animWeights.Idle += (tIdle - walk.animWeights.Idle) * blend;
    walk.animWeights.Walk += (tWalk - walk.animWeights.Walk) * blend;
    walk.animWeights.Back += (tBack - walk.animWeights.Back) * blend;
    walk.animTimes.Idle += dt;
    walk.animTimes.Walk += dt * (sprinting ? 1.85 : 1.05);
    walk.animTimes.Back += dt * 1.0;

    human.updatePose(walk.animWeights, walk.animTimes);
    human.group.position.set(walk.x, walk.y, walk.z);
    human.group.rotation.set(0, walk.charYaw, 0);
    human.group.updateMatrixWorld(true);

    // Sync sky lighting uniforms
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
    const targetY = walk.y + 1.38;
    const horiz = Math.cos(walk.camPitch) * walk.camDist;
    const vert = Math.sin(walk.camPitch) * walk.camDist;
    let cx = walk.x - Math.sin(walk.camYaw) * horiz;
    let cz = walk.z - Math.cos(walk.camYaw) * horiz;
    let cy = targetY + vert;
    const cp = projectToRoad(cx, cz, walk.d);
    const minGround = Math.max(0.05, bridge.groundY(cp.d, cp.l)) + 0.35;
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
    if (!bridge || bridge.app.menu.page) return;
    if (e.code === "KeyG" && !e.repeat) {
      e.preventDefault();
      toggleWalk();
    } else if (walk.active && e.code === "KeyE" && !e.repeat) {
      e.preventDefault();
      walk.sprintToggle = !walk.sprintToggle;
      syncSprintUI();
    } else if (walk.active && e.code === "Space" && !e.repeat) {
      e.preventDefault();
      doJump();
    }
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => keys.clear());

  // Optional mouse drag peek (auto-recenters when walking forward)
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
    walk.camPitch = Math.max(-0.15, Math.min(1.1, walk.camPitch + dy * 0.0045));
    peekTimer = 1.6;
  });
  window.addEventListener("pointerup", () => (dragging = false));
  window.addEventListener("pointercancel", () => (dragging = false));
  window.addEventListener(
    "wheel",
    (e) => {
      if (!walk.active || bridge?.app.menu.page) return;
      if (e.target?.closest?.("#strada-music")) return;
      walk.camDist = Math.max(2.2, Math.min(9.5, walk.camDist + e.deltaY * 0.004));
    },
    { passive: true }
  );

  const initBridge = () => {
    if (window.__stradaBridge) {
      bridge = window.__stradaBridge;
      ui.classList.add("ready");
      setTimeout(() => loadHuman().catch(() => {}), 2500);
    }
  };
  if (window.__stradaBridge) initBridge();
  else window.addEventListener("strada-ready", initBridge, { once: true });
})();
