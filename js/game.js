'use strict';
/* ПАНЕЛЬКА: game loop, movement, weapons, bot, netcode glue, HUD and menus. */
(() => {
  const { WEAPONS, KNIFE, PISTOL, MOLOTOV } = Models, Snd = Assets.Snd;
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
  const ease = t => t * t * (3 - 2 * t);
  const DEG = Math.PI / 180;
  const LIMIT = 10, SLIDE_T = 0.8, STEP = 1 / 120, BOLT = 60 / WEAPONS[2].rpm;
  const PH = { r: 0.34, hS: 1.8, hC: 1.15, eS: 1.62, eC: 0.95, grav: 20, jump: 6.8, step: 0.56, walk: 5.1, sprint: 7.3 };
  const DIFF = [{ react: 0.8, err: 0.085, turn: 3.5, dmg: 0.55 }, { react: 0.48, err: 0.05, turn: 6, dmg: 0.8 }, { react: 0.24, err: 0.024, turn: 11, dmg: 1 }];

  /* ---------------- settings ---------------- */
  const S = { name: '', sens: 1, raw: 1, fov: 110, fovMax: 0, vol: 0.7, bright: 1, res: 720, diff: 1, map: 0, cls: 0 };
  try {
    const o = JSON.parse(localStorage.getItem('panelka2') || '{}');
    for (const k in S) if (typeof o[k] === typeof S[k]) S[k] = o[k];
  } catch (e) {}
  S.sens = clamp(+S.sens || 1, 0.2, 10); S.raw = S.raw ? 1 : 0; S.fov = clamp(+S.fov || 110, 70, 110);
  // everyone starts on the widest view once, including players with an older saved setting; the slider still lowers it after that
  if (!S.fovMax) { S.fov = 110; S.fovMax = 1; try { localStorage.setItem('panelka2', JSON.stringify(S)); } catch (e) {} } S.vol = clamp(+S.vol, 0, 1); S.bright = clamp(+S.bright || 1, 0.6, 1.6);
  S.diff = clamp(S.diff | 0, 0, 2); S.map = clamp(S.map | 0, 0, 3); S.cls = clamp(S.cls | 0, 0, 3);
  if ([0, 480, 720, 1080].indexOf(S.res) < 0) S.res = 720;
  const saveS = () => { try { localStorage.setItem('panelka2', JSON.stringify(S)); } catch (e) {} };

  const G = {
    state: 'menu', mode: 'bot', mapIdx: -1, time: 0, world: null, worldMesh: null, halos: null,
    locked: false, noLock: false, everLocked: false, wantLock: false, test: /[?&]test/.test(location.search),
    ended: false, endT: 0, respawnT: 0, nextCls: S.cls, epoch: 0, rc: 'lan',
    kills: 0, botO: null,
    evOut: [], evId: 1, sendT: 0, feed: [],
    bobT: 0, landK: 0, sprK: 0, slideK: 0, deadK: 0, hurt: 0, shake: 0, hmT: 0, killT: 0, dmgT: 0, dmgA: 0,
    swx: 0, swy: 0, mdx: 0, mdy: 0, flashT: 0, flash1: 0, hipFov: 110, msgT: 0, msg: '', streak: 0, streakT: 0
  };

  /* ---------------- shaders ---------------- */
  const FS_COMMON = `
uniform vec3 fogCol; uniform float fogNear, fogFar; uniform vec4 dynPos[4]; uniform vec3 dynCol[4];
vec3 dyn(vec3 w, vec3 n){ vec3 l = vec3(0.0);
  for (int i = 0; i < 4; i++) { vec3 d = dynPos[i].xyz - w; float dist = length(d); float a = max(0.0, 1.0 - dist / dynPos[i].w);
    l += dynCol[i] * a * a * (0.3 + 0.7 * max(dot(n, d / max(dist, 0.001)), 0.0)); }
  return l; }
vec3 fogged(vec3 c, float d){ return mix(c, fogCol, smoothstep(fogNear, fogFar, d)); }`;
  const VS_WORLD = `
attribute vec3 bake; varying vec2 vUv; varying vec3 vB; varying vec3 vW; varying vec3 vN; varying float vD;
void main(){ vUv = uv; vB = bake; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normal;
  vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
  const FS_WORLD = FS_COMMON + `
uniform sampler2D map; uniform int emis; varying vec2 vUv; varying vec3 vB; varying vec3 vW; varying vec3 vN; varying float vD;
void main(){ vec4 t = texture2D(map, vUv); if (t.a < 0.5) discard; vec3 c;
  if (emis == 3) c = vB;
  else if (emis == 2) c = t.rgb;
  else { vec3 l = vB + dyn(vW, vN); c = t.rgb * l * 2.0;
    if (emis == 1) { float e = smoothstep(0.5, 0.72, dot(t.rgb, vec3(0.3, 0.59, 0.11))); c = mix(c, t.rgb * 1.1, e); } }
  gl_FragColor = vec4(fogged(c, vD), 1.0); }`;
  const VS_MODEL = `
attribute vec4 tint; varying vec2 vUv; varying vec4 vT; varying vec3 vW; varying vec3 vN; varying float vD;
void main(){ vUv = uv; vT = tint; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal);
  vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
  const FS_MODEL = FS_COMMON + `
uniform sampler2D map; uniform vec3 uLight; uniform vec3 uKey; uniform vec3 uMul; uniform float uDynK, uFogK, uFlat;
varying vec2 vUv; varying vec4 vT; varying vec3 vW; varying vec3 vN; varying float vD;
void main(){ vec3 n = uFlat > 0.5 ? normalize(cross(dFdx(vW), dFdy(vW))) : normalize(vN); vec3 t = texture2D(map, vUv).rgb;
  float gr = texture2D(map, vec2(vUv.x * 0.1, vUv.y * 1.6)).g;                       // stretched noise reads as wood grain
  vec3 alb = vT.rgb * uMul * mix(t * 1.1, vec3(0.5 + (gr - 0.6) * 1.6), vT.a);
  float k = 0.5 + 0.5 * max(dot(n, uKey), 0.0) + 0.12 * max(n.y, 0.0);
  float sp = pow(max(dot(n, normalize(uKey + vec3(0.0, 0.25, 1.0))), 0.0), 22.0) * (0.35 - 0.25 * vT.a);
  vec3 l = uLight * k + dyn(vW, n) * uDynK; vec3 c = alb * l * 2.0 + uLight * sp;
  gl_FragColor = vec4(mix(c, fogged(c, vD), uFogK), 1.0); }`;
  const FS_POST = `
uniform sampler2D tex; uniform vec2 res; uniform float time, hurt, scope, dead, expo; varying vec2 vUv;
float b2(vec2 a){ a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float b4(vec2 a){ return b2(0.5 * a) * 0.25 + b2(a); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
void main(){
  vec2 p = (vUv - 0.5) * vec2(res.x / res.y, 1.0); float r = length(p);
  vec3 c = texture2D(tex, vUv).rgb;
  if (scope > 0.5) {
    float R = 0.47, px = 1.0 / res.y;
    c *= 1.0 - 0.5 * smoothstep(R * 0.55, R, r);
    float thin = step(abs(p.x), px * 0.8) + step(abs(p.y), px * 0.8);
    float thick = step(abs(p.y), px * 2.4) * step(0.1, abs(p.x)) + step(abs(p.x), px * 2.4) * step(0.1, -p.y);
    c = mix(c, vec3(0.015), clamp(thin + thick, 0.0, 1.0));
    c = mix(vec3(0.0), c, smoothstep(R, R - 0.012, r));
  }
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  c = mix(vec3(l), c, 1.08 - dead * 0.85);
  c = pow(max(c * expo, 0.0), vec3(0.84));
  c = c / (1.0 + 0.12 * c * c);
  vec2 pc = floor(vUv * res);
  c += (hash(pc) - 0.5) * 0.022;
  c = floor(c * 64.0 + b4(pc)) / 64.0;
  c *= 1.0 - 0.4 * smoothstep(0.45, 0.98, r);
  c = mix(c, vec3(0.5, 0.02, 0.0), hurt * smoothstep(0.15, 0.8, r) * 0.8);
  gl_FragColor = vec4(c, 1.0); }`;

  /* ---------------- renderer and scenes ---------------- */
  Assets.build();
  const canvas = $('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1); renderer.autoClear = false; Assets.setAniso(Math.min(8, renderer.capabilities.getMaxAnisotropy())); renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const scene = new THREE.Scene(), vmScene = new THREE.Scene(), postScene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(90, 1, 0.05, 500); cam.rotation.order = 'YXZ';
  const vmCam = new THREE.PerspectiveCamera(56, 1, 0.01, 10);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let rt = null;

  const U = {
    fogCol: { value: new THREE.Color(0, 0, 0) }, fogNear: { value: 10 }, fogFar: { value: 60 },
    dynPos: { value: [new THREE.Vector4(0, -99, 0, 0.01), new THREE.Vector4(0, -99, 0, 0.01), new THREE.Vector4(0, -99, 0, 0.01), new THREE.Vector4(0, -99, 0, 0.01)] },
    dynCol: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] }
  };
  const worldMats = {};
  function worldMat(name) {
    if (worldMats[name]) return worldMats[name];
    const T = Assets.tex(name);
    return worldMats[name] = new THREE.ShaderMaterial({
      uniforms: { map: { value: T.tex }, emis: { value: T.emis }, fogCol: U.fogCol, fogNear: U.fogNear, fogFar: U.fogFar, dynPos: U.dynPos, dynCol: U.dynCol },
      vertexShader: VS_WORLD, fragmentShader: FS_WORLD
    });
  }
  function modelMat(dynK, fogK, key) {
    return new THREE.ShaderMaterial({
      uniforms: { map: { value: Assets.tex('grit').tex }, uLight: { value: new THREE.Vector3(0.3, 0.3, 0.3) }, uKey: { value: new THREE.Vector3(...key).normalize() },
        uDynK: { value: dynK }, uFogK: { value: fogK }, uFlat: { value: fogK }, uMul: { value: new THREE.Vector3(1, 1, 1) }, fogCol: U.fogCol, fogNear: U.fogNear, fogFar: U.fogFar, dynPos: U.dynPos, dynCol: U.dynCol },
      vertexShader: VS_MODEL, fragmentShader: FS_MODEL
    });
  }
  const postMat = new THREE.ShaderMaterial({
    uniforms: { tex: { value: null }, res: { value: new THREE.Vector2(640, 480) }, time: { value: 0 }, hurt: { value: 0 }, scope: { value: 0 }, dead: { value: 0 }, expo: { value: 1.6 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: FS_POST, depthTest: false, depthWrite: false
  });
  const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat); postQuad.frustumCulled = false; postScene.add(postQuad);

  const skyMat = new THREE.ShaderMaterial({
    uniforms: { top: { value: new THREE.Vector3() }, hor: { value: new THREE.Vector3() } }, side: THREE.BackSide, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }',
    fragmentShader: 'uniform vec3 top, hor; varying vec3 vP; void main(){ float h = normalize(vP).y; gl_FragColor = vec4(mix(hor, top, smoothstep(-0.04, 0.42, h)), 1.0); }'
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 16, 10), skyMat); sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);

  function resize() {
    const w = Math.max(2, innerWidth), h = Math.max(2, innerHeight);
    renderer.setSize(w, h, false);
    const rh = S.res > 0 ? Math.min(S.res, h) : h, rw = Math.max(2, Math.round(rh * w / h));
    if (rt) rt.dispose();
    rt = new THREE.WebGLRenderTarget(rw, rh, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true });
    postMat.uniforms.tex.value = rt.texture; postMat.uniforms.res.value.set(rw, rh);
    cam.aspect = vmCam.aspect = w / h; cam.updateProjectionMatrix(); vmCam.updateProjectionMatrix();
  }
  addEventListener('resize', resize);

  /* ---------------- effects ---------------- */
  const FX = (() => {
    const NT = 28, tp = new Float32Array(NT * 6), tc = new Float32Array(NT * 6), tl = new Float32Array(NT), tcol = new Float32Array(NT * 3); let ti = 0;
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(tp, 3)); tg.setAttribute('color', new THREE.BufferAttribute(tc, 3));
    const tracers = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    tracers.frustumCulled = false; scene.add(tracers);

    const NP = 260, pp = new Float32Array(NP * 3).fill(-999), pc = new Float32Array(NP * 3), pv = new Float32Array(NP * 3), pl = new Float32Array(NP), pg = new Float32Array(NP); let pi = 0;
    const pgm = new THREE.BufferGeometry(); pgm.setAttribute('position', new THREE.BufferAttribute(pp, 3)); pgm.setAttribute('color', new THREE.BufferAttribute(pc, 3));
    const parts = new THREE.Points(pgm, new THREE.PointsMaterial({ size: 0.075, vertexColors: true, sizeAttenuation: true }));
    parts.frustumCulled = false; scene.add(parts);

    const ND = 72, dp = new Float32Array(ND * 12), du = new Float32Array(ND * 8), di = []; let dn = 0;
    for (let i = 0; i < ND; i++) { du.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8); di.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3); }
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3)); dg.setAttribute('uv', new THREE.BufferAttribute(du, 2)); dg.setIndex(di);
    const decals = new THREE.Mesh(dg, new THREE.MeshBasicMaterial({ map: Assets.hole(), blending: THREE.MultiplyBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    decals.frustumCulled = false; scene.add(decals);

    const NS = 500, sb = new Float32Array(NS * 3), sp = new Float32Array(NS * 3);
    for (let i = 0; i < NS * 3; i++) sb[i] = Math.random() * 24;
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const snow = new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.035, color: 0x9aa3b0, sizeAttenuation: true, transparent: true, opacity: 0.8, depthWrite: false }));
    snow.frustumCulled = false; scene.add(snow);

    return {
      snow,
      tracer(ax, ay, az, bx, by, bz, r, g, b) {
        const i = ti; ti = (ti + 1) % NT; tp.set([ax, ay, az, bx, by, bz], i * 6); tl[i] = 1; tcol.set([r, g, b], i * 3);
      },
      puff(x, y, z, nx, ny, nz, n, r, g, b, speed, grav, life) {
        for (let k = 0; k < n; k++) {
          const i = pi; pi = (pi + 1) % NP; pp.set([x, y, z], i * 3); pc.set([r * (0.7 + Math.random() * 0.3), g * (0.7 + Math.random() * 0.3), b * (0.7 + Math.random() * 0.3)], i * 3);
          pv.set([(nx + Math.random() - 0.5) * speed, (ny + Math.random() - 0.3) * speed, (nz + Math.random() - 0.5) * speed], i * 3); pl[i] = life * (0.5 + Math.random() * 0.5); pg[i] = grav;
        }
      },
      decal(x, y, z, nx, ny, nz) {
        const i = dn; dn = (dn + 1) % ND; const s = 0.05 + Math.random() * 0.035, e = 0.012;
        let ux, uy, uz, vx, vy, vz;
        if (Math.abs(ny) > 0.5) { ux = 1; uy = 0; uz = 0; vx = 0; vy = 0; vz = 1; } else { ux = -nz; uy = 0; uz = nx; vx = 0; vy = 1; vz = 0; }
        const cx = x + nx * e, cy = y + ny * e, cz = z + nz * e;
        dp.set([cx - ux * s - vx * s, cy - uy * s - vy * s, cz - uz * s - vz * s, cx + ux * s - vx * s, cy + uy * s - vy * s, cz + uz * s - vz * s,
          cx + ux * s + vx * s, cy + uy * s + vy * s, cz + uz * s + vz * s, cx - ux * s + vx * s, cy - uy * s + vy * s, cz - uz * s + vz * s], i * 12);
        dg.attributes.position.needsUpdate = true;
      },
      clear() { dp.fill(0); dg.attributes.position.needsUpdate = true; pp.fill(-999); tl.fill(0); },
      update(dt) {
        for (let i = 0; i < NT; i++) {
          if (tl[i] > 0) tl[i] = Math.max(0, tl[i] - dt * 11);
          const k = tl[i] * tl[i]; tc[i * 6] = tc[i * 6 + 3] = tcol[i * 3] * k; tc[i * 6 + 1] = tc[i * 6 + 4] = tcol[i * 3 + 1] * k; tc[i * 6 + 2] = tc[i * 6 + 5] = tcol[i * 3 + 2] * k;
        }
        tg.attributes.position.needsUpdate = true; tg.attributes.color.needsUpdate = true;
        for (let i = 0; i < NP; i++) {
          if (pl[i] <= 0) continue; pl[i] -= dt;
          if (pl[i] <= 0) { pp[i * 3 + 1] = -999; continue; }
          pv[i * 3 + 1] -= pg[i] * dt; pp[i * 3] += pv[i * 3] * dt; pp[i * 3 + 1] += pv[i * 3 + 1] * dt; pp[i * 3 + 2] += pv[i * 3 + 2] * dt;
        }
        pgm.attributes.position.needsUpdate = true; pgm.attributes.color.needsUpdate = true;
        if (snow.visible) {
          const t = G.time, cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
          for (let i = 0; i < NS; i++) {
            const f = 0.9 + (i % 7) * 0.12;
            let x = (sb[i * 3] + t * 0.5 - cx) % 24, y = (sb[i * 3 + 1] - t * f - cy) % 12, z = (sb[i * 3 + 2] + Math.sin(t * 0.3 + i) * 0.3 - cz) % 24;
            if (x < 0) x += 24; if (y < 0) y += 12; if (z < 0) z += 24;
            sp[i * 3] = x - 12 + cx; sp[i * 3 + 1] = y - 4 + cy; sp[i * 3 + 2] = z - 12 + cz;
          }
          sg.attributes.position.needsUpdate = true;
        }
      }
    };
  })();
  // soft additive blobs for fire: each one rises, shrinks and cools from yellow to dark red
  const FLAME = (() => {
    const N = 460, pos = new Float32Array(N * 3).fill(-999), col = new Float32Array(N * 3), siz = new Float32Array(N), vel = new Float32Array(N * 3), life = new Float32Array(N), max = new Float32Array(N), s0 = new Float32Array(N); let n = 0;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('heat', new THREE.BufferAttribute(col, 3)); geo.setAttribute('size', new THREE.BufferAttribute(siz, 1));
    const mat = new THREE.ShaderMaterial({ uniforms: { scale: { value: 300 } }, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      vertexShader: 'attribute float size; attribute vec3 heat; varying vec3 vC; uniform float scale; void main(){ vC = heat; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * scale / max(0.15, -mv.z); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, d); gl_FragColor = vec4(vC * a * a, 1.0); }' });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 5; scene.add(pts);
    return {
      mat,
      spawn(x, y, z, heat) {
        const i = n; n = (n + 1) % N; pos.set([x, y, z], i * 3); vel.set([(Math.random() - 0.5) * 0.5, 1.5 + Math.random() * 2.3 * (0.4 + heat), (Math.random() - 0.5) * 0.5], i * 3);
        life[i] = max[i] = 0.45 + Math.random() * 0.5; s0[i] = 1.0 + Math.random() * 0.9 + heat * 0.6;
      },
      clear() { life.fill(0); siz.fill(0); pos.fill(-999); geo.attributes.position.needsUpdate = true; geo.attributes.size.needsUpdate = true; },
      update(dt) {
        for (let i = 0; i < N; i++) {
          if (life[i] <= 0) continue; life[i] -= dt;
          if (life[i] <= 0) { pos[i * 3 + 1] = -999; siz[i] = 0; continue; }
          pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
          const q = life[i] / max[i], k = 0.3 * Math.min(1, (1 - q) * 9) * Math.min(1, q * 3);
          siz[i] = s0[i] * (0.25 + 0.75 * q);
          col[i * 3] = k * (q > 0.3 ? 1 : 0.35 + q * 2.2); col[i * 3 + 1] = k * (q > 0.6 ? 0.78 : 0.06 + q * 1.2 * q * 2); col[i * 3 + 2] = k * Math.max(0, q - 0.55) * 0.9;
        }
        geo.attributes.position.needsUpdate = true; geo.attributes.heat.needsUpdate = true; geo.attributes.size.needsUpdate = true;
      }
    };
  })();
  function impact(x, y, z, n) {
    FX.decal(x, y, z, n[0], n[1], n[2]);
    FX.puff(x, y, z, n[0], n[1], n[2], 5, 0.42, 0.4, 0.36, 2.2, 6, 0.45);
    FX.puff(x, y, z, n[0], n[1], n[2], 3, 1.0, 0.7, 0.3, 4.5, 9, 0.2);
  }
  const blood = (x, y, z) => FX.puff(x, y, z, 0, 0.3, 0, 9, 0.5, 0.03, 0.02, 2.4, 9, 0.5);

  /* ---------------- entities ---------------- */
  const mkEnt = () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, h: PH.hS, eye: PH.eS, onGround: false, crouch: false, slideT: 0, slideCd: 0,
    sprinting: false, noCrouch: false, hp: 100, alive: false, w: 0, deaths: 0, stepUp: 0, wspd: 1, landV: 0, moveSpeed: 0 });
  const P = Object.assign(mkEnt(), { cls: 0, slot: 0, lastSlot: 2, throwT: -1, ammo: WEAPONS.map(() => 0), reloadT: -1, nextFire: 0, adsT: 0, ads: false, equipT: 0, boltT: 0, kickP: 0, vmKick: 0, swingT: -1, lastDmg: -9, lastFire: -9, stepDist: 0 });
  let E = mkEnt();   // the bot's body in bot mode

  const vmMat = modelMat(0, 0, [0.4, 0.8, 0.45]);
  // every opponent in the match: one in 1v1, up to three in a free for all
  const ENE = [], TINTS = [[1, 1, 1], [1.2, 0.8, 0.66], [0.68, 0.9, 1.25]]; let tintN = 0;
  function mkEnemy(id) {
    const mat = modelMat(1, 1, [0.3, 0.8, 0.5]); mat.uniforms.uFlat.value = 0; const model = Models.soldier(mat); mat.uniforms.uMul.value.set(...TINTS[tintN++ % TINTS.length]);
    model.root.rotation.order = 'YXZ'; scene.add(model.root);
    const o = { id, e: mkEnt(), mat, model, L: [0.3, 0.3, 0.3], snaps: [], lastEv: -1, seen: null, name: 'ENEMY', kills: 0, streak: 0, step: 0, bot: false };
    ENE.push(o); return o;
  }
  function dropEnemy(o) {
    scene.remove(o.model.root); o.model.root.traverse(m => { if (m.geometry) m.geometry.dispose(); }); o.mat.dispose();
    const i = ENE.indexOf(o); if (i >= 0) ENE.splice(i, 1);
  }
  const sameId = (a, b) => a != null && b != null && String(a) === String(b);
  const vmHolder = new THREE.Group(); vmScene.add(vmHolder);
  const flashMat = new THREE.MeshBasicMaterial({ map: Assets.flash(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const VM = WEAPONS.map((w, i) => {
    const v = Models.weapon(i, vmMat, true); vmHolder.add(v.g);
    if (!w.melee && !w.thrown) { v.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), flashMat); v.flash.position.set(w.muz[0], w.muz[1], w.muz[2] - 0.06); v.flash.visible = false; v.g.add(v.flash); }
    return v;
  });
  VM[KNIFE].g.rotation.set(0.2, 0.35, -0.3); VM[MOLOTOV].g.rotation.set(0.12, 0.3, -0.18);
  const haloTex = Assets.halo();
  const flameSprite = (s) => { const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: 0xffa23c, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); f.scale.set(s, s, 1); return f; };
  const vmFlame = flameSprite(0.11); vmFlame.position.set(...VM[MOLOTOV].tip); VM[MOLOTOV].g.add(vmFlame);
  const propMat = modelMat(1, 1, [0.3, 0.8, 0.5]); propMat.uniforms.uFlat.value = 0;

  function accel(e, wx, wz, wish, a, dt) {
    const add = wish - (e.vx * wx + e.vz * wz); if (add <= 0) return;
    let s = a * wish * dt; if (s > add) s = add; e.vx += wx * s; e.vz += wz * s;
  }
  function stepUp(e, nx, nz) {
    if (!e.onGround) return false; const W = G.world, r = PH.r, up = e.y + PH.step;
    if (W.hit(nx - r, up, nz - r, nx + r, up + e.h, nz + r)) return false;
    const top = W.topUnder(nx - r, nz - r, nx + r, nz + r, e.y, up);
    if (top <= e.y + 0.001 || top > up) return false;
    e.stepUp += top - e.y; e.y = top; e.x = nx; e.z = nz; return true;
  }
  function move(e, dt) {
    const W = G.world, r = PH.r;
    const nx = e.x + e.vx * dt;
    if (W.hit(nx - r, e.y + 0.02, e.z - r, nx + r, e.y + e.h, e.z + r)) { if (!stepUp(e, nx, e.z)) e.vx = 0; } else e.x = nx;
    const nz = e.z + e.vz * dt;
    if (W.hit(e.x - r, e.y + 0.02, nz - r, e.x + r, e.y + e.h, nz + r)) { if (!stepUp(e, e.x, nz)) e.vz = 0; } else e.z = nz;
    const ny = e.y + e.vy * dt;
    if (e.vy <= 0) {
      const top = W.topUnder(e.x - r, e.z - r, e.x + r, e.z + r, ny, e.y + 0.02);
      if (top > -Infinity) { if (!e.onGround && e.vy < -6) e.landV = -e.vy; e.y = top; e.vy = 0; e.onGround = true; }
      else { e.y = ny; e.onGround = false; }
    } else {
      if (W.hit(e.x - r, ny, e.z - r, e.x + r, ny + e.h, e.z + r)) e.vy = 0; else e.y = ny;
      e.onGround = false;
    }
    if (e.y < -20) { e.y = 2; e.vy = 0; }
  }
  function endSlide(e, cancel) { e.slideT = 0; e.slideCd = cancel ? 0.28 : 0.42; if (cancel) e.noCrouch = true; }
  // inp: { mx, mz, yaw, jump, sprint, crouchHeld, crouchPressed, adsMul }
  function think(e, inp, dt, me) {
    const W = G.world; let hs = Math.hypot(e.vx, e.vz);
    e.slideCd = Math.max(0, e.slideCd - dt);
    if (!inp.crouchHeld) e.noCrouch = false;
    if (inp.crouchPressed) {
      if (e.slideT > 0) { if (e.slideT < SLIDE_T - 0.12) endSlide(e, true); }
      else if (e.onGround && e.sprinting && hs > 5 && e.slideCd <= 0) {
        const v = Math.min(10.2, Math.max(hs, PH.sprint * e.wspd) * 1.3);
        e.vx = e.vx / hs * v; e.vz = e.vz / hs * v; e.slideT = SLIDE_T; e.crouch = true; if (me) Snd.slide();
      }
    }
    if (e.slideT > 0) { e.slideT -= dt; if (e.slideT <= 0 || hs < 3) endSlide(e, false); }
    if (e.slideT <= 0) {
      if (inp.crouchHeld && !e.noCrouch) e.crouch = true;
      else if (e.crouch && !W.hit(e.x - PH.r, e.y + PH.hC, e.z - PH.r, e.x + PH.r, e.y + PH.hS, e.z + PH.r)) e.crouch = false;
    }
    e.h = e.crouch ? PH.hC : PH.hS;
    const sy = Math.sin(inp.yaw), cy = Math.cos(inp.yaw);
    let wx = -sy * inp.mz + cy * inp.mx, wz = -cy * inp.mz - sy * inp.mx; const wl = Math.hypot(wx, wz);
    if (wl > 0) { wx /= wl; wz /= wl; }
    e.sprinting = inp.sprint && inp.mz > 0 && !e.crouch && e.slideT <= 0;
    let max = (e.sprinting ? PH.sprint : PH.walk) * e.wspd;
    if (e.crouch && e.slideT <= 0) max *= 0.5;
    max *= inp.adsMul || 1;
    if (e.onGround) {
      if (inp.jump) { e.vy = PH.jump; e.onGround = false; if (e.slideT > 0) endSlide(e, true); if (me) Snd.step(0, 0); }
      else if (e.slideT > 0) {
        hs = Math.hypot(e.vx, e.vz); if (hs > 0) { const k = Math.max(0, hs - 4.6 * dt) / hs; e.vx *= k; e.vz *= k; }
        if (wl > 0) accel(e, wx, wz, 2, 6, dt);
      } else {
        hs = Math.hypot(e.vx, e.vz);
        if (hs > 0) { const k = Math.max(0, hs - Math.max(hs, 2.2) * 8.5 * dt) / hs; e.vx *= k; e.vz *= k; }
        if (wl > 0) accel(e, wx, wz, max, 11, dt);
      }
    }
    if (!e.onGround && wl > 0) {
      // strafe jumping keeps the classic tight air cap, but a standing jump still lets you steer onto a crate
      if (Math.hypot(e.vx, e.vz) < max * 0.55) accel(e, wx, wz, max * 0.55, 5, dt); else accel(e, wx, wz, Math.min(max, 0.9), 70, dt);
    }
    hs = Math.hypot(e.vx, e.vz); if (hs > 11.5) { e.vx *= 11.5 / hs; e.vz *= 11.5 / hs; }
    e.vy = Math.max(-30, e.vy - PH.grav * dt);
    move(e, dt);
  }

  /* ---------------- rays against a player ---------------- */
  function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
    let t1 = (x0 - ox) / dx, t2 = (x1 - ox) / dx, tn = Math.min(t1, t2), tf = Math.max(t1, t2);
    t1 = (y0 - oy) / dy; t2 = (y1 - oy) / dy; tn = Math.max(tn, Math.min(t1, t2)); tf = Math.min(tf, Math.max(t1, t2));
    t1 = (z0 - oz) / dz; t2 = (z1 - oz) / dz; tn = Math.max(tn, Math.min(t1, t2)); tf = Math.min(tf, Math.max(t1, t2));
    return (tf >= tn && tf > 0) ? Math.max(tn, 0.001) : -1;
  }
  let hitPart = 0; // 0 legs, 1 torso, 2 head
  function rayEnt(ox, oy, oz, dx, dy, dz, T) {
    const h = (T.crouch || T.slideT > 0) ? PH.hC : PH.hS; let best = -1;
    const lx = T.x - ox, ly = T.y + h - 0.16 - oy, lz = T.z - oz, tca = lx * dx + ly * dy + lz * dz, d2 = lx * lx + ly * ly + lz * lz - tca * tca, R = 0.2;
    if (tca > 0 && d2 < R * R) { best = Math.max(0.001, tca - Math.sqrt(R * R - d2)); hitPart = 2; }
    let t = rayBox(ox, oy, oz, dx, dy, dz, T.x - 0.27, T.y + h * 0.46, T.z - 0.27, T.x + 0.27, T.y + h - 0.33, T.z + 0.27);
    if (t > 0 && (best < 0 || t < best)) { best = t; hitPart = 1; }
    t = rayBox(ox, oy, oz, dx, dy, dz, T.x - 0.22, T.y, T.z - 0.22, T.x + 0.22, T.y + h * 0.46, T.z + 0.22);
    if (t > 0 && (best < 0 || t < best)) { best = t; hitPart = 0; }
    return best;
  }
  const fwd = [0, 0, -1], dir = [0, 0, -1];
  function dirFrom(yaw, pitch, o) { const cp = Math.cos(pitch); o[0] = -Math.sin(yaw) * cp; o[1] = Math.sin(pitch); o[2] = -Math.cos(yaw) * cp; return o; }
  function spreadDir(f, rad, o) {
    let rx = -f[2], rz = f[0]; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;         // right = f x up
    const ux = -rz * f[1], uy = rz * f[0] - rx * f[2], uz = rx * f[1];                           // up = right x f
    const a = Math.random() * Math.PI * 2, r = Math.tan(rad * Math.sqrt(Math.random())), c = Math.cos(a) * r, s = Math.sin(a) * r;
    o[0] = f[0] + rx * c + ux * s; o[1] = f[1] + uy * s; o[2] = f[2] + rz * c + uz * s;
    const l = Math.hypot(o[0], o[1], o[2]); o[0] /= l; o[1] /= l; o[2] /= l; return o;
  }
  const falloff = (W, d) => d <= W.fall[0] ? 1 : d >= W.fall[1] ? W.fall[2] : lerp(1, W.fall[2], (d - W.fall[0]) / (W.fall[1] - W.fall[0]));
  const partMul = (W, p) => p === 2 ? W.head : p === 0 ? W.leg : 1;
  function panOf(x, z) { const dx = x - P.x, dz = z - P.z, d = Math.hypot(dx, dz) + 0.01; return clamp((dx * Math.cos(P.yaw) - dz * Math.sin(P.yaw)) / d, -1, 1) * 0.85; }
  const distTo = (x, y, z) => Math.hypot(x - P.x, y - P.y, z - P.z);

  /* ---------------- player weapons ---------------- */
  const I = { fire: false, firePressed: -1, ads: false, reload: false, crouchPressed: false, dx: 0, dy: 0 };
  const keys = {};
  const SLOTW = [0, PISTOL, KNIFE, MOLOTOV];
  const curW = () => P.slot === 0 ? P.cls : SLOTW[P.slot];
  const myName = () => (S.name || 'YOU').toUpperCase();
  const emit = (...d) => { if (G.mode !== 'bot') G.evOut.push({ t: G.time, d: [G.evId++, ...d] }); };
  const r2 = v => Math.round(v * 100) / 100;

  function switchSlot(s) {
    if (!P.alive || P.slot === s || s < 0 || s > 3) return;
    if (s === 3 && P.ammo[MOLOTOV] <= 0) { Snd.mech('dry', 0.4); return; }
    const prev = P.slot; if (prev !== 3) P.lastSlot = prev; else if (P.lastSlot === s) P.lastSlot = s === 2 ? 0 : 2;
    P.slot = s; P.equipT = s === 2 ? 0.2 : s === 1 ? 0.22 : 0.3; P.reloadT = -1; P.adsT = 0; P.swingT = -1; P.boltT = 0; P.throwT = -1;
    Snd.mech(s === 2 ? 'cloth' : 'equip', 0.6); if (s === 3) Snd.lighter();
  }
  function startReload() {
    const wi = curW(), W = WEAPONS[wi]; if (W.melee || W.thrown || P.reloadT >= 0 || P.ammo[wi] >= W.mag) return;
    P.reloadT = 0; Snd.mech('cloth', 0.5);
  }
  function hitEnemy(dmg, head, wi, o) {
    G.hmT = 0.2; G.hmHead = head; Snd.hit(head, wi === MOLOTOV);
    if (o.bot) Bot.damage(dmg, head, wi); else emit('h', dmg, head ? 1 : 0, wi, o.id);
  }
  function fireGun(wi, W) {
    const now = G.time; P.ammo[wi]--; P.nextFire = now + 60 / W.rpm; P.lastFire = now;
    const ex = P.x, ey = P.y + P.eye, ez = P.z, adsOK = P.adsT >= 0.8, hs = Math.hypot(P.vx, P.vz);
    dirFrom(P.yaw, P.pitch + P.kickP, fwd);
    let spread = adsOK ? W.adsSp : lerp(W.hip, W.adsSp, P.adsT * 0.4);
    if (!adsOK) spread += W.move * Math.min(hs / 7, 1.3) + (P.onGround ? 0 : 1.5); else if (!P.onGround) spread += 0.35;
    const k = 1 - ease(P.adsT), rs = Math.sin(P.yaw), rc = Math.cos(P.yaw);
    const mx = ex + fwd[0] * 0.7 + rc * 0.13 * k, my = ey + fwd[1] * 0.7 - 0.11 * k - 0.03, mz = ez + fwd[2] * 0.7 - rs * 0.13 * k;
    let endX = 0, endY = 0, endZ = 0; const hits = new Map();
    for (let i = 0; i < W.pel; i++) {
      spreadDir(fwd, spread * DEG, dir);
      const tw = G.world.ray(ex, ey, ez, dir[0], dir[1], dir[2], 250);
      let te = -1, who = null, part = 0, t;
      for (const o of ENE) { if (!o.e.alive) continue; const q = rayEnt(ex, ey, ez, dir[0], dir[1], dir[2], o.e); if (q > 0 && (te < 0 || q < te)) { te = q; who = o; part = hitPart; } }
      if (te > 0 && (tw < 0 || te < tw)) {
        t = te; const h = hits.get(who) || { dmg: 0, head: false }; h.dmg += W.dmg * partMul(W, part) * falloff(W, te); if (part === 2) h.head = true; hits.set(who, h);
        blood(ex + dir[0] * t, ey + dir[1] * t, ez + dir[2] * t);
      } else if (tw > 0) { t = tw; impact(ex + dir[0] * t, ey + dir[1] * t, ez + dir[2] * t, G.world.rn); }
      else t = 90;
      const hx = ex + dir[0] * t, hy = ey + dir[1] * t, hz = ez + dir[2] * t;
      if (i < 4) FX.tracer(mx, my, mz, hx, hy, hz, 1.0, 0.8, 0.45);
      if (i === 0) { endX = hx; endY = hy; endZ = hz; }
    }
    P.kickP = Math.min(14 * DEG, P.kickP + W.rec[0] * DEG * (adsOK ? 0.8 : 1));
    P.yaw += (Math.random() - 0.5) * 2 * W.rec[1] * DEG; P.vmKick = 1; G.shake = Math.max(G.shake, W.pel > 1 || W.bolt ? 0.55 : wi === PISTOL ? 0.28 : 0.2);
    G.flashT = 0.05; U.dynPos.value[0].set(mx, my, mz, 9); VM[wi].flash.rotation.z = Math.random() * 6.28; VM[wi].flash.scale.setScalar(0.7 + Math.random() * 0.6);
    Snd.shot(W.id, 0, 0);
    if (W.bolt) { P.boltT = BOLT; P.nextFire = now + BOLT; } else Snd.casing(W.pel > 1, 0.42 + Math.random() * 0.2);
    emit('s', wi, r2(endX), r2(endY), r2(endZ));
    for (const [o, h] of hits) hitEnemy(Math.round(h.dmg), h.head, wi, o);
  }
  function meleeHit() {
    const W = WEAPONS[KNIFE], ex = P.x, ey = P.y + P.eye, ez = P.z; dirFrom(P.yaw, P.pitch, fwd);
    for (const o of ENE) {
      const e = o.e; if (!e.alive) continue;
      const tx = e.x - ex, ty = e.y + 1.1 - ey, tz = e.z - ez, d = Math.hypot(tx, ty, tz);
      if (d < W.range && (tx * fwd[0] + ty * fwd[1] + tz * fwd[2]) / d > 0.5 && !G.world.blocked(ex, ey, ez, e.x, e.y + 1.1, e.z)) {
        const hd = Math.hypot(tx, tz) || 1, back = (-Math.sin(e.yaw) * tx - Math.cos(e.yaw) * tz) / hd > 0.35;
        blood(e.x, e.y + 1.2, e.z); Snd.stab(); G.shake = 0.3; hitEnemy(back ? W.back : W.dmg, false, KNIFE, o); return;
      }
    }
    const t = G.world.ray(ex, ey, ez, fwd[0], fwd[1], fwd[2], 1.7);
    if (t > 0) { impact(ex + fwd[0] * t, ey + fwd[1] * t, ez + fwd[2] * t, G.world.rn); Snd.click(1900, 0.3); }
  }
  const crossed = (a, b, thr) => a < thr && b >= thr;
  // what you hear during a reload, as fractions of the reload time
  const RELOAD_SND = {
    ak: [[0.26, 'magOut'], [0.6, 'magIn'], [0.84, 'rack']], uzi: [[0.24, 'magOut'], [0.58, 'magIn'], [0.84, 'rack']], p1911: [[0.2, 'magOut'], [0.56, 'magIn'], [0.86, 'slide']],
    kar: [[0.08, 'boltUp'], [0.16, 'boltBack'], [0.4, 'shell'], [0.58, 'magIn'], [0.8, 'boltFwd'], [0.9, 'boltDown']]
  };

  /* ---------------- molotov ---------------- */
  const MW = WEAPONS[MOLOTOV], MOL = [], FIRES = [];
  function spawnBottle(x, y, z, vx, vy, vz, owner) {
    const o = Models.weapon(MOLOTOV, propMat, false), fl = flameSprite(0.5); fl.position.set(...o.tip); o.g.add(fl); o.g.scale.setScalar(1.3); o.g.position.set(x, y, z); scene.add(o.g);
    MOL.push({ x, y, z, vx, vy, vz, owner, t: 0, g: o.g });
  }
  function dropBottle(m) { scene.remove(m.g); m.g.traverse(q => { if (q.geometry) q.geometry.dispose(); if (q.isSprite) q.material.dispose(); }); const i = MOL.indexOf(m); if (i >= 0) MOL.splice(i, 1); }
  function throwMolotov() {
    P.ammo[MOLOTOV] = 0; dirFrom(P.yaw, P.pitch + 0.09, fwd);
    const x = P.x + fwd[0] * 0.35, y = P.y + P.eye - 0.06, z = P.z + fwd[2] * 0.35, sp = 16.5;
    const vx = fwd[0] * sp + P.vx * 0.6, vy = fwd[1] * sp + 1.4, vz = fwd[2] * sp + P.vz * 0.6;
    spawnBottle(x, y, z, vx, vy, vz, null); emit('t', r2(x), r2(y), r2(z), r2(vx), r2(vy), r2(vz));
  }
  // owner: null for my own fire, otherwise the opponent who threw it
  function startFire(x, y, z, owner) {
    if (FIRES.length >= 8) dropFire(FIRES[0]);
    const glow = flameSprite(MW.radius * 3.2); glow.material.color.setRGB(1.0, 0.42, 0.1); glow.material.opacity = 0; glow.position.set(x, y + 0.55, z); scene.add(glow);
    FIRES.push({ x, y, z, owner, t: MW.burn, tick: 0.05, n: 0, glow });
    Snd.smash(distTo(x, y, z), panOf(x, z));
    FX.puff(x, y + 0.2, z, 0, 1, 0, 26, 1.0, 0.6, 0.2, 5, 9, 0.5); FX.puff(x, y + 0.1, z, 0, 0.6, 0, 14, 0.2, 0.42, 0.24, 4, 12, 0.6);
  }
  function dropFire(f) { scene.remove(f.glow); f.glow.material.dispose(); const i = FIRES.indexOf(f); if (i >= 0) FIRES.splice(i, 1); }
  function clearMolotov() { while (MOL.length) dropBottle(MOL[0]); while (FIRES.length) dropFire(FIRES[0]); FLAME.clear(); Snd.fire(0); U.dynCol.value[3].set(0, 0, 0); G.fireK = 0; }
  function molotovUpdate(dt) {
    for (let i = MOL.length - 1; i >= 0; i--) {
      const m = MOL[i]; m.t += dt; m.vy -= 15 * dt;
      const dx = m.vx * dt, dy = m.vy * dt, dz = m.vz * dt, len = Math.hypot(dx, dy, dz) || 1e-6;
      const hit = G.world.ray(m.x, m.y, m.z, dx / len || 1e-9, dy / len || 1e-9, dz / len || 1e-9, len + 0.1);
      let k = 1, done = false; if (hit > 0) { k = Math.max(0, hit - 0.06) / len; done = true; }
      m.x += dx * k; m.y += dy * k; m.z += dz * k;
      if (!done && !m.owner) for (const o of ENE) { const e = o.e; if (e.alive && Math.hypot(e.x - m.x, e.z - m.z) < 0.45 && m.y > e.y && m.y < e.y + 1.8) done = true; }
      if (m.t > 6 || m.y < -6) done = true;
      m.g.position.set(m.x, m.y, m.z); m.g.rotation.x += dt * 11; m.g.rotation.z += dt * 4;
      if (done) {
        if (!m.owner) {   // my bottle: I decide where the fire is and tell everyone
          const top = G.world.topUnder(m.x - 0.25, m.z - 0.25, m.x + 0.25, m.z + 0.25, m.y - 8, m.y + 0.3), fy = top > -Infinity ? top : m.y;
          startFire(m.x, fy, m.z, null); emit('f', r2(m.x), r2(fy), r2(m.z));
        }
        dropBottle(m);
      }
    }
    let near = 0, best = 1e9, lx = 0, ly = -99, lz = 0; const R = MW.radius;
    for (let i = FIRES.length - 1; i >= 0; i--) {
      const f = FIRES[i]; f.t -= dt; if (f.t <= 0) { dropFire(f); continue; }
      const k = Math.min(1, f.t / 1.2) * Math.min(1, (MW.burn - f.t) / 0.2 + 0.2);
      f.n += dt * 95 * k; f.glow.material.opacity = k * (0.34 + 0.08 * Math.sin(G.time * 19 + f.x));
      while (f.n >= 1) { f.n--; const a = Math.random() * 6.283, r = R * Math.pow(Math.random(), 0.72) * 0.95; FLAME.spawn(f.x + Math.cos(a) * r, f.y + 0.06, f.z + Math.sin(a) * r, 1 - r / R); }
      if (Math.random() < dt * 7) FX.puff(f.x + (Math.random() - 0.5) * R, f.y + 0.4, f.z + (Math.random() - 0.5) * R, 0, 1.3, 0, 1, 1.0, 0.55, 0.15, 2.2, -1.6, 0.9);   // embers
      f.tick -= dt;
      if (f.tick <= 0 && !f.owner) {    // whoever threw it deals the damage, the same way bullets work
        f.tick += MW.tick; const inF = e => e.alive && Math.hypot(e.x - f.x, e.z - f.z) < R && e.y > f.y - 1.3 && e.y < f.y + 1.9;
        for (const o of ENE) if (inF(o.e)) hitEnemy(MW.dmg, false, MOLOTOV, o);
        if (inF(P)) damageMe(MW.dmg, false, MOLOTOV, f.x, f.z, null, true);
      }
      const d = distTo(f.x, f.y, f.z); if (d < best) { best = d; lx = f.x; ly = f.y + 0.7; lz = f.z; near = k; }
    }
    const fl = near * (0.8 + 0.2 * Math.sin(G.time * 23) + 0.14 * Math.sin(G.time * 37.7));
    U.dynPos.value[3].set(lx, ly, lz, 10.5); U.dynCol.value[3].set(1.3 * fl, 0.56 * fl, 0.16 * fl);
    G.fireK = near > 0 ? near / (1 + best * 0.45) : 0; Snd.fire(near > 0 ? near / (1 + best * 0.13) : 0);
  }
  function weaponUpdate(dt) {
    const wi = curW(), W = WEAPONS[wi], now = G.time;
    P.kickP *= Math.exp(-dt * 7); P.vmKick *= Math.exp(-dt * 15);
    if (P.equipT > 0) P.equipT -= dt;
    if (P.boltT > 0) {
      const a = BOLT - P.boltT; P.boltT -= dt; const b = BOLT - P.boltT;
      // timed so each clack lands when the bolt handle reaches the end of its travel
      if (crossed(a, b, BOLT * 0.12)) Snd.mech('boltUp', 0.9); if (crossed(a, b, BOLT * 0.41)) { Snd.mech('boltBack', 0.9); Snd.casing(false, 0.45); }
      if (crossed(a, b, BOLT * 0.68)) Snd.mech('boltFwd', 0.9); if (crossed(a, b, BOLT * 0.93)) Snd.mech('boltDown', 0.9);
    }
    const can = P.alive && !G.ended && G.locked;
    P.ads = can && I.ads && !W.melee && !W.thrown && P.reloadT < 0 && P.equipT <= 0;
    P.adsT = (W.melee || W.thrown) ? 0 : clamp(P.adsT + (P.ads ? dt / W.adsT : -dt / (W.adsT * 0.7)), 0, 1);
    if (!can) { I.firePressed = -1; I.reload = false; return; }
    if (W.thrown) {
      if (P.throwT >= 0) {
        const a = P.throwT; P.throwT += dt; if (crossed(a, P.throwT, 0.22)) throwMolotov();
        if (P.throwT > 0.5) { P.throwT = -1; switchSlot(P.lastSlot === 3 ? 0 : P.lastSlot); }
      } else if (I.fire && P.equipT <= 0 && P.ammo[MOLOTOV] > 0) { P.throwT = 0; P.lastFire = now; Snd.whoosh(); }
      I.reload = false; I.firePressed = -1; return;
    }
    if (W.melee) {
      if (P.swingT >= 0) { const a = P.swingT; P.swingT += dt; if (crossed(a, P.swingT, 0.11)) meleeHit(); if (P.swingT > W.rate) P.swingT = -1; }
      else if (I.fire && P.equipT <= 0) { P.swingT = 0; P.lastFire = now; Snd.shot('knife', 0, 0); emit('m'); }
      I.reload = false; return;
    }
    const edge = I.firePressed >= 0 && now - I.firePressed < 0.15, want = W.auto ? I.fire : edge;
    if (P.reloadT >= 0) {
      const a = P.reloadT; P.reloadT += dt;
      if (W.shell) {
        if (want && P.ammo[wi] > 0 && P.reloadT > 0.15) P.reloadT = -1;
        else if (P.reloadT >= W.reload + W.shell) { P.ammo[wi]++; Snd.mech('shell', 0.9); P.reloadT = W.reload; if (P.ammo[wi] >= W.mag) { P.reloadT = -1; Snd.mech('slide', 0.9, 0, 0.22); } }
      } else {
        for (const r of RELOAD_SND[W.id] || RELOAD_SND.ak) if (crossed(a, P.reloadT, W.reload * r[0])) Snd.mech(r[1], 0.9);
        if (P.reloadT >= W.reload) { P.ammo[wi] = W.mag; P.reloadT = -1; }
      }
    }
    if (P.reloadT < 0 && P.equipT <= 0 && P.boltT <= 0 && now >= P.nextFire) {
      if (want) {
        if (P.ammo[wi] > 0) { fireGun(wi, W); I.firePressed = -1; }
        else { if (edge) { Snd.mech('dry', 0.7); I.firePressed = -1; } startReload(); }
      } else if ((I.reload || P.ammo[wi] === 0) && P.ammo[wi] < W.mag) startReload();
    }
    I.reload = false;
  }

  /* ---------------- damage, death, respawn ---------------- */
  function feed(txt) { G.feed.push({ txt, t: G.time }); if (G.feed.length > 5) G.feed.shift(); G.feedDirty = true; }
  const STREAKS = ['', '', 'DOUBLE KILL', 'TRIPLE KILL', 'QUAD KILL', 'RAMPAGE', 'UNSTOPPABLE', 'GODLIKE'];
  const streakName = n => STREAKS[Math.min(n, STREAKS.length - 1)];
  const gunTag = (wi, head) => '  [' + WEAPONS[wi].name + (head ? ' · HEAD' : '') + ']  ';
  function onKill(wi, head, o) {
    G.kills++; feed(myName() + gunTag(wi, head) + (o ? o.name : 'ENEMY')); Snd.kill(); G.killT = 1.2;
    G.streak++; if (o) o.streak = 0;
    if (G.streak >= 2) {   // kills in a row without dying
      const el = $('streak'); el.textContent = streakName(G.streak) + (G.streak > 7 ? '  ×' + G.streak : ''); el.style.opacity = '1';
      el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); G.streakT = 2; G.killT = 0; Snd.streak(G.streak);
      feed(myName() + ' · ' + streakName(G.streak));
    }
  }
  // from: the opponent who dealt the damage
  function damageMe(dmg, head, wi, sx, sz, from, self) {
    if (!P.alive || G.ended) return;
    P.hp -= dmg; P.lastDmg = G.time; G.hurt = Math.min(1, G.hurt + dmg / 55); G.shake = Math.max(G.shake, 0.35); Snd.hurt();
    G.dmgT = 1; G.dmgA = Math.atan2(-(sx - P.x), -(sz - P.z)) - P.yaw;
    if (P.hp <= 0) {
      P.hp = 0; P.alive = false; P.deaths++; G.respawnT = 2.2; P.reloadT = -1; P.adsT = 0; P.swingT = -1; P.throwT = -1; G.streak = 0;
      const who = from ? from.name : 'ENEMY';
      feed(self ? myName() + ' BURNED' : who + gunTag(wi, head) + myName()); emit('k', wi, head ? 1 : 0, from ? from.id : '');
      if (from) { from.streak++; if (from.bot) from.kills++; if (from.streak >= 2) feed(who + ' · ' + streakName(from.streak)); }
    }
  }
  // avoid: entities to spawn away from
  function pickSpawn(side, avoid) {
    let best = G.world.spawns[0], bs = -1e9;
    for (const s of G.world.spawns) {
      if (side != null && s.side !== side) continue;
      let sc = Math.random() * 5;
      if (avoid && avoid.length) {
        let dmin = 1e9, seen = false;
        for (const a of avoid) { dmin = Math.min(dmin, Math.hypot(s.p[0] - a.x, s.p[2] - a.z)); if (!G.world.blocked(s.p[0], s.p[1] + 1.5, s.p[2], a.x, a.y + 1.4, a.z)) seen = true; }
        sc += dmin - (seen ? 14 : 0);
      }
      if (sc > bs) { bs = sc; best = s; }
    }
    return best;
  }
  // opening positions: players alternate ends of the map in join order
  function startSpawn(i) { const list = G.world.spawns.filter(s => s.side === (i & 1)); return list[(i >> 1) % list.length] || G.world.spawns[0]; }
  function placeEnt(e, s) { e.x = s.p[0]; e.y = s.p[1] + 0.02; e.z = s.p[2]; e.vx = e.vy = e.vz = 0; e.yaw = s.yaw; e.pitch = 0; e.crouch = false; e.slideT = 0; e.h = PH.hS; e.hp = 100; e.alive = true; e.onGround = false; }
  function spawnMe(sp) {
    placeEnt(P, sp || pickSpawn(null, ENE.filter(o => o.e.alive).map(o => o.e)));
    P.cls = G.nextCls; P.slot = 0; P.lastSlot = 2; P.throwT = -1; P.wspd = WEAPONS[P.cls].spd; P.eye = PH.eS; P.stepUp = 0;
    for (let i = 0; i < WEAPONS.length; i++) P.ammo[i] = WEAPONS[i].mag || 0;
    P.reloadT = -1; P.adsT = 0; P.equipT = 0.3; P.boltT = 0; P.kickP = 0; P.swingT = -1; P.nextFire = 0; P.lastDmg = -9;
    G.respawnT = 0; G.hurt = 0; G.deadK = 0; I.firePressed = -1;
  }
  function pickClass(i) { G.nextCls = i; S.cls = i; saveS(); Snd.ui(); syncClassUI(); }

  /* ---------------- bot ---------------- */
  const Bot = {
    path: null, pathT: 0, strafe: 1, strafeT: 0, react: 0, seen: null, ammo: 0, reloadT: 0, nextFire: 0, err: [0, 0], errT: 0, respawnT: 0, stuck: 0, aimYaw: 0, aimPitch: 0,
    inp: { mx: 0, mz: 0, yaw: 0, jump: false, sprint: false, crouchHeld: false, crouchPressed: false, adsMul: 1 },
    spawn() {
      placeEnt(E, pickSpawn(P.alive ? null : 1, P.alive ? [P] : null));
      E.w = (Math.random() * 4) | 0; E.wspd = WEAPONS[E.w].spd; this.ammo = WEAPONS[E.w].mag; this.reloadT = 0; this.react = 0; this.seen = null; this.path = null; this.aimYaw = E.yaw; this.aimPitch = 0;
    },
    damage(dmg, head, wi) {
      if (!E.alive) return;
      E.hp -= dmg; this.seen = [P.x, P.z]; this.react = Math.max(this.react, DIFF[S.diff].react * 0.5);
      if (E.hp <= 0) { E.hp = 0; E.alive = false; E.deaths++; this.respawnT = 2.4; onKill(wi, head, G.botO); }
    },
    shoot(W, D) {
      this.ammo--; this.nextFire = G.time + 60 / W.rpm * (W.auto ? 1 : 1.25 + Math.random() * 0.4);
      const ex = E.x, ey = E.y + (E.crouch ? PH.eC : PH.eS), ez = E.z; dirFrom(E.yaw, E.pitch, fwd);
      let dmg = 0, head = false, hx = 0, hy = 0, hz = 0;
      for (let i = 0; i < W.pel; i++) {
        spreadDir(fwd, (W.bolt ? 0.3 : W.hip * 0.55 + 0.4) * DEG, dir);
        const tw = G.world.ray(ex, ey, ez, dir[0], dir[1], dir[2], 250), tp = P.alive ? rayEnt(ex, ey, ez, dir[0], dir[1], dir[2], P) : -1;
        let t = 90;
        if (tp > 0 && (tw < 0 || tp < tw)) { t = tp; dmg += W.dmg * partMul(W, hitPart) * falloff(W, tp) * D.dmg; if (hitPart === 2) head = true; }
        else if (tw > 0) { t = tw; impact(ex + dir[0] * t, ey + dir[1] * t, ez + dir[2] * t, G.world.rn); }
        if (i === 0) { hx = ex + dir[0] * t; hy = ey + dir[1] * t; hz = ez + dir[2] * t; }
        if (i < 3) FX.tracer(ex + fwd[0] * 0.6, ey - 0.12, ez + fwd[2] * 0.6, ex + dir[0] * t, ey + dir[1] * t, ez + dir[2] * t, 1.0, 0.7, 0.4);
      }
      remoteFlash(W, ex, ey, ez);
      if (dmg > 0) damageMe(Math.round(dmg), head, E.w, E.x, E.z, G.botO);
      if (this.ammo <= 0) this.reloadT = W.reload + (W.shell ? W.shell * W.mag : 0);
    },
    update(dt) {
      if (!E.alive) { this.respawnT -= dt; if (this.respawnT <= 0 && !G.ended) this.spawn(); return; }
      const W = WEAPONS[E.w], D = DIFF[S.diff], inp = this.inp, wd = G.world;
      const ex = E.x, ey = E.y + PH.eS, ez = E.z, tx = P.x - ex, ty = P.y + P.eye - 0.25 - ey, tz = P.z - ez, dist = Math.hypot(tx, ty, tz);
      const see = P.alive && !G.ended && dist < 70 && !wd.blocked(ex, ey, ez, P.x, P.y + P.eye - 0.1, P.z);
      if (see) { this.seen = [P.x, P.z]; this.react += dt; } else this.react = Math.max(0, this.react - dt * 1.5);
      inp.mx = 0; inp.mz = 0; inp.jump = false; inp.sprint = false;
      let wantYaw = this.aimYaw, wantPitch = 0;
      if (see) {
        this.errT -= dt; if (this.errT <= 0) { this.errT = 0.2 + Math.random() * 0.35; this.err[0] = (Math.random() + Math.random() - 1) * D.err; this.err[1] = (Math.random() + Math.random() - 1) * D.err * 0.6; }
        wantYaw = Math.atan2(-tx, -tz) + this.err[0]; wantPitch = Math.atan2(ty, Math.hypot(tx, tz)) + this.err[1];
        this.strafeT -= dt; if (this.strafeT <= 0) { this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeT = 0.45 + Math.random() * 0.9; }
        inp.mx = this.strafe; if (dist > W.pref + 2.5) { inp.mz = 1; inp.sprint = dist > W.pref + 8; } else if (dist < W.pref - 2.5) inp.mz = -1;
      } else {
        if (this.seen && Math.hypot(this.seen[0] - E.x, this.seen[1] - E.z) < 1.8) { this.seen = null; this.pathT = 0; }   // checked the last known spot
        const goal = this.seen || [P.x, P.z];
        this.pathT -= dt; if (this.pathT <= 0 || !this.path) { this.path = wd.path(E.x, E.z, goal[0], goal[1]); this.pathT = 0.35; }
        let node = this.path[0] || goal;
        if (this.path.length > 1 && Math.hypot(node[0] - E.x, node[1] - E.z) < 0.7) { this.path.shift(); node = this.path[0]; }
        const nx = node[0] - E.x, nz = node[1] - E.z;
        if (Math.hypot(nx, nz) > 0.3) { wantYaw = Math.atan2(-nx, -nz); inp.mz = 1; inp.sprint = true; }
      }
      let dy = wantYaw - this.aimYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const maxT = D.turn * dt; this.aimYaw += clamp(dy, -maxT, maxT); this.aimPitch += clamp(wantPitch - this.aimPitch, -maxT, maxT);
      E.yaw = this.aimYaw; E.pitch = this.aimPitch; inp.yaw = E.yaw;
      const moving = inp.mx !== 0 || inp.mz !== 0, x0 = E.x, z0 = E.z;
      think(E, inp, dt * 0.5, false); think(E, inp, dt * 0.5, false);
      const sp = Math.hypot(E.x - x0, E.z - z0) / dt; E.moveSpeed = lerp(E.moveSpeed, sp, 0.2);
      if (moving && sp < 0.6) { this.stuck += dt; if (this.stuck > 0.35) { inp.jump = true; this.strafe = -this.strafe; this.stuck = 0; this.pathT = 0; think(E, inp, 0.001, false); } } else this.stuck = 0;
      if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) this.ammo = W.mag; }
      else if (see && this.react >= D.react && G.time >= this.nextFire) {
        dirFrom(E.yaw, E.pitch, fwd); const dot = (fwd[0] * tx + fwd[1] * ty + fwd[2] * tz) / dist;
        if (dot > (W.bolt ? 0.9992 : W.pel > 1 ? 0.985 : 0.994) && dist < (W.pel > 1 ? 22 : 200)) this.shoot(W, D);
      }
    }
  };
  function remoteFlash(W, x, y, z) {
    const d = distTo(x, y, z); Snd.shot(W.id, d, panOf(x, z)); G.flash1 = 0.05; U.dynPos.value[1].set(x, y, z, 9);
  }

  /* ---------------- netcode ---------------- */
  const num = (v, a, b, d) => (typeof v === 'number' && isFinite(v)) ? clamp(v, a, b) : d;
  const idLess = (a, b) => { const x = +a, y = +b; return (isFinite(x) && isFinite(y)) ? x < y : String(a) < String(b); };
  const byId = id => ENE.find(o => sameId(o.id, id)) || null;
  // the player with the lowest id runs the match: picks the map and starts each round
  const isHost = () => Net.myId != null && ENE.length > 0 && ENE.every(o => idLess(Net.myId, o.id));
  function hostEnemy() { let h = null; for (const o of ENE) if (!h || idLess(o.id, h.id)) h = o; return (h && (Net.myId == null || idLess(h.id, Net.myId))) ? h : null; }
  function standings() {
    const r = [{ name: myName(), kills: G.kills, me: true }]; for (const o of ENE) r.push({ name: o.name, kills: o.kills, me: false });
    return r.sort((a, b) => b.kills - a.kills || (a.me ? -1 : 1));
  }
  function resetMatch() {
    G.kills = 0; P.deaths = 0; E.deaths = 0; for (const o of ENE) { o.kills = 0; o.streak = 0; }
    G.ended = false; $('end').style.display = 'none'; G.feed.length = 0; G.feedDirty = true; G.streak = 0; clearMolotov();
    const ids = ENE.filter(o => !o.bot).map(o => String(o.id)).concat(String(Net.myId)).sort((a, b) => idLess(a, b) ? -1 : 1);
    // numeric ids give a seat straight away; otherwise fall back to join order among the players seen so far
    const nid = +Net.myId, seat = (G.mode !== 'bot' && isFinite(nid) && nid >= 1) ? nid - 1 : Math.max(0, ids.indexOf(String(Net.myId)));
    spawnMe(startSpawn(seat)); say('ROUND START', 'First to ' + LIMIT + ' kills');
  }
  function newEpoch(map) { G.epoch = Date.now(); if (map != null && map !== G.mapIdx) loadMap(map); resetMatch(); }
  function onOppEvent(o, ev, sn) {
    const ty = ev[1], e = o.e;
    if (ty === 's') {
      let w = num(ev[2], 0, WEAPONS.length - 1, 0) | 0; if (WEAPONS[w].melee || WEAPONS[w].thrown) w = 0; const hx = num(ev[3], -80, 80, 0), hy = num(ev[4], -10, 40, 0), hz = num(ev[5], -80, 80, 0), ey = e.y + 1.45;
      FX.tracer(e.x, ey, e.z, hx, hy, hz, 1.0, 0.7, 0.4); remoteFlash(WEAPONS[w], e.x, ey, e.z);
    } else if (ty === 'h') { if (sn.ep === G.epoch && sameId(ev[5], Net.myId)) damageMe(num(ev[2], 0, 200, 0), !!ev[3], num(ev[4], 0, WEAPONS.length - 1, 0) | 0, e.x, e.z, o); }
    else if (ty === 'k') {     // this player died; ev[4] says who got the kill
      const wi = num(ev[2], 0, WEAPONS.length - 1, 0) | 0, head = !!ev[3];
      if (sameId(ev[4], Net.myId)) onKill(wi, head, o);
      else { const K = byId(ev[4]); if (K) { K.streak++; feed(K.name + gunTag(wi, head) + o.name); if (K.streak >= 2) feed(K.name + ' · ' + streakName(K.streak)); } else if (wi === MOLOTOV) feed(o.name + ' BURNED'); }
      o.streak = 0;
    } else if (ty === 'm') Snd.shot('knife', distTo(e.x, e.y, e.z), panOf(e.x, e.z));
    else if (ty === 't') {      // a bottle in the air; its fire arrives separately when it lands
      if (MOL.filter(m => m.owner === o).length < 2) spawnBottle(num(ev[2], -80, 80, 0), num(ev[3], -5, 40, 0), num(ev[4], -80, 80, 0), num(ev[5], -30, 30, 0), num(ev[6], -30, 30, 0), num(ev[7], -30, 30, 0), o);
    } else if (ty === 'f') {
      for (const m of MOL.slice()) if (m.owner === o) dropBottle(m);
      if (sn.ep === G.epoch && FIRES.filter(f => f.owner === o).length < 2) startFire(num(ev[2], -80, 80, 0), num(ev[3], -5, 40, 0), num(ev[4], -80, 80, 0), o);
    }
  }
  function onOppState(o, s, t) {
    const p = Array.isArray(s.p) ? s.p : [], a = Array.isArray(s.a) ? s.a : [];
    const sn = { t, x: num(p[0], -80, 80, 0), y: num(p[1], -5, 40, 0), z: num(p[2], -80, 80, 0), yaw: num(a[0], -10, 10, 0), pitch: num(a[1], -1.6, 1.6, 0),
      f: num(s.f, 0, 255, 0) | 0, w: num(s.w, 0, WEAPONS.length - 1, 0) | 0, hp: num(s.hp, 0, 100, 0), k: num(s.k, 0, 99, 0) | 0, ep: num(s.ep, 0, 1e15, 0), mp: num(s.mp, 0, 3, 0) | 0 };
    o.name = (typeof s.n === 'string' && s.n.trim()) ? s.n.trim().slice(0, 12).toUpperCase() : 'ENEMY';
    o.snaps.push(sn); if (o.snaps.length > 30) o.snaps.shift();
    if (window.PANELKA_BUILD && s.b !== window.PANELKA_BUILD && !o.warned) { o.warned = 1; feed(o.name + ' IS ON A DIFFERENT BUILD · BOTH REFRESH'); }
    if (o === hostEnemy() && sn.ep && sn.ep !== G.epoch) { G.epoch = sn.ep; if (sn.mp !== G.mapIdx) loadMap(sn.mp); resetMatch(); }
    o.kills = sn.ep === G.epoch ? sn.k : 0;
    if (Array.isArray(s.ev)) {
      const first = o.lastEv < 0; let mx = Math.max(0, o.lastEv);
      for (const ev of s.ev) { if (!Array.isArray(ev)) continue; const id = num(ev[0], 0, 1e12, 0); if (id <= o.lastEv) continue; if (id > mx) mx = id; if (!first) onOppEvent(o, ev, sn); }
      o.lastEv = mx;
    } else if (o.lastEv < 0) o.lastEv = 0;
  }
  function netUpdate(dt) {
    const nowMs = performance.now(), want = [];
    for (const [id, p] of Net.peers) {
      const s = p.s; if (!s || s.v !== 1 || s.in !== 1 || s.rc !== G.rc) continue;
      if (Net.kind !== 'room' && nowMs - p.t > 4000) continue;
      want.push([String(id), p]);
    }
    want.sort((a, b) => idLess(a[0], b[0]) ? -1 : 1); if (want.length > 3) want.length = 3;
    for (const o of ENE.slice()) if (!want.some(w => w[0] === String(o.id))) { feed(o.name + ' LEFT'); dropEnemy(o); }
    let joined = false;
    for (const [id, p] of want) {
      let o = byId(id), fresh = false; if (!o) { o = mkEnemy(id); fresh = joined = true; }
      if (p.s !== o.seen) { o.seen = p.s; onOppState(o, p.s, p.t); }
      if (fresh) feed(o.name + ' JOINED');
    }
    if (joined && isHost()) newEpoch(null);          // a new player resets the round for everyone
    if (!ENE.length && G.ended) { G.ended = false; $('end').style.display = 'none'; }
    const rT = nowMs - 110;
    for (const o of ENE) {
      const sn = o.snaps, n = sn.length, e = o.e; if (!n) continue;
      let a = sn[n - 1], b = a;
      for (let i = n - 1; i > 0; i--) if (sn[i - 1].t <= rT) { a = sn[i - 1]; b = sn[i]; break; }
      const k = b.t > a.t ? clamp((rT - a.t) / (b.t - a.t), 0, 1) : 1, x0 = e.x, z0 = e.z;
      e.x = lerp(a.x, b.x, k); e.y = lerp(a.y, b.y, k); e.z = lerp(a.z, b.z, k);
      let dy = b.yaw - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); e.yaw = a.yaw + dy * k; e.pitch = lerp(a.pitch, b.pitch, k);
      e.crouch = !!(b.f & 1); e.slideT = (b.f & 2) ? 1 : 0; e.alive = !!(b.f & 8) && b.ep === G.epoch; e.w = b.w; e.hp = b.hp;
      e.moveSpeed = lerp(e.moveSpeed, Math.hypot(e.x - x0, e.z - z0) / Math.max(dt, 0.001), 0.25);
    }
    G.sendT -= dt;
    if (G.sendT <= 0) {
      G.sendT = 1 / 30;
      while (G.evOut.length && (G.time - G.evOut[0].t > 1.3 || G.evOut.length > 12)) G.evOut.shift();
      Net.send({ v: 1, rc: G.rc, in: 1, n: myName().slice(0, 12), ep: G.epoch, mp: G.mapIdx, p: [r2(P.x), r2(P.y), r2(P.z)],
        a: [Math.round(Math.atan2(Math.sin(P.yaw), Math.cos(P.yaw)) * 1000) / 1000, Math.round(P.pitch * 1000) / 1000],
        f: (P.crouch ? 1 : 0) | (P.slideT > 0 ? 2 : 0) | (P.adsT > 0.5 ? 4 : 0) | (P.alive ? 8 : 0), w: curW(), hp: Math.round(P.hp), d: P.deaths, k: G.kills, b: window.PANELKA_BUILD || 0, ev: G.evOut.map(e => e.d) });
    }
  }

  /* ---------------- maps and match flow ---------------- */
  function loadMap(i) {
    if (G.worldMesh) { scene.remove(G.worldMesh); G.worldMesh.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    if (G.halos) { scene.remove(G.halos); G.halos.traverse(o => { if (o.material) o.material.dispose(); }); }
    const def = Maps.LIST[i], W = G.world = new Maps.World(def); G.mapIdx = i;
    G.worldMesh = W.buildMesh(worldMat); scene.add(G.worldMesh);
    G.halos = new THREE.Group(); G.flickHalo = null;
    for (const L of W.lights) {
      if (L.fx === 'none' || (L.i <= 0 && !L.flicker)) continue;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: new THREE.Color(L.c[0], L.c[1], L.c[2]), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
      const sc = 1.5 + (L.i || 0.6) * 1.7; s.position.set(L.p[0], L.p[1] + 0.1, L.p[2]); s.scale.set(sc, sc, 1); G.halos.add(s);
      if (L.flicker) G.flickHalo = s;
    }
    scene.add(G.halos);
    U.fogCol.value.setRGB(def.fog[0][0], def.fog[0][1], def.fog[0][2]); U.fogNear.value = def.fog[1]; U.fogFar.value = def.fog[2];
    skyMat.uniforms.top.value.set(...def.sky[0]); skyMat.uniforms.hor.value.set(...def.sky[1]);
    FX.snow.visible = !!def.snow; FX.clear(); clearMolotov(); U.dynPos.value[2].set(0, -99, 0, 0.01);
    $('mapn').textContent = def.name + ' · ' + def.en + ' · first to ' + LIMIT;
    if (Snd.ctx) Snd.ambient(!!def.indoor);
  }
  function say(msg, sub) { G.msg = msg; G.msgSub = sub || ''; G.msgT = 2.2; }
  function startMatch(mode, code, joining) {
    Snd.init(); Snd.setVol(S.vol);
    G.mode = mode; G.state = 'play'; G.ended = false; G.feed.length = 0; G.feedDirty = true; G.evOut.length = 0;
    while (ENE.length) dropEnemy(ENE[0]); tintN = 0; G.botO = null; G.kills = 0; P.deaths = 0;
    G.nextCls = S.cls; G.streak = 0; clearMolotov();
    if (G.mapIdx !== S.map) loadMap(S.map); else { FX.clear(); Snd.ambient(!!Maps.LIST[S.map].indoor); }
    if (mode === 'bot') { const b = mkEnemy('bot'); b.bot = true; b.name = 'BOT'; E = b.e; G.botO = b; G.epoch = 1; spawnMe(startSpawn(0)); Bot.spawn(); say('ROUND START', 'First to ' + LIMIT + ' kills'); }
    else { G.epoch = 0; G.rc = mode === 'lan' ? 'lan' : (cleanRc(code) || genCode()); G.joining = !!joining; Net.start(mode, G.rc, G.joining); spawnMe(startSpawn(0)); }
    $('menu').style.display = 'none'; $('hud').style.display = 'block'; $('end').style.display = 'none';
    lock();
  }
  function quit() {
    if (G.mode !== 'bot') Net.stop();
    G.state = 'menu'; G.wantLock = false; P.alive = false; while (ENE.length) dropEnemy(ENE[0]); clearMolotov();
    try { if (document.pointerLockElement) document.exitPointerLock(); } catch (e) {}
    $('hud').style.display = 'none'; $('pause').style.display = 'none'; $('end').style.display = 'none'; $('menu').style.display = 'flex';
    postMat.uniforms.scope.value = 0; postMat.uniforms.hurt.value = 0; postMat.uniforms.dead.value = 0;
  }
  function matchLogic(dt) {
    if (!P.alive && !G.ended) { G.respawnT -= dt; if (G.respawnT <= 0) spawnMe(); }
    if (P.alive && G.time - P.lastDmg > 4 && P.hp < 100) P.hp = Math.min(100, P.hp + 38 * dt);
    const st = standings();
    if (!G.ended && ENE.length > 0 && G.epoch && st[0].kills >= LIMIT) {
      G.ended = true; G.endT = 8; const win = st[0].me;
      const t = $('endT'); t.textContent = win ? 'ПОБЕДА · VICTORY' : 'ПОРАЖЕНИЕ · DEFEAT'; t.className = win ? 'win' : 'lose';
      $('endS').textContent = st.map(r => r.name + ' ' + r.kills).join('   ·   '); $('end').style.display = 'flex';
      if (win) Snd.kill();
    }
    if (G.ended) {
      G.endT -= dt; const next = (G.mapIdx + 1) % Maps.LIST.length;
      $('endN').textContent = 'Next map: ' + Maps.LIST[next].name + ' in ' + Math.max(0, Math.ceil(G.endT));
      if (G.endT <= 0) {
        if (G.mode === 'bot') { loadMap(next); S.map = next; resetMatch(); Bot.spawn(); syncMenu(); }
        else if (isHost()) newEpoch(next);
        else G.endT = 0.5;
      }
    }
  }

  /* ---------------- view, viewmodel, HUD ---------------- */
  const vmL = [0.3, 0.3, 0.3], tmpL = [0, 0, 0];
  function updateView(dt) {
    const wi = curW(), W = WEAPONS[wi], hs = Math.hypot(P.vx, P.vz), a = ease(P.adsT);
    P.eye += (((P.crouch || P.slideT > 0) ? PH.eC : PH.eS) - P.eye) * Math.min(1, dt * 14);
    P.stepUp *= Math.exp(-dt * 14);
    if (P.landV > 0) { G.landK = Math.min(1, P.landV / 13); Snd.land(); P.landV = 0; }
    G.landK *= Math.exp(-dt * 9);
    G.deadK = P.alive ? 0 : Math.min(1, G.deadK + dt * 2.6);
    G.sprK += ((P.sprinting && P.onGround && P.reloadT < 0 ? 1 : 0) - G.sprK) * Math.min(1, dt * 12);
    G.slideK += ((P.slideT > 0 ? 1 : 0) - G.slideK) * Math.min(1, dt * 14);
    const bobK = (P.onGround && P.slideT <= 0 && P.alive) ? Math.min(hs / PH.sprint, 1.2) : 0;
    if (bobK > 0.05) G.bobT += dt * (3.2 + hs * 1.25);
    if (bobK > 0.3) { P.stepDist += hs * dt; if (P.stepDist > (P.sprinting ? 2.6 : 2.0) && !P.crouch) { P.stepDist = 0; Snd.step(0, 0); } }
    G.shake *= Math.exp(-dt * 12);
    const sh = G.shake * 0.02, ey = P.y + lerp(P.eye, 0.32, ease(G.deadK)) - P.stepUp + Math.sin(G.bobT * 2) * 0.024 * bobK * (1 - a * 0.8) - G.landK * 0.13;
    cam.position.set(P.x + (Math.random() - 0.5) * sh, ey + (Math.random() - 0.5) * sh, P.z);
    const side = (P.vx * Math.cos(P.yaw) - P.vz * Math.sin(P.yaw)) / PH.sprint;
    cam.rotation.set(P.pitch + P.kickP + (Math.random() - 0.5) * sh, P.yaw, -side * 0.028 - G.slideK * 0.055 + ease(G.deadK) * 0.9);
    G.hipFov += (S.fov + (P.sprinting ? 4 : 0) + (P.slideT > 0 ? 8 : 0) - G.hipFov) * Math.min(1, dt * 9);
    const fov = lerp(G.hipFov, W.melee ? G.hipFov : W.adsFov, a);
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    G.sensK = Math.tan(fov * DEG / 2) / Math.tan(S.fov * DEG / 2);

    // lights that follow the action
    G.flashT -= dt; G.flash1 -= dt;
    const f0 = G.flashT > 0 ? 1.5 : 0, f1 = G.flash1 > 0 ? 1.5 : 0;
    U.dynCol.value[0].set(1.0 * f0, 0.72 * f0, 0.38 * f0); U.dynCol.value[1].set(1.0 * f1, 0.72 * f1, 0.38 * f1);
    const FL = G.world.flicker;
    if (FL) {
      const t = G.time, on = (Math.sin(t * 13) + Math.sin(t * 7.3) + Math.sin(t * 31)) > -0.6 ? 1 : 0.08, k = FL.flicker * on * 0.7;
      U.dynPos.value[2].set(FL.p[0], FL.p[1] - 0.2, FL.p[2], FL.r); U.dynCol.value[2].set(FL.c[0] * k, FL.c[1] * k, FL.c[2] * k);
      if (G.flickHalo) G.flickHalo.material.opacity = 0.5 * on;
    } else U.dynCol.value[2].set(0, 0, 0);
    G.world.lightAt(P.x, P.y + 1.3, P.z, tmpL);
    for (let i = 0; i < 3; i++) vmL[i] += (Math.max(tmpL[i], 0.1) + 0.05 - vmL[i]) * Math.min(1, dt * 8);
    const fk = G.fireK || 0;
    vmMat.uniforms.uLight.value.set(vmL[0] + f0 * 0.5 + fk * 0.55, vmL[1] + f0 * 0.38 + fk * 0.24, vmL[2] + f0 * 0.2 + fk * 0.06);

    // viewmodel
    for (let i = 0; i < VM.length; i++) VM[i].g.visible = i === wi && !(W.thrown && (P.ammo[MOLOTOV] <= 0 || P.throwT > 0.22));
    const noGun = W.melee || W.thrown;
    const v = VM[wi], k = 1 - a * 0.9;
    G.swx += (clamp(-G.mdx * 0.0007, -0.022, 0.022) - G.swx) * Math.min(1, dt * 9); G.swy += (clamp(G.mdy * 0.0007, -0.022, 0.022) - G.swy) * Math.min(1, dt * 9);
    G.mdx = 0; G.mdy = 0;
    let x = lerp(W.vHip[0], W.vAds[0], a), y = lerp(W.vHip[1], W.vAds[1], a), z = lerp(W.vHip[2], W.vAds[2], a), rx = 0, ry = noGun ? 0 : 0.07 * (1 - a), rz = 0;
    x += Math.cos(G.bobT) * 0.007 * bobK * k + G.swx * k; y += -Math.abs(Math.sin(G.bobT)) * 0.009 * bobK * k + G.swy * k - G.landK * 0.02; rz += -G.swx * 2.5 * k - side * 0.03 * k;
    z += P.vmKick * (W.bolt ? 0.07 : W.pel > 1 ? 0.06 : 0.03); rx += P.vmKick * (W.pel > 1 || W.bolt ? 0.1 : 0.04);
    const sp = G.sprK * (1 - a); x -= 0.04 * sp; y -= 0.03 * sp; ry += 0.55 * sp; rx -= 0.16 * sp; rz += 0.1 * sp;
    rz += 0.2 * G.slideK * k; y -= 0.02 * G.slideK * k;
    const eq = clamp(P.equipT / 0.3, 0, 1); y -= 0.3 * eq * eq; rx -= 0.7 * eq;
    if (v.mag) { v.mag.position.set(0, 0, 0); if (v.larm) v.larm.position.set(0, 0, 0); }
    if (v.bolt) { v.bolt.position.z = 0; v.bolt.rotation.z = 0; }
    if (v.slide) v.slide.position.z = P.vmKick * 0.036 + ((P.ammo[wi] === 0 && (P.reloadT < 0 || P.reloadT < W.reload * 0.86)) ? 0.032 : 0);
    if (W.thrown) { const s = 0.1 + Math.random() * 0.03; vmFlame.scale.set(s, s * 1.25, 1); if (P.throwT >= 0) { const q = Math.min(1, P.throwT / 0.22); y += 0.07 * q; z += 0.12 * q; rx += 0.6 * q; x += 0.03 * q; } }
    if (v.flash) v.flash.visible = G.flashT > 0;
    if (P.reloadT >= 0 && !noGun) {
      if (W.shell) {
        const inK = Math.min(1, P.reloadT / 0.3), ph = P.reloadT > W.reload ? (P.reloadT - W.reload) / W.shell : 0;
        rz -= 0.55 * inK; y -= 0.035 * inK; x -= 0.02 * inK; y += Math.sin(Math.PI * ph) * 0.014;
      } else {
        const r = P.reloadT / W.reload, dip = Math.sin(Math.PI * clamp(r, 0, 1));
        y -= 0.06 * dip; rx += 0.3 * dip; rz -= 0.32 * dip; x -= 0.015 * dip;
        if (v.mag) {
          const m = r < 0.2 ? 0 : r < 0.42 ? (r - 0.2) / 0.22 : r < 0.55 ? 1 : r < 0.78 ? 1 - (r - 0.55) / 0.23 : 0;
          v.mag.position.set(0, -m * 0.3, m * 0.04); if (v.larm) v.larm.position.set(-m * 0.03, -m * 0.26, m * 0.14);
        }
        if (v.bolt) v.bolt.position.z = dip * 0.07;
      }
    } else if (v.bolt && P.boltT > 0) {
      const b = 1 - P.boltT / BOLT, lift = b < 0.18 ? b / 0.18 : b < 0.8 ? 1 : (1 - b) / 0.2, back = b < 0.22 ? 0 : b < 0.5 ? (b - 0.22) / 0.28 : b < 0.76 ? 1 - (b - 0.5) / 0.26 : 0;
      v.bolt.rotation.z = lift * 0.8; v.bolt.position.z = back * 0.075; rx += 0.04 * lift; rz += 0.14 * lift * k; y -= 0.012 * lift * k;
    }
    if (W.melee && P.swingT >= 0) { const q = Math.sin(Math.PI * Math.min(1, P.swingT / W.rate * 1.7)); x -= 0.3 * q; y += 0.03 * q; z -= 0.1 * q; ry += 1.0 * q; rz += 0.9 * q; rx -= 0.25 * q; }
    vmHolder.position.set(x, y, z); vmHolder.rotation.set(rx, ry, rz);
    const scoped = W.scope && P.adsT > 0.93 && P.alive;
    G.showVM = P.alive && !scoped;
    postMat.uniforms.scope.value = scoped ? 1 : 0;
    G.hurt = Math.max(0, G.hurt - dt * 1.1);
    postMat.uniforms.hurt.value = Math.min(1, G.hurt + (P.alive ? Math.max(0, (45 - P.hp) / 90) : 0.6));
    postMat.uniforms.dead.value = G.deadK;

    // enemy
    for (const o of ENE) {
      const e = o.e, m = o.model;
      m.root.position.set(e.x, e.y, e.z); m.root.rotation.y = e.yaw; Models.poseSoldier(m, e, dt);
      G.world.lightAt(e.x, e.y + 1.1, e.z, tmpL);
      for (let i = 0; i < 3; i++) o.L[i] += (Math.max(tmpL[i], 0.12) + 0.06 - o.L[i]) * Math.min(1, dt * 8);
      o.mat.uniforms.uLight.value.set(o.L[0], o.L[1], o.L[2]);
      if (e.alive && e.moveSpeed > 3.5 && e.slideT <= 0 && !e.crouch) { o.step += e.moveSpeed * dt; if (o.step > 2.4) { o.step = 0; const d = distTo(e.x, e.y, e.z); if (d < 22) Snd.step(d, panOf(e.x, e.z)); } }
    }
  }

  const setT = (el, v) => { if (el._v !== v) { el._v = v; el.textContent = v; } };
  const H = {};
  function updateHUD(dt) {
    const wi = curW(), W = WEAPONS[wi];
    setT(H.hpv, String(Math.ceil(P.hp)));
    setT(H.wname, W.name);
    setT(H.amv, W.melee ? '—' : String(P.ammo[wi])); setT(H.amr, (W.melee || W.thrown) ? '' : '/ ' + W.mag);
    const st = standings(), key = st.map(r => r.name + ':' + r.kills + (r.me ? '*' : '')).join('|');
    if (H.srow._v !== key) {
      H.srow._v = key; H.srow.innerHTML = '';
      for (const r of st) { const sp = document.createElement('span'), b = document.createElement('b'), sm = document.createElement('small'); if (r.me) sp.className = 'me'; b.textContent = r.kills; sm.textContent = r.name; sp.append(b, sm); H.srow.appendChild(sp); }
    }
    const sk = P.cls + ':' + P.slot + ':' + P.ammo[MOLOTOV];
    if (H.slots._v !== sk) {
      H.slots._v = sk; H.slots.innerHTML = '';
      [WEAPONS[P.cls].name, '1911', 'KARAMBIT', 'MOLOTOV'].forEach((nm, i) => {
        const el = document.createElement(i === P.slot ? 'b' : 'span'); el.textContent = (i + 1) + ' ' + nm; if (i === 3 && P.ammo[MOLOTOV] <= 0) el.className = 'used';
        if (i) H.slots.append(' · '); H.slots.appendChild(el);
      });
    }
    // crosshair
    const a = P.adsT, hs = Math.hypot(P.vx, P.vz);
    const noGun = W.melee || W.thrown;
    let spread = noGun ? 0.6 : lerp(W.hip, W.adsSp, a * 0.4) + W.move * Math.min(hs / 7, 1.3) + (P.onGround ? 0 : 1.5) + P.vmKick * 0.8;
    const gap = Math.max(3, Math.tan(spread * DEG) / Math.tan(cam.fov * DEG / 2) * innerHeight / 2);
    H.xh.style.setProperty('--g', gap.toFixed(1) + 'px');
    H.xh.style.opacity = (!P.alive || a > 0.45 || G.sprK > 0.6 && !noGun) ? (P.alive && a <= 0.45 ? '0.35' : '0') : '1';
    G.hmT = Math.max(0, G.hmT - dt); H.hm.style.opacity = G.hmT > 0 ? '1' : '0'; if (G.hmT > 0) H.hm.className = G.hmHead ? 'head' : '';
    G.dmgT = Math.max(0, G.dmgT - dt * 1.2); H.dmg.style.opacity = String(G.dmgT); if (G.dmgT > 0) H.dmg.style.transform = 'rotate(' + (-(G.dmgA) * 180 / Math.PI).toFixed(0) + 'deg)';
    // feed
    while (G.feed.length && G.time - G.feed[0].t > 6) { G.feed.shift(); G.feedDirty = true; }
    if (G.feedDirty) { G.feedDirty = false; H.feed.innerHTML = ''; for (const f of G.feed) { const d = document.createElement('div'); d.textContent = f.txt; H.feed.appendChild(d); } }
    // centre messages
    G.msgT -= dt; G.killT -= dt;
    if (G.streakT > 0) { G.streakT -= dt; if (G.streakT <= 0) $('streak').style.opacity = '0'; }
    let msg = '', sub = '', bar = false;
    const oldSeen = G.mode === 'p2p' && Net.p2pOld && performance.now() - Net.p2pOld < 20000;
    if (oldSeen && G.time - (G.oldT || -99) > 7) { G.oldT = G.time; feed('OLD PAGE PLAYER CANNOT JOIN · THEY MUST PRESS CTRL+SHIFT+R'); }
    if (G.ended) { }
    else if (!P.alive) { msg = 'ELIMINATED'; sub = 'Respawn in ' + Math.max(0, G.respawnT).toFixed(1) + ' · press 1 to 4 to change class'; bar = true; }
    else if (G.mode !== 'bot' && ENE.length === 0) { msg = 'WAITING FOR PLAYERS'; sub = 'Second player: open this same address on the network';
      if (G.mode !== 'lan') { msg = (G.joining ? 'JOINING ' : 'ROOM CODE  ') + G.rc.toUpperCase(); sub = G.joining ? 'Looking for the host of this room…' : 'Send this code to your friends. They type it next to Join.'; }
      if (G.mode === 'p2p') {
        const er = Net.p2pErr;
        if (er === 'room-full') sub = 'That room is full, four players max';
        else if (er === 'no-room') sub = 'No room with that code is open right now. Check the code with the host.';
        else if (er === 'old-host') sub = 'The host is on an old version. Host: refresh the page, then create a new room.';
        else if (er === 'blocked') sub = 'Cannot open a direct connection to the host. A firewall or network is blocking it.';
        else if (!Net.connected()) sub = er ? 'Cannot reach the matchmaking server (' + er + '), retrying' : 'Connecting…';
        if (oldSeen) sub = G.joining ? 'The host is on an old page. Host: press Ctrl+Shift+R, then make a new room.' : 'Someone is trying this code from an old page. They need to press Ctrl+Shift+R, then join again.';
      }
      if (G.mode === 'room') sub = (G.joining ? 'Looking for the host. ' : 'Send this code. ') + 'This Claude copy only reaches people inside this same Claude page, not the live link.';
    }
    else if (G.msgT > 0) { msg = G.msg; sub = G.msgSub; }
    else if (G.killT > 0) { msg = '+1'; }
    setT(H.msg, msg); setT(H.sub, sub);
    if (H.bar._on !== bar) { H.bar._on = bar; H.bar.style.display = bar ? 'block' : 'none'; }
    let ns = '';
    if (G.mode !== 'bot') ns = (Net.connected() ? 'LINK OK' : 'LINK DOWN') + ' · ' + (G.mode === 'lan' ? 'LAN' : 'ROOM ' + G.rc.toUpperCase() + (window.PANELKA_BUILD ? ' · BUILD ' + String(window.PANELKA_BUILD).slice(-5) : '')) + (ENE.length ? (isHost() ? ' · HOST' : ' · GUEST') + ' · ' + (ENE.length + 1) + ' PLAYERS' : '');
    setT(H.net, ns);
  }
  function syncClassUI() {
    document.querySelectorAll('#classbar span').forEach(e => e.classList.toggle('on', +e.dataset.i === G.nextCls));
    document.querySelectorAll('#pcls button').forEach(e => e.classList.toggle('on', +e.dataset.i === G.nextCls));
    document.querySelectorAll('#classes .card').forEach(e => e.classList.toggle('on', +e.dataset.i === S.cls));
  }

  /* ---------------- input ---------------- */
  function lock() {
    G.wantLock = true;
    if (G.test) { onLock(); return; }
    const fail = () => { if (!G.everLocked) { G.lockFails = (G.lockFails || 0) + 1; if (G.lockFails >= 2) G.noLock = true; } onLock(); };
    try {
      // raw input ignores the system pointer speed; the System setting keeps it, which suits trackpads and slow mice
      const p = S.raw ? canvas.requestPointerLock({ unadjustedMovement: true }) : canvas.requestPointerLock();
      if (p && p.catch) p.catch(() => { try { const q = canvas.requestPointerLock(); if (q && q.catch) q.catch(fail); } catch (e) { fail(); } });
    } catch (e) { try { canvas.requestPointerLock(); } catch (e2) { fail(); } }
  }
  function onLock() {
    const real = document.pointerLockElement === canvas; if (real) G.everLocked = true;
    G.locked = G.state === 'play' && (real || ((G.test || G.noLock) && G.wantLock));
    $('pause').style.display = (G.state === 'play' && !G.locked) ? 'flex' : 'none';
    if (!G.locked) { I.fire = false; I.ads = false; for (const k in keys) keys[k] = false; }
    $('pauseNote').textContent = G.noLock ? 'Mouse capture is blocked in this view, so aim by moving the mouse over the game. Press Esc to pause.' : 'The match keeps running. Click resume to grab the mouse again.';
  }
  document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement !== canvas) G.wantLock = false; onLock(); });
  document.addEventListener('pointerlockerror', () => { if (!G.everLocked) { G.lockFails = (G.lockFails || 0) + 1; if (G.lockFails >= 2) G.noLock = true; } onLock(); });
  addEventListener('keydown', e => {
    if (G.state !== 'play') return;
    const t = e.target && e.target.tagName; if (t === 'INPUT') return;
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code) >= 0) e.preventDefault();
    if (e.code === 'Escape' || e.code === 'KeyP') { if (G.locked) { G.wantLock = false; try { if (document.pointerLockElement) document.exitPointerLock(); } catch (er) {} onLock(); } return; }
    if (e.repeat || !G.locked) return;
    keys[e.code] = true;
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
      S.sens = clamp(Math.round(S.sens * (e.code === 'BracketRight' ? 1.12 : 1 / 1.12) * 100) / 100, 0.2, 10); saveS(); syncMenu();
      say('SENSITIVITY ' + S.sens.toFixed(2), '[ lower · ] higher'); G.msgT = 1.1; return;
    }
    if (e.code === 'KeyC') I.crouchPressed = true;
    else if (e.code === 'KeyR') I.reload = true;
    else if (e.code === 'KeyQ') switchSlot(P.lastSlot);
    else if (e.code === 'KeyG') switchSlot(3);
    else if (e.code.startsWith('Digit')) {
      const n = +e.code.slice(5);
      if (!P.alive) { if (n >= 1 && n <= 4) pickClass(n - 1); }
      else if (n >= 1 && n <= 4) switchSlot(n - 1);
    }
  });
  addEventListener('keyup', e => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; I.fire = false; I.ads = false; });
  canvas.addEventListener('mousedown', e => {
    if (G.state !== 'play' || !G.locked) return;
    if (e.button === 0) { I.fire = true; I.firePressed = G.time; } else if (e.button === 2) I.ads = true;
    e.preventDefault();
  });
  addEventListener('mouseup', e => { if (e.button === 0) I.fire = false; else if (e.button === 2) I.ads = false; });
  addEventListener('contextmenu', e => { if (G.state === 'play') e.preventDefault(); });
  addEventListener('mousemove', e => { if (G.locked) { I.dx += e.movementX || 0; I.dy += e.movementY || 0; } });
  let wheelT = 0;
  addEventListener('wheel', e => { if (G.locked && G.time - wheelT > 0.25) { wheelT = G.time; const d = e.deltaY > 0 ? 1 : 2, s = P.slot > 2 ? 0 : P.slot; switchSlot((s + d) % 3); } }, { passive: true });

  const inp = { mx: 0, mz: 0, yaw: 0, jump: false, sprint: false, crouchHeld: false, crouchPressed: false, adsMul: 1 };
  let acc = 0;
  function playerUpdate(dt) {
    const sens = 0.0022 * S.sens * (G.sensK || 1);
    if (P.alive && G.locked) { P.yaw -= I.dx * sens; P.pitch = clamp(P.pitch - I.dy * sens, -1.54, 1.54); G.mdx += I.dx; G.mdy += I.dy; }
    I.dx = 0; I.dy = 0;
    const live = P.alive && G.locked && !G.ended, W = WEAPONS[curW()];
    inp.mx = live ? (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) : 0; inp.mz = live ? (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) : 0;
    inp.yaw = P.yaw; inp.jump = live && !!keys.Space; inp.crouchHeld = live && !!keys.KeyC; inp.crouchPressed = live && I.crouchPressed;
    inp.sprint = live && (keys.ShiftLeft || keys.ShiftRight) && !P.ads && G.time - P.lastFire > 0.22;
    inp.adsMul = P.adsT > 0.3 ? (W.scope ? 0.45 : 0.62) : 1;
    P.wspd = W.spd; I.crouchPressed = false;
    if (!P.alive) { P.vx = P.vz = 0; return; }
    acc = Math.min(acc + dt, 0.1);
    while (acc >= STEP) { think(P, inp, STEP, true); inp.crouchPressed = false; acc -= STEP; }
  }

  /* ---------------- frame ---------------- */
  function update(dt) {
    G.time += dt; postMat.uniforms.time.value = G.time % 100;
    if (G.state === 'play') {
      playerUpdate(dt); weaponUpdate(dt);
      if (G.mode === 'bot') Bot.update(dt); else netUpdate(dt);
      matchLogic(dt); molotovUpdate(dt); updateView(dt); updateHUD(dt);
    } else {
      // menu: slow flyover of the selected map
      const t = G.time * 0.12, d = Maps.LIST[G.mapIdx];
      if (d.indoor) cam.position.set(Math.cos(t) * 9, 1.9, Math.sin(t) * 2.6); else cam.position.set(Math.cos(t) * 15, 7.5, Math.sin(t) * 9.5);
      cam.lookAt(0, d.indoor ? 1.4 : 1.2, 0); if (cam.fov !== 75) { cam.fov = 75; cam.updateProjectionMatrix(); }
      G.showVM = false; U.dynCol.value[0].set(0, 0, 0); U.dynCol.value[1].set(0, 0, 0);
    }
    FX.update(dt); FLAME.update(dt);
  }
  function draw() {
    FLAME.mat.uniforms.scale.value = rt.height / (2 * Math.tan(cam.fov * DEG / 2));
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 1); renderer.clear();
    renderer.render(scene, cam);
    if (G.showVM && G.state === 'play') { renderer.clearDepth(); renderer.render(vmScene, vmCam); }
    renderer.setRenderTarget(null); renderer.render(postScene, postCam);
  }
  let last = 0;
  function frame(ms) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0.001, (ms - last) / 1000)); last = ms;
    update(dt); draw();
  }

  /* ---------------- menu ---------------- */
  const cleanRc = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);
  const genCode = () => { const A = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < 6; i++) s += A[(Math.random() * A.length) | 0]; return s; };
  function syncMenu() {
    document.querySelectorAll('#maps .card').forEach(e => e.classList.toggle('on', +e.dataset.i === S.map));
    document.querySelectorAll('#diff button').forEach(e => e.classList.toggle('on', +e.dataset.i === S.diff));
    document.querySelectorAll('#res button').forEach(e => e.classList.toggle('on', +e.dataset.i === S.res));
    document.querySelectorAll('#raw button, #raw2 button').forEach(e => e.classList.toggle('on', +e.dataset.i === S.raw));
    $('sens').value = $('sens2').value = S.sens; $('sensV').textContent = $('sens2V').textContent = S.sens.toFixed(2);
    $('bright').value = S.bright; $('brightV').textContent = Math.round(S.bright * 100) + '%'; postMat.uniforms.expo.value = 1.6 * S.bright;
    $('fov').value = S.fov; $('fovV').textContent = S.fov + '°'; $('vol').value = S.vol; $('volV').textContent = Math.round(S.vol * 100) + '%';
    syncClassUI();
  }
  function syncNet() {
    $('btnLan').style.display = Net.lanOk ? 'block' : 'none';
    const on = Net.roomOk || Net.p2pOk;
    $('online').style.display = (Net.lanOk && !on) ? 'none' : 'block';
    $('btnRoom').disabled = !on; $('rc').disabled = !on;
    $('btnJoin').disabled = !on;
    const claudeOnly = Net.roomOk && !Net.p2pOk;
    $('roomNote').textContent = claudeOnly ? 'Only reaches people inside this same Claude page' : on ? 'Up to 4 players. You get a 6 letter code to send' : (G.roomWait ? 'Connecting…' : 'Not available in this view');
    $('liveNote').style.display = (claudeOnly || (!on && !G.roomWait && !Net.lanOk)) ? 'block' : 'none';
  }
  function buildMenu() {
    const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
    Maps.LIST.forEach((m, i) => {
      const b = mk('button', 'card'); b.dataset.i = i; b.append(mk('b', '', m.name), mk('small', '', m.en + ' · ' + m.sub));
      b.onclick = () => { S.map = i; saveS(); Snd.init(); Snd.ui(); if (G.mapIdx !== i) loadMap(i); syncMenu(); }; $('maps').appendChild(b);
    });
    for (let i = 0; i < 4; i++) {
      const w = WEAPONS[i], b = mk('button', 'card'); b.dataset.i = i; b.append(mk('span', 'k', String(i + 1)), mk('b', '', w.name), mk('small', '', w.cls + ' · ' + w.blurb));
      b.onclick = () => { Snd.init(); pickClass(i); }; $('classes').appendChild(b);
    }
    document.querySelectorAll('#pcls button').forEach(b => b.onclick = () => pickClass(+b.dataset.i));
    document.querySelectorAll('#diff button').forEach(b => b.onclick = () => { S.diff = +b.dataset.i; saveS(); syncMenu(); });
    document.querySelectorAll('#res button').forEach(b => b.onclick = () => { S.res = +b.dataset.i; saveS(); resize(); syncMenu(); });
    document.querySelectorAll('#raw button, #raw2 button').forEach(b => b.onclick = () => { S.raw = +b.dataset.i; saveS(); syncMenu(); });
    const sl = (id, key, f) => $(id).addEventListener('input', e => { S[key] = +e.target.value; saveS(); if (f) f(); syncMenu(); });
    sl('sens', 'sens'); sl('sens2', 'sens'); sl('fov', 'fov'); sl('vol', 'vol', () => Snd.setVol(S.vol)); sl('bright', 'bright');
    $('name').value = S.name; $('name').addEventListener('input', e => { S.name = e.target.value.replace(/[^\w\u0400-\u04FF -]/g, '').slice(0, 12); saveS(); });
    const online = () => Net.p2pOk ? 'p2p' : Net.roomOk ? 'room' : null;
    const join = () => { const m = online(), c = cleanRc($('rc').value); if (!m) return; if (c.length < 3) { $('rc').value = ''; $('rc').placeholder = 'TYPE THE CODE'; $('rc').focus(); return; } startMatch(m, c, true); };
    $('rc').addEventListener('input', e => { e.target.value = cleanRc(e.target.value).toUpperCase(); syncNet(); });
    $('rc').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
    $('btnJoin').onclick = join;
    $('btnBot').onclick = () => startMatch('bot');
    $('btnLan').onclick = () => { if (Net.lanOk) startMatch('lan'); };
    $('btnRoom').onclick = () => { const m = online(); if (m) startMatch(m, genCode(), false); };
    $('btnResume').onclick = () => lock();
    $('btnQuit').onclick = () => quit();
    canvas.addEventListener('click', () => { if (G.state === 'play' && !G.locked) lock(); });
    for (const k of ['hpv', 'wname', 'amv', 'amr', 'srow', 'slots', 'xh', 'hm', 'dmg', 'feed', 'msg', 'sub', 'net']) H[k] = $(k);
    H.bar = $('classbar');
    G.roomWait = !!(window.claude && window.claude.use); setTimeout(() => { G.roomWait = false; syncNet(); }, 12000);
    $('build').textContent = window.PANELKA_BUILD ? 'Build ' + String(window.PANELKA_BUILD).slice(-5) + ' · everyone in a room needs the same build' : '';
    Net.onChange = syncNet; Net.init(); syncNet(); syncMenu();
  }

  /* ---------------- boot ---------------- */
  resize(); loadMap(S.map); buildMenu();
  window.GF = { get E() { return E; }, ENE, G, P, S, I, keys, Bot, Net, FX, FLAME, MOL, FIRES, Snd, WEAPONS, cam, renderer, throwMolotov, startFire, molotovUpdate, vmMat, VM, vmHolder, U, postMat, think, startMatch, quit, loadMap, update, draw, damageMe, switchSlot, curW };
  if (!G.test) requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });
})();
