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
  const S = { name: '', sens: 1, raw: 1, gfx: 1, gfxLock: 0, fov: 110, fovMax: 0, resUp: 0, vol: 0.7, bright: 1, res: 1080, diff: 1, map: 0, cls: 0 };
  try {
    const o = JSON.parse(localStorage.getItem('panelka2') || '{}');
    for (const k in S) if (typeof o[k] === typeof S[k]) S[k] = o[k];
  } catch (e) {}
  S.sens = clamp(+S.sens || 1, 0.2, 10); S.raw = S.raw ? 1 : 0; S.gfx = S.gfx ? 1 : 0; if (!S.resUp) { S.resUp = 1; if (S.res === 720 && S.gfx) S.res = 1080; } S.fov = clamp(+S.fov || 110, 70, 110);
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
  /* Surface shading. Light is baked per vertex with its main direction, so a bumped normal can still bend it. On top of
     that sit a shadow mapped key light, four moving lights, procedural bump and roughness, fresnel and a scattering term.
     uHQ 0 turns all of it off and falls back to the flat baked look. */
  const FS_COMMON = `
uniform vec3 fogCol; uniform float fogNear, fogFar; uniform vec4 dynPos[4]; uniform vec3 dynCol[4];
uniform vec3 sunDir, sunCol; uniform sampler2D shadowMap; uniform mat4 shadowMat; uniform float uHQ, uTime;
uniform vec4 lpPos[8]; uniform vec3 lpCol[8]; uniform samplerCube lpSh0, lpSh1, lpSh2, lpSh3, lpSh4, lpSh5, lpSh6, lpSh7;
vec3 dyn(vec3 w, vec3 n){ vec3 l = vec3(0.0);
  for (int i = 0; i < 4; i++) { vec3 d = dynPos[i].xyz - w; float dist = length(d); float a = max(0.0, 1.0 - dist / dynPos[i].w);
    l += dynCol[i] * a * a * (0.3 + 0.7 * max(dot(n, d / max(dist, 0.001)), 0.0)); }
  return l; }
vec3 dynSpec(vec3 w, vec3 n, vec3 v, float shin){ vec3 s = vec3(0.0);
  for (int i = 0; i < 4; i++) { vec3 d = dynPos[i].xyz - w; float dist = length(d); float a = max(0.0, 1.0 - dist / dynPos[i].w);
    s += dynCol[i] * a * a * pow(max(dot(n, normalize(d / max(dist, 0.001) + v)), 0.0), shin); }
  return s * 2.0; }
vec3 fogged(vec3 c, float d){ return mix(c, fogCol, smoothstep(fogNear, fogFar, d)); }
float h13(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1, 0, 0)), f.x), mix(h13(i + vec3(0, 1, 0)), h13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h13(i + vec3(0, 0, 1)), h13(i + vec3(1, 0, 1)), f.x), mix(h13(i + vec3(0, 1, 1)), h13(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float fbm(vec3 p){ return vnoise(p) * 0.55 + vnoise(p * 2.13 + 7.1) * 0.3 + vnoise(p * 4.7 + 3.3) * 0.15; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 bumpN(vec3 n, vec3 w, float h, float k){ vec3 dx = dFdx(w), dy = dFdy(w); float hx = dFdx(h), hy = dFdy(h);
  vec3 r1 = cross(dy, n), r2 = cross(n, dx); float det = dot(dx, r1); if (abs(det) < 1e-12) return n;
  return normalize(abs(det) * n - k * sign(det) * (hx * r1 + hy * r2)); }
// soft shadow from the key light: find how far away the blockers are, then blur by that much
float sunShadow(vec3 w, vec3 n, float jit){
  vec4 s = shadowMat * vec4(w + n * 0.07, 1.0); vec3 p = s.xyz / s.w * 0.5 + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  float ang = jit * 6.2832, tx = 1.0 / 2048.0, bias = 0.0005, bs = 0.0, bn = 0.0;
  for (int i = 0; i < 5; i++) { float a = ang + float(i) * 2.4, r = sqrt((float(i) + 0.5) / 5.0) * 8.0 * tx;
    float d = texture2D(shadowMap, p.xy + vec2(cos(a), sin(a)) * r).r; if (d < p.z - bias) { bs += d; bn += 1.0; } }
  if (bn < 0.5) return 1.0;
  float pen = clamp((p.z - bs / bn) * 280.0, 1.3, 9.0) * tx, lit = 0.0;
  for (int i = 0; i < 12; i++) { float a = ang + float(i) * 2.4, r = sqrt((float(i) + 0.5) / 12.0) * pen;
    lit += step(p.z - bias, texture2D(shadowMap, p.xy + vec2(cos(a), sin(a)) * r).r); }
  return lit / 12.0; }
// lamp shadow: each lamp has a cube map of how far its light travels in every direction; six jittered taps soften the edge
float cubeSh(samplerCube m, vec3 tf, float far, float jit){
  float d = length(tf); vec3 dir = tf / d; float cur = d / far - 0.0035 - 0.01 * d / far;
  vec3 t1 = normalize(cross(dir, abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), t2 = cross(dir, t1); float lit = 0.0;
  for (int i = 0; i < 6; i++) { float a = jit * 6.2832 + float(i) * 1.0472, rr = 0.007 + 0.016 * fract(float(i) * 0.618 + jit);
    vec2 s = textureLod(m, dir + (t1 * cos(a) + t2 * sin(a)) * rr, 0.0).rg; lit += step(cur, s.r + s.g / 255.0); }
  return lit / 6.0; }
// the eight shadowed lamps. N is the shading normal, Ng the true surface normal, wrap softens the falloff for snow and skin
void lamps(vec3 P, vec3 N, vec3 Ng, vec3 V, float shin, float wrap, float jit, out vec3 dif, out vec3 spc){ dif = vec3(0.0); spc = vec3(0.0);
  { vec3 tf = P - lpPos[0].xyz; float dist = length(tf), a = max(0.0, 1.0 - dist / lpPos[0].w);
    if (a > 0.0) { vec3 L = -tf / dist; float nl = dot(N, L), face = clamp(dot(Ng, L) * 6.0 + 0.5, 0.0, 1.0);
      if (face > 0.0) { vec3 c = lpCol[0] * a * a * face * cubeSh(lpSh0, tf + Ng * 0.07, lpPos[0].w * 1.05, jit);
        dif += c * mix(max(nl, 0.0) * 0.85 + 0.15, clamp((nl + 0.5) / 1.5, 0.0, 1.0), wrap); spc += c * pow(max(dot(N, normalize(L + V)), 0.0), shin); } } }
  { vec3 tf = P - lpPos[1].xyz; float dist = length(tf), a = max(0.0, 1.0 - dist / lpPos[1].w);
    if (a > 0.0) { vec3 L = -tf / dist; float nl = dot(N, L), face = clamp(dot(Ng, L) * 6.0 + 0.5, 0.0, 1.0);
      if (face > 0.0) { vec3 c = lpCol[1] * a * a * face * cubeSh(lpSh1, tf + Ng * 0.07, lpPos[1].w * 1.05, jit);
        dif += c * mix(max(nl, 0.0) * 0.85 + 0.15, clamp((nl + 0.5) / 1.5, 0.0, 1.0), wrap); spc += c * pow(max(dot(N, normalize(L + V)), 0.0), shin); } } }
  { vec3 tf = P - lpPos[2].xyz; float dist = length(tf), a = max(0.0, 1.0 - dist / lpPos[2].w);
    if (a > 0.0) { vec3 L = -tf / dist; float nl = dot(N, L), face = clamp(dot(Ng, L) * 6.0 + 0.5, 0.0, 1.0);
      if (face > 0.0) { vec3 c = lpCol[2] * a * a * face * cubeSh(lpSh2, tf + Ng * 0.07, lpPos[2].w * 1.05, jit);
        dif += c * mix(max(nl, 0.0) * 0.85 + 0.15, clamp((nl + 0.5) / 1.5, 0.0, 1.0), wrap); spc += c * pow(max(dot(N, normalize(L + V)), 0.0), shin); } } }
  { vec3 tf = P - lpPos[3].xyz; float dist = length(tf), a = max(0.0, 1.0 - dist / lpPos[3].w);
    if (a > 0.0) { vec3 L = -tf / dist; float nl = dot(N, L), face = clamp(dot(Ng, L) * 6.0 + 0.5, 0.0, 1.0);
      if (face > 0.0) { vec3 c = lpCol[3] * a * a * face * cubeSh(lpSh3, tf + Ng * 0.07, lpPos[3].w * 1.05, jit);
        dif += c * mix(max(nl, 0.0) * 0.85 + 0.15, clamp((nl + 0.5) / 1.5, 0.0, 1.0), wrap); spc += c * pow(max(dot(N, normalize(L + V)), 0.0), shin); } } }
  { vec3 tf = P - lpPos[4].xyz; float dist = length(tf), a = max(0.0, 1.0 - dist / lpPos[4].w);
    if (a > 0.0) { vec3 L = -tf / dist; float nl = dot(N, L), face = clamp(dot(Ng, L) * 6.0 + 0.5, 0.0, 1.0);
      if (face > 0.0) { vec3 c = lpCol[4] * a * a * face * cubeSh(lpSh4, tf + Ng * 0.07, lpPos[4].w * 1.05, jit);
        dif += c * mix(max(nl, 0.0) * 0.85 + 0.15, clamp((nl + 0.5) / 1.5, 0.0, 1.0), wrap); spc += c * pow(max(dot(N, normalize(L + V)), 0.0), shin); } } }
  { vec3 tf = P - lpPos[5].xyz; float dist = length(tf), a = max(0.0, 1.0 - dist / lpPos[5].w);
    if (a > 0.0) { vec3 L = -tf / dist; float nl = dot(N, L), face = clamp(dot(Ng, L) * 6.0 + 0.5, 0.0, 1.0);
      if (face > 0.0) { vec3 c = lpCol[5] * a * a * face * cubeSh(lpSh5, tf + Ng * 0.07, lpPos[5].w * 1.05, jit);
        dif += c * mix(max(nl, 0.0) * 0.85 + 0.15, clamp((nl + 0.5) / 1.5, 0.0, 1.0), wrap); spc += c * pow(max(dot(N, normalize(L + V)), 0.0), shin); } } }
  { vec3 tf = P - lpPos[6].xyz; float dist = length(tf), a = max(0.0, 1.0 - dist / lpPos[6].w);
    if (a > 0.0) { vec3 L = -tf / dist; float nl = dot(N, L), face = clamp(dot(Ng, L) * 6.0 + 0.5, 0.0, 1.0);
      if (face > 0.0) { vec3 c = lpCol[6] * a * a * face * cubeSh(lpSh6, tf + Ng * 0.07, lpPos[6].w * 1.05, jit);
        dif += c * mix(max(nl, 0.0) * 0.85 + 0.15, clamp((nl + 0.5) / 1.5, 0.0, 1.0), wrap); spc += c * pow(max(dot(N, normalize(L + V)), 0.0), shin); } } }
  { vec3 tf = P - lpPos[7].xyz; float dist = length(tf), a = max(0.0, 1.0 - dist / lpPos[7].w);
    if (a > 0.0) { vec3 L = -tf / dist; float nl = dot(N, L), face = clamp(dot(Ng, L) * 6.0 + 0.5, 0.0, 1.0);
      if (face > 0.0) { vec3 c = lpCol[7] * a * a * face * cubeSh(lpSh7, tf + Ng * 0.07, lpPos[7].w * 1.05, jit);
        dif += c * mix(max(nl, 0.0) * 0.85 + 0.15, clamp((nl + 0.5) / 1.5, 0.0, 1.0), wrap); spc += c * pow(max(dot(N, normalize(L + V)), 0.0), shin); } } }
}
vec3 lampSpec(vec3 P, vec3 N, vec3 V, float shin){ vec3 s = vec3(0.0);
  for (int i = 0; i < 8; i++) { vec3 d = lpPos[i].xyz - P; float dist = length(d), a = max(0.0, 1.0 - dist / lpPos[i].w); s += lpCol[i] * a * a * pow(max(dot(N, normalize(d / dist + V)), 0.0), shin); }
  return s; }`;
  const VS_WORLD = `
attribute vec4 bake; attribute vec4 bamb; varying vec2 vUv; varying vec4 vB; varying vec4 vA; varying vec3 vW; varying vec3 vN; varying float vD;
void main(){ vUv = uv; vB = bake; vA = bamb; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normal;
  vec4 mv = viewMatrix * w; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
  const FS_WORLD = FS_COMMON + `
uniform sampler2D map, nmap, snowMap, snowN; uniform int emis; uniform vec4 uMatl;       // bump strength, roughness, noise scale, scattering
uniform float uHasN, uSnow, uCover;
varying vec2 vUv; varying vec4 vB; varying vec4 vA; varying vec3 vW; varying vec3 vN; varying float vD;
void main(){ vec4 t = texture2D(map, vUv); if (t.a < 0.5) discard; vec3 c;
  if (emis == 3) c = vB.rgb;
  else if (emis == 2) c = t.rgb;
  else {
    float lum = dot(t.rgb, vec3(0.3, 0.59, 0.11));
    if (uHQ < 0.5) { vec3 l = vB.rgb + dyn(vW, vN); c = t.rgb * l * 2.0; }
    else {
      vec3 N = normalize(vN), V = normalize(cameraPosition - vW), alb = t.rgb, Np; float fade = 1.0 / (1.0 + vD * 0.06), rough, sss = uMatl.w, jit = ign(gl_FragCoord.xy);
      if (uHasN > 0.5) {
        // normal map in tangent space; the tangent frame comes from how the texture is stretched across the surface
        vec3 nt = texture2D(nmap, vUv).xyz, dp1 = dFdx(vW), dp2 = dFdy(vW); vec2 du1 = dFdx(vUv), du2 = dFdy(vUv);
        vec3 p2 = cross(dp2, N), p1 = cross(N, dp1), T = p2 * du1.x + p1 * du2.x, B = p2 * du1.y + p1 * du2.y; float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
        vec2 xy = (nt.xy * 2.0 - 1.0) * uMatl.x; Np = normalize(T * inv * xy.x - B * inv * xy.y + N * sqrt(max(1.0 - dot(xy, xy), 0.05))); rough = nt.z;
      } else {
        float nz = fbm(vW * uMatl.z); Np = bumpN(N, vW, nz * 0.012 + lum * 0.02, uMatl.x * fade * 0.6); rough = clamp(uMatl.y + (nz - 0.5) * 0.4, 0.05, 1.0);
      }
      float big = fbm(vec3(vW.xz * 0.3, 1.7)), det = vnoise(vec3(vW.xz * 2.3, 4.0));
      if (N.y > 0.6) {
        // weather: flat ground freezes into slick patches, and snow settles on anything open to the sky
        float wet = smoothstep(0.56, 0.72, vnoise(vW * 0.42 + 11.0)) * (1.0 - sss); rough = mix(rough, 0.07, wet * 0.8); alb *= 1.0 - wet * 0.35;
        if (uSnow > 0.5) {
          float cov = smoothstep(uCover, uCover + 0.11, big + (det - 0.5) * 0.2 + (1.0 - lum) * 0.05) * vB.a * smoothstep(0.6, 0.9, N.y);
          vec2 suv = vW.xz * 0.2; vec3 sa = texture2D(snowMap, suv).rgb, sn = texture2D(snowN, suv).xyz;
          if (sss > 0.5) { alb = mix(alb * vec3(0.42, 0.46, 0.52), alb, cov); rough = mix(0.12, rough, cov); sss = cov; }          // snow field: thin spots show packed ice
          else { alb = mix(alb, sa * 0.84, cov); rough = mix(rough, sn.z, cov); Np = normalize(mix(Np, normalize(vec3(sn.x * 2.0 - 1.0, 2.2, 1.0 - sn.y * 2.0)), cov)); sss = cov; }
        }
      }
      float shin = mix(240.0, 5.0, sqrt(clamp(rough, 0.0, 1.0))), sk = (1.0 - rough) * (1.0 - rough);
      vec3 dif, spc; lamps(vW, Np, N, V, shin, sss, jit, dif, spc);
      float occ = mix(1.0, vA.a, 0.55);
      vec3 l = vA.rgb * (0.86 + 0.28 * Np.y) + dif * occ, sp = spc * sk * 3.0 * occ;
      if (sunCol.g > 0.0) {
        float sh = sunShadow(vW, N, jit), ndl = dot(Np, sunDir), df = mix(max(ndl, 0.0), clamp((ndl + 0.4) / 1.4, 0.0, 1.0), sss);
        l += sunCol * df * sh; sp += sunCol * sh * pow(max(dot(Np, normalize(sunDir + V)), 0.0), shin) * sk * 3.0;
        l += sunCol * sss * vec3(0.3, 0.5, 0.85) * 0.6 * (1.0 - sh) * (0.4 + 0.6 * max(N.y, 0.0));      // light bleeding through snow into its own shadow
      }
      l += vA.rgb * sss * 0.12 + dyn(vW, Np); sp += dynSpec(vW, Np, V, shin) * sk;
      float F = pow(1.0 - max(dot(Np, V), 0.0), 5.0);
      c = alb * l * 2.0 + sp + fogCol * F * (0.04 + sk * 1.7) * occ;
      if (sss > 0.3) c += (l + sp) * step(0.994, h13(floor(vW * 60.0))) * fade * fade * 2.2 * max(dot(Np, V), 0.0) * sss;
    }
    if (emis == 1) { float e = smoothstep(0.5, 0.72, lum); c = mix(c, t.rgb * 1.1, e); } }
  gl_FragColor = vec4(fogged(c, vD), 1.0); }`;
  const VS_MODEL = `
attribute vec4 tint; uniform mat4 uVMW; varying vec2 vUv; varying vec4 vT; varying vec3 vW; varying vec3 vN; varying vec3 vO; varying float vD;
void main(){ vUv = uv; vT = tint; vO = position; vec4 m = modelMatrix * vec4(position, 1.0), w = uVMW * m; vW = w.xyz; vN = normalize(mat3(uVMW) * (mat3(modelMatrix) * normal));
  vec4 mv = viewMatrix * m; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
  // the same shading for a skinned mesh: bones move the vertices, colour comes from the model's own texture
  const VS_RIG = `
#include <common>
#include <skinning_pars_vertex>
uniform mat4 uVMW; varying vec2 vUv; varying vec4 vT; varying vec3 vW; varying vec3 vN; varying vec3 vO; varying float vD;
void main(){ vUv = uv; vT = vec4(1.0); vO = position * 0.01; vec3 transformed = position; vec3 objectNormal = normal;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  vec4 m = modelMatrix * vec4(transformed, 1.0), w = uVMW * m; vW = w.xyz; vN = normalize(mat3(uVMW) * (mat3(modelMatrix) * objectNormal));
  vec4 mv = viewMatrix * m; vD = -mv.z; gl_Position = projectionMatrix * mv; }`;
  const FS_RIG = FS_COMMON + `
uniform sampler2D tmap, nmap; uniform vec3 uLight, uKey, uMul, uAmb, uEye, uAdd; uniform float uDynK, uFogK;
varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying float vD;
void main(){ vec3 ng = normalize(vN), n = ng; vec4 nt = texture2D(nmap, vUv); vec3 alb = texture2D(tmap, vUv).rgb * uMul, c; float plate = nt.b;
  if (uHQ < 0.5) {
    float k = 0.5 + 0.5 * max(dot(n, uKey), 0.0) + 0.12 * max(n.y, 0.0);
    vec3 l = uLight * k + dyn(vW, n) * uDynK; c = alb * l * 2.0 + uLight * pow(max(dot(n, normalize(uKey + vec3(0.0, 0.25, 1.0))), 0.0), 22.0) * 0.2 * plate;
  } else {
    // the sculpted detail in the normal map, laid over the skinned surface with a frame built from screen derivatives
    vec3 p1 = dFdx(vW), p2 = dFdy(vW); vec2 d1 = dFdx(vUv), d2 = dFdy(vUv); vec3 a = cross(p2, ng), b = cross(ng, p1), T = a * d1.x + b * d2.x, B = a * d1.y + b * d2.y;
    float im = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-12)); vec2 xy = (nt.rg * 2.0 - 1.0) * vec2(1.0, -1.0) * 1.15;
    n = normalize(T * im * xy.x + B * im * xy.y + ng * sqrt(max(0.05, 1.0 - dot(xy, xy))));
    vec3 V = normalize(uEye - vW); float jit = ign(gl_FragCoord.xy), nz = vnoise(vW * 90.0);
    float rough = clamp(mix(0.92, 0.6, plate) + (nz - 0.5) * 0.2, 0.1, 1.0), shin = mix(200.0, 6.0, sqrt(rough)), sk = (1.0 - rough) * (1.0 - rough);
    vec3 dif, spc; lamps(vW, n, ng, V, shin, 0.0, jit, dif, spc);
    vec3 l = uAmb * (0.75 + 0.35 * n.y) + uAdd + dif + dyn(vW, n) * uDynK, sp = spc * sk * 2.4 + dynSpec(vW, n, V, shin) * sk * uDynK;
    float sh = 0.0;
    if (sunCol.g > 0.0) { sh = sunShadow(vW, ng, jit); l += sunCol * max(dot(n, sunDir), 0.0) * sh; sp += sunCol * sh * pow(max(dot(n, normalize(sunDir + V)), 0.0), shin) * sk * 2.5; }
    float F = pow(1.0 - max(dot(n, V), 0.0), 3.0);
    c = alb * l * 2.0 + sp + (uAmb * 1.4 + dif * 0.5 + sunCol * sh * 1.6 + uAdd) * F * (0.06 + 0.3 * sk + 0.1 * (1.0 - plate)) * (0.3 + alb * 2.0);
  }
  gl_FragColor = vec4(mix(c, fogged(c, vD), uFogK), 1.0); }`;
  const FS_MODEL = FS_COMMON + `
uniform sampler2D map; uniform vec3 uLight, uKey, uMul, uAmb, uEye, uAdd; uniform float uDynK, uFogK, uFlat;
varying vec2 vUv; varying vec4 vT; varying vec3 vW; varying vec3 vN; varying vec3 vO; varying float vD;
void main(){ vec3 n = uFlat > 0.5 ? normalize(cross(dFdx(vW), dFdy(vW))) : normalize(vN); vec3 t = texture2D(map, vUv).rgb;
  float gr = texture2D(map, vec2(vUv.x * 0.1, vUv.y * 1.6)).g;                       // stretched noise reads as wood grain
  // what the surface is made of
  float wood = step(0.9, vT.a), poly = step(0.65, vT.a) * (1.0 - wood), skin = step(0.4, vT.a) * step(vT.a, 0.6), cloth = step(0.15, vT.a) * step(vT.a, 0.36), camo = step(0.27, vT.a) * step(vT.a, 0.36), steel = 1.0 - min(1.0, wood + poly + skin + cloth);
  vec3 alb = vT.rgb * uMul * mix(t * 1.1, vec3(0.5 + (gr - 0.6) * 1.6), wood); vec3 c;
  float n1 = fbm(vO * 13.0), n2 = fbm(vO.zxy * 19.0 + 4.0), wear = smoothstep(0.6, 0.78, fbm(vO * 34.0 + 2.0)) * steel;
  alb = mix(alb, alb * vec3(0.5, 0.56, 0.42), smoothstep(0.5, 0.53, n1) * camo); alb = mix(alb, alb * vec3(1.45, 1.3, 0.95), smoothstep(0.57, 0.6, n2) * camo); alb = mix(alb, alb * vec3(0.3, 0.26, 0.2), smoothstep(0.66, 0.69, n1 * 0.5 + n2 * 0.5) * camo);   // three colour camouflage
  alb = mix(alb, alb * 1.6 + 0.015, wear * 0.2);                                                                      // bluing rubbed through to bare steel
  alb *= 1.0 + (n2 - 0.5) * 0.3 * skin; alb = mix(alb, alb * vec3(1.06, 0.9, 0.86), smoothstep(0.5, 0.7, n1) * skin * 0.5);   // skin is never one flat colour
  if (uHQ < 0.5) {
    float k = 0.5 + 0.5 * max(dot(n, uKey), 0.0) + 0.12 * max(n.y, 0.0);
    float sp = pow(max(dot(n, normalize(uKey + vec3(0.0, 0.25, 1.0))), 0.0), 22.0) * (0.35 - 0.25 * wood);
    vec3 l = uLight * k + dyn(vW, n) * uDynK; c = alb * l * 2.0 + uLight * sp;
  } else {
    // lit by the same lamps, moon and fire as the world, so a gun or a figure darkens when it steps into shadow
    vec3 ng = n, V = normalize(uEye - vW); float nz = fbm(vO * 150.0), jit = ign(gl_FragCoord.xy);
    float wv = vnoise(vO * 520.0);                                                                                    // cloth weave, polymer stipple
    n = bumpN(n, vW, nz * 0.0004 * steel + gr * 0.0012 * wood + wv * (0.0007 * cloth + 0.00035 * poly), 1.0 - skin * 0.75);
    float rough = clamp(steel * (0.47 - wear * 0.14) + wood * 0.5 + skin * 0.66 + cloth * 0.93 + poly * 0.6 + (nz - 0.5) * 0.3 * (1.0 - cloth), 0.08, 1.0), shin = mix(200.0, 6.0, sqrt(rough)), sk = (1.0 - rough) * (1.0 - rough);
    vec3 dif, spc; lamps(vW, n, ng, V, shin, skin * 0.8, jit, dif, spc);
    vec3 l = uAmb * (0.75 + 0.35 * n.y) + uAdd + dif + dyn(vW, n) * uDynK, sp = spc * sk * 2.4 + dynSpec(vW, n, V, shin) * sk * uDynK + uAdd * pow(max(dot(n, normalize(vec3(0.2, 0.6, 0.5) + V)), 0.0), shin) * sk;
    float sh = 0.0;
    if (sunCol.g > 0.0) { sh = sunShadow(vW, ng, jit); l += sunCol * max(dot(n, sunDir), 0.0) * sh; sp += sunCol * sh * pow(max(dot(n, normalize(sunDir + V)), 0.0), shin) * sk * 2.5; }
    vec3 bleed = vec3(0.9, 0.22, 0.12) * skin; l += dif * bleed * 0.35;                                                   // skin scatters a little red
    float F = pow(1.0 - max(dot(n, V), 0.0), 3.0);
    c = alb * l * 2.0 + sp + (uAmb * 1.4 + dif * 0.5 + sunCol * sh * 1.6 + uAdd) * F * (0.07 + 0.22 * sk + 0.1 * skin + 0.22 * cloth);
  }
  gl_FragColor = vec4(mix(c, fogged(c, vD), uFogK), 1.0); }`;
  // glass, ice and standing water: draw what is behind them, bent by the surface, then add what they mirror
  const FS_REFR = FS_COMMON + `
uniform sampler2D map, grab; uniform vec2 res; uniform vec3 uTint; uniform vec4 uR;      // bend strength, frost, ripple scale, organic outline
varying vec2 vUv; varying vec4 vB; varying vec4 vA; varying vec3 vW; varying vec3 vN; varying float vD;
void main(){
  if (uR.w > 0.5 && vnoise(vW * 0.6 + 3.0) + vnoise(vW * 1.7) * 0.35 < 0.72) discard;
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  float n1 = fbm(vW * uR.z), n2 = fbm(vW.zxy * uR.z * 1.9 + 5.0);
  vec3 Np = bumpN(N, vW, n1 * 0.02 + n2 * 0.008, 1.0);
  vec2 dn = (viewMatrix * vec4(Np - N, 0.0)).xy; dn += (viewMatrix * vec4(N, 0.0)).xy * 0.06;
  vec2 suv = gl_FragCoord.xy / res, o = dn * uR.x / (1.0 + vD * 0.1);
  vec3 bg = vec3(texture2D(grab, suv + o * 0.88).r, texture2D(grab, suv + o).g, texture2D(grab, suv + o * 1.12).b);
  float F = 0.03 + 0.97 * pow(1.0 - max(dot(Np, V), 0.0), 5.0);
  vec3 sp = lampSpec(vW, Np, V, 150.0) * 4.0 + dynSpec(vW, Np, V, 150.0);
  if (uHQ > 0.5 && sunCol.g > 0.0) sp += sunCol * sunShadow(vW, N, ign(gl_FragCoord.xy)) * pow(max(dot(Np, normalize(sunDir + V)), 0.0), 220.0) * 6.0;
  vec3 c = mix(bg * uTint, fogCol * 1.7 + vB.rgb * 0.3, F) + sp;
  float frost = texture2D(map, vUv).r * uR.y;
  c = mix(c, (vB.rgb + dyn(vW, N)) * vec3(1.5, 1.65, 1.9), frost * 0.4);
  gl_FragColor = vec4(fogged(c, vD), 1.0); }`;
  // hot air over a fire: the scene behind it, shimmering upward
  const FS_HAZE = FS_COMMON + `
uniform sampler2D grab; uniform vec2 res; uniform float uK; varying vec2 vUv; varying vec3 vW;
void main(){ vec2 q = vUv - 0.5; float m = smoothstep(0.5, 0.12, length(q)) * uK;
  float n1 = vnoise(vec3(vW.x * 2.4, vW.y * 2.4 - uTime * 2.8, vW.z * 2.4)), n2 = vnoise(vec3(vW.x * 5.0 + 9.0, vW.y * 5.0 - uTime * 3.6, vW.z * 5.0));
  gl_FragColor = vec4(texture2D(grab, gl_FragCoord.xy / res + (vec2(n1, n2) - 0.5) * 0.015 * m).rgb, 1.0); }`;
  // fog you can see light in: march each view ray, and at every step ask how much lamp, fire and moonlight reaches that bit of air
  const FS_VOL = `
uniform sampler2D tDepth, shadowMap; uniform vec2 uTan; uniform mat4 uCamMat, shadowMat; uniform vec3 uCamPos, fogCol, sunDir, sunCol; uniform float uNear, uFar, uTime, uDens;
uniform vec4 vlPos[10]; uniform vec3 vlCol[10]; uniform vec4 dynPos[4]; uniform vec3 dynCol[4]; varying vec2 vUv;
float h13(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1, 0, 0)), f.x), mix(h13(i + vec3(0, 1, 0)), h13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h13(i + vec3(0, 0, 1)), h13(i + vec3(1, 0, 1)), f.x), mix(h13(i + vec3(0, 1, 1)), h13(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  float d = texture2D(tDepth, vUv).r; if (d < 0.1) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float zn = (d - 0.1) / 0.9, z = min(uNear * uFar / (uFar - zn * (uFar - uNear)), 46.0);
  vec3 rv = vec3((vUv * 2.0 - 1.0) * uTan, -1.0), rd = mat3(uCamMat) * rv; float seg = length(rv) * z / 14.0, jit = ign(gl_FragCoord.xy + fract(uTime * 7.0) * 61.0);
  vec3 acc = vec3(0.0); float T = 1.0, cosS = dot(normalize(rd), sunDir), phase = 0.35 + 0.9 * pow(max(cosS, 0.0), 6.0);
  for (int i = 0; i < 14; i++) {
    vec3 p = uCamPos + rd * (z * (float(i) + jit) / 14.0);
    float dens = uDens * (0.35 + 1.3 * vnoise(p * 0.32 + vec3(uTime * 0.12, 0.0, uTime * 0.07))) * exp(-max(p.y, 0.0) * 0.2);
    vec3 L = fogCol * 0.42;
    for (int j = 0; j < 10; j++) { vec3 q = vlPos[j].xyz - p; float dd = dot(q, q), a = max(0.0, 1.0 - sqrt(dd) / vlPos[j].w); L += vlCol[j] * a * a * (0.55 + 1.6 / (1.0 + dd)); }
    for (int j = 0; j < 4; j++) { vec3 q = dynPos[j].xyz - p; float dd = dot(q, q), a = max(0.0, 1.0 - sqrt(dd) / dynPos[j].w); L += dynCol[j] * a * a * (1.0 + 2.5 / (1.0 + dd)); }
    if (sunCol.g > 0.0) { vec4 s = shadowMat * vec4(p, 1.0); vec3 sp = s.xyz / s.w * 0.5 + 0.5;
      float lit = (sp.x < 0.0 || sp.x > 1.0 || sp.y < 0.0 || sp.y > 1.0) ? 1.0 : step(sp.z - 0.0006, texture2D(shadowMap, sp.xy).r); L += sunCol * lit * phase * 3.2; }
    float a = 1.0 - exp(-dens * seg); acc += T * a * L; T *= 1.0 - a;
  }
  gl_FragColor = vec4(acc, T); }`;
  const FS_POST = `
uniform sampler2D tex, tDepth, tVol; uniform vec2 res, uTan; uniform float time, hurt, scope, dead, expo, uHQ, uNear, uFar; varying vec2 vUv;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 vpos(vec2 uv, float d){ float zn = (d - 0.1) / 0.9; return vec3((uv * 2.0 - 1.0) * uTan, -1.0) * (uNear * uFar / (uFar - zn * (uFar - uNear))); }
float b2(vec2 a){ a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float b4(vec2 a){ return b2(0.5 * a) * 0.25 + b2(a); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
void main(){
  vec2 p = (vUv - 0.5) * vec2(res.x / res.y, 1.0); float r = length(p);
  vec3 c = texture2D(tex, vUv).rgb;
  if (uHQ > 0.5) {
    vec2 tuv = (floor(vUv * res) + 0.5) / res, px = 1.0 / res; float d0 = texture2D(tDepth, tuv).r;
    if (d0 > 0.1 && d0 < 0.99999) {
      // ambient occlusion: rebuild the surface from depth and darken where nearby geometry rises above it
      vec3 pc = vpos(tuv, d0); float dx = texture2D(tDepth, tuv + vec2(px.x, 0.0)).r, dy = texture2D(tDepth, tuv + vec2(0.0, px.y)).r;
      if (dx > 0.1 && dy > 0.1 && -pc.z < 34.0) {
        vec3 n = normalize(cross(vpos(tuv + vec2(px.x, 0.0), dx) - pc, vpos(tuv + vec2(0.0, px.y), dy) - pc));
        float ruv = 0.6 / max(-pc.z, 0.35) / (2.0 * uTan.y), ang = ign(gl_FragCoord.xy) * 6.2832, occ = 0.0;
        for (int i = 0; i < 9; i++) { float a = ang + float(i) * 2.4, rr = sqrt((float(i) + 0.5) / 9.0) * ruv; vec2 suv = tuv + vec2(cos(a) * res.y / res.x, sin(a)) * rr;
          float ds = texture2D(tDepth, suv).r; if (ds < 0.1) continue; vec3 v = vpos(suv, ds) - pc; float vv = dot(v, v);
          occ += max(0.0, dot(v, n) - 0.02 - 0.004 * -pc.z) / (vv + 0.03) * step(vv, 1.1); }
        c *= 1.0 - clamp(occ * 0.085, 0.0, 0.62) * smoothstep(34.0, 22.0, -pc.z);
      }
    }
    if (d0 > 0.1) { vec2 vp = 2.0 / res; vec4 vol = (texture2D(tVol, vUv + vp * vec2(0.5, 0.5)) + texture2D(tVol, vUv + vp * vec2(-0.5, 0.5)) + texture2D(tVol, vUv + vp * vec2(0.5, -0.5)) + texture2D(tVol, vUv - vp * 0.5)) * 0.25;
      c = c * vol.a + vol.rgb; }
  }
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
  c += (hash(pc) - 0.5) * (uHQ > 0.5 ? 0.012 : 0.022);
  if (uHQ > 0.5) c += (b4(pc) - 0.5) / 255.0; else c = floor(c * 64.0 + b4(pc)) / 64.0;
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
    dynCol: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Vector3() }, shadowMap: { value: null }, shadowMat: { value: new THREE.Matrix4() },
    uHQ: { value: 1 }, uTime: { value: 0 },
    lpPos: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -99, 0, 0.01)) }, lpCol: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
    snowMap: { value: null }, snowN: { value: null }, uSnow: { value: 0 }, amb: { value: new THREE.Vector3(0.1, 0.1, 0.12) }, eye: { value: new THREE.Vector3() }, camW: { value: new THREE.Matrix4() }
  };
  // one cube map per shadowed lamp: red and green hold the distance the light reaches in each direction
  const LSH = 384, lampRT = Array.from({ length: 8 }, () => new THREE.WebGLCubeRenderTarget(LSH, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }));
  const lampCam = lampRT.map(t => { const c = new THREE.CubeCamera(0.05, 20, t); c.children.forEach(q => q.layers.set(4)); return c; });
  lampRT.forEach((t, i) => { U['lpSh' + i] = { value: t.texture }; });
  const distMat = new THREE.ShaderMaterial({ uniforms: { uLP: { value: new THREE.Vector3() }, uR: { value: 10 } }, side: THREE.DoubleSide,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: 'uniform vec3 uLP; uniform float uR; varying vec3 vW; void main(){ float d = clamp(length(vW - uLP) / uR, 0.0, 1.0); gl_FragColor = vec4(floor(d * 255.0) / 255.0, fract(d * 255.0), 0.0, 1.0); }' });
  const IDENT = new THREE.Matrix4();
  const lit = (o) => { Object.assign(o, { fogCol: U.fogCol, fogNear: U.fogNear, fogFar: U.fogFar, dynPos: U.dynPos, dynCol: U.dynCol, sunDir: U.sunDir, sunCol: U.sunCol, shadowMap: U.shadowMap, shadowMat: U.shadowMat, uHQ: U.uHQ, uTime: U.uTime, lpPos: U.lpPos, lpCol: U.lpCol });
    for (let i = 0; i < 8; i++) o['lpSh' + i] = U['lpSh' + i]; return o; };
  // how much snow settles on each surface when it is open to the sky: lower means more
  const COVER = { asphalt: 0.57, slab: 0.5, snow: 0.27, concrete: 0.42, crate: 0.4, wood: 0.4, metal_g: 0.36, metal_r: 0.36, metal_dark: 0.38, container: 0.36, car: 0.34, brick: 0.4, panel: 0.4 };
  // per surface: bump strength, roughness, grain scale per metre, scattering
  const MATL = { concrete: [0.9, 0.86, 7, 0], panel: [0.55, 0.8, 6, 0], brick: [1.2, 0.88, 9, 0], fbrick: [1.0, 0.86, 8, 0], asphalt: [1.0, 0.5, 5, 0], snow: [0.7, 0.55, 2.4, 1], slab: [0.9, 0.8, 7, 0],
    metal_g: [0.4, 0.36, 15, 0], metal_r: [0.4, 0.36, 15, 0], container: [0.4, 0.4, 14, 0], gdoor: [0.45, 0.42, 14, 0], metal_dark: [0.35, 0.34, 16, 0], pipe_y: [0.3, 0.3, 16, 0], shutter: [0.4, 0.4, 14, 0], car: [0.15, 0.16, 18, 0],
    crate: [0.9, 0.72, 10, 0], wood: [0.9, 0.7, 10, 0], door: [0.6, 0.6, 10, 0], tile: [0.5, 0.14, 12, 0], floor_tile: [0.5, 0.2, 10, 0], ceiling: [0.6, 0.9, 6, 0], warn: [0.4, 0.5, 12, 0] };
  // surfaces drawn in the refraction pass: tint, [bend, frost, ripple scale, organic outline]
  const REFR = { glass: [[0.5, 0.62, 0.7], [0.05, 0.25, 3.2, 0]], ice: [[0.72, 0.86, 1.0], [0.09, 1.0, 2.6, 1]], puddle: [[0.8, 0.85, 0.82], [0.05, 0.0, 1.6, 1]] };
  const SH = 2048, shadowRT = new THREE.WebGLRenderTarget(SH, SH, { depthTexture: new THREE.DepthTexture(SH, SH), minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  U.shadowMap.value = shadowRT.depthTexture; U.snowMap.value = Assets.tex('snow').tex; U.snowN.value = Assets.flatN();
  const shadowCam = new THREE.OrthographicCamera(-30, 30, 30, -30, 1, 150); shadowCam.layers.set(3);
  const shadowDepth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  let haloTexLate = null, grabRT = null, volRT = null; const grabU = { value: null }, resU = { value: new THREE.Vector2(640, 480) };
  const worldMats = {};
  function worldMat(name) {
    if (worldMats[name]) return worldMats[name];
    const T = Assets.tex(name), R = REFR[name];
    if (R) { const m = worldMats[name] = new THREE.ShaderMaterial({ uniforms: lit({ map: { value: T.tex }, grab: grabU, res: resU, uTint: { value: new THREE.Vector3(...R[0]) }, uR: { value: new THREE.Vector4(...R[1]) } }), vertexShader: VS_WORLD, fragmentShader: FS_REFR }); m.userData.refr = true; return m; }
    return worldMats[name] = new THREE.ShaderMaterial({
      uniforms: lit({ map: { value: T.tex }, nmap: { value: T.nrm || Assets.flatN() }, uHasN: { value: T.hd ? 1 : 0 }, snowMap: U.snowMap, snowN: U.snowN, uSnow: U.uSnow, uCover: { value: COVER[name] || 0.42 },
        emis: { value: T.emis }, uMatl: { value: new THREE.Vector4(...(MATL[name] || [0.7, 0.8, 8, 0])) } }),
      vertexShader: VS_WORLD, fragmentShader: FS_WORLD
    });
  }
  function modelMat(dynK, fogK, key) {
    return new THREE.ShaderMaterial({
      uniforms: lit({ map: { value: Assets.tex('grit').tex }, uLight: { value: new THREE.Vector3(0.3, 0.3, 0.3) }, uKey: { value: new THREE.Vector3(...key).normalize() },
        uDynK: { value: dynK }, uFogK: { value: fogK }, uFlat: { value: fogK }, uMul: { value: new THREE.Vector3(1, 1, 1) }, uAmb: U.amb, uEye: U.eye, uVMW: { value: IDENT }, uAdd: { value: new THREE.Vector3() } }),
      vertexShader: VS_MODEL, fragmentShader: FS_MODEL
    });
  }
  const postMat = new THREE.ShaderMaterial({
    uniforms: { tex: { value: null }, tDepth: { value: null }, tVol: { value: null }, uTan: { value: new THREE.Vector2(1, 1) }, uHQ: U.uHQ, uNear: { value: 0.05 }, uFar: { value: 500 },
      res: { value: new THREE.Vector2(640, 480) }, time: { value: 0 }, hurt: { value: 0 }, scope: { value: 0 }, dead: { value: 0 }, expo: { value: 1.6 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: FS_POST, depthTest: false, depthWrite: false
  });
  const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat); postQuad.frustumCulled = false; postScene.add(postQuad);
  const QVS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const fsQuad = (mat) => { const s = new THREE.Scene(), q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); q.frustumCulled = false; s.add(q); return s; };
  const copyMat = new THREE.ShaderMaterial({ uniforms: { tex: { value: null } }, vertexShader: QVS, fragmentShader: 'uniform sampler2D tex; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tex, vUv); }', depthTest: false, depthWrite: false });
  const copyScene = fsQuad(copyMat);
  const vec4s = (n) => Array.from({ length: n }, () => new THREE.Vector4(0, -99, 0, 0.01)), vec3s = (n) => Array.from({ length: n }, () => new THREE.Vector3());
  const volMat = new THREE.ShaderMaterial({ uniforms: { tDepth: { value: null }, shadowMap: U.shadowMap, shadowMat: U.shadowMat, uTan: postMat.uniforms.uTan, uCamMat: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
    fogCol: U.fogCol, sunDir: U.sunDir, sunCol: U.sunCol, uNear: postMat.uniforms.uNear, uFar: postMat.uniforms.uFar, uTime: U.uTime, uDens: { value: 0.014 }, vlPos: { value: vec4s(10) }, vlCol: { value: vec3s(10) }, dynPos: U.dynPos, dynCol: U.dynCol },
    vertexShader: QVS, fragmentShader: FS_VOL, depthTest: false, depthWrite: false });
  const volScene = fsQuad(volMat);
  const hazeMat = new THREE.ShaderMaterial({ uniforms: lit({ grab: grabU, res: resU, uK: { value: 1 } }), vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: FS_HAZE, depthWrite: false });
  const hazeGeo = new THREE.PlaneGeometry(1, 1);

  const skyMat = new THREE.ShaderMaterial({
    uniforms: { top: { value: new THREE.Vector3() }, hor: { value: new THREE.Vector3() }, moonDir: U.sunDir, uTime: U.uTime, uHQ: U.uHQ, uOpen: { value: 1 } }, side: THREE.BackSide, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }',
    fragmentShader: `uniform vec3 top, hor, moonDir; uniform float uTime, uHQ, uOpen; varying vec3 vP;
float h13(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h13(vec3(i, 1.0)), h13(vec3(i + vec2(1, 0), 1.0)), f.x), mix(h13(vec3(i + vec2(0, 1), 1.0)), h13(vec3(i + vec2(1, 1), 1.0)), f.x), f.y); }
void main(){ vec3 d = normalize(vP); float h = d.y; vec3 c = mix(hor, top, smoothstep(-0.04, 0.42, h));
  if (uHQ > 0.5 && uOpen > 0.5) {
    vec3 id = floor(d * 230.0); c += vec3(0.75, 0.82, 1.0) * step(0.9968, h13(id)) * smoothstep(0.04, 0.3, h) * (0.55 + 0.45 * sin(uTime * 2.0 + h13(id + 7.0) * 40.0)) * 0.9;
    float md = max(dot(d, moonDir), 0.0); vec3 halo = vec3(0.3, 0.36, 0.5) * pow(md, 200.0) * 0.6 + vec3(0.1, 0.13, 0.2) * pow(md, 14.0) * 0.4;
    c += vec3(0.95, 0.96, 1.0) * smoothstep(0.99925, 0.9995, md) * 1.7 + halo;
    // one cloud deck overhead, drifting, lit silver near the moon and sodium orange over the city
    vec2 uv = d.xz / max(h + 0.14, 0.06) * 0.85 + vec2(uTime * 0.006, uTime * 0.0035);
    float cl = vn(uv) * 0.5 + vn(uv * 2.1 + 3.0) * 0.28 + vn(uv * 4.3 + 9.0) * 0.14 + vn(uv * 8.7) * 0.08; cl = smoothstep(0.46, 0.74, cl) * smoothstep(-0.03, 0.16, h);
    vec3 cc = mix(hor * 1.6, vec3(0.1, 0.115, 0.16), smoothstep(0.0, 0.5, h)) + vec3(0.4, 0.45, 0.56) * pow(md, 5.0) * 0.45;
    c = mix(c, cc, cl * 0.85);
  }
  gl_FragColor = vec4(c, 1.0); }`
  });
  // the city beyond the map: dark blocks with lit windows, sinking into haze
  const skylineMat = new THREE.ShaderMaterial({ uniforms: { map: { value: Assets.tex('panel').tex }, uAmb: U.amb, hor: skyMat.uniforms.hor },
    vertexShader: 'varying vec2 vUv; varying float vD; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform sampler2D map; uniform vec3 uAmb, hor; varying vec2 vUv; varying float vD; void main(){ vec3 t = texture2D(map, vUv).rgb; float e = smoothstep(0.5, 0.72, dot(t, vec3(0.3, 0.59, 0.11))), hz = clamp(vD / 230.0, 0.0, 1.0) * 0.7 + 0.22; vec3 c = mix(t * uAmb * 1.3, t * 0.95, e); gl_FragColor = vec4(mix(c, hor * 1.05, hz * (1.0 - e * 0.55)), 1.0); }' });
  function buildSkyline(def, seed) {
    const p = [], u = [], ix = [], rnd = (() => { let s = seed * 9301 + 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })(), beacons = [];
    const quad = (a, b, c, d, w, h) => { const o = p.length / 3; p.push(...a, ...b, ...c, ...d); u.push(0, 0, w / 12, 0, w / 12, h / 6, 0, h / 6); ix.push(o, o + 1, o + 2, o, o + 2, o + 3, o, o + 2, o + 1, o, o + 3, o + 2); };
    const block = (cx, cz, w, d, h) => { const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y0 = -2;
      quad([x0, y0, z1], [x1, y0, z1], [x1, h, z1], [x0, h, z1], w, h); quad([x1, y0, z0], [x0, y0, z0], [x0, h, z0], [x1, h, z0], w, h);
      quad([x1, y0, z1], [x1, y0, z0], [x1, h, z0], [x1, h, z1], d, h); quad([x0, y0, z0], [x0, y0, z1], [x0, h, z1], [x0, h, z0], d, h); };
    const N = 30, base = Math.max(def.half[0], def.half[1]);
    for (let k = 0; k < N; k++) {
      const a = (k + rnd() * 0.7) / N * Math.PI * 2, R = base + 42 + rnd() * 95, long = 22 + rnd() * 34, h = Math.round((15 + rnd() * 33) / 3) * 3, alongX = Math.abs(Math.sin(a)) > 0.6;
      block(Math.cos(a) * R, Math.sin(a) * R, alongX ? long : 12, alongX ? 12 : long, h);
    }
    for (let k = 0; k < 3; k++) { const a = rnd() * 6.28, R = base + 70 + rnd() * 60, h = 55 + rnd() * 30, x = Math.cos(a) * R, z = Math.sin(a) * R; block(x, z, 4, 4, h); beacons.push([x, h + 1, z]); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); geo.setIndex(ix);
    const grp = new THREE.Group(), m = new THREE.Mesh(geo, skylineMat); m.frustumCulled = false; grp.add(m); grp.userData.beacons = [];
    for (const b of beacons) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexLate(), color: 0xff2a1a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); s.position.set(b[0], b[1], b[2]); s.scale.set(7, 7, 1); grp.add(s); grp.userData.beacons.push(s); }
    return grp;
  }
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 16, 10), skyMat); sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);

  function resize() {
    const w = Math.max(2, innerWidth), h = Math.max(2, innerHeight);
    renderer.setSize(w, h, false);
    const rh = S.res > 0 ? Math.min(S.res, h) : h, rw = Math.max(2, Math.round(rh * w / h));
    if (rt) { rt.depthTexture.dispose(); rt.dispose(); grabRT.dispose(); volRT.dispose(); }
    rt = new THREE.WebGLRenderTarget(rw, rh, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true, depthTexture: new THREE.DepthTexture(rw, rh) });
    grabRT = new THREE.WebGLRenderTarget(rw, rh, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    volRT = new THREE.WebGLRenderTarget(Math.max(2, rw >> 1), Math.max(2, rh >> 1), { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    grabU.value = grabRT.texture; resU.value.set(rw, rh); postMat.uniforms.tDepth.value = volMat.uniforms.tDepth.value = rt.depthTexture; postMat.uniforms.tVol.value = volRT.texture;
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

  const vmMat = modelMat(0, 0, [0.4, 0.8, 0.45]); vmMat.uniforms.uVMW = U.camW;      // the gun lives in camera space; this puts its lighting in the world
  // every opponent in the match: one in 1v1, up to three in a free for all
  const ENE = [], TINTS = [[1, 1, 1], [1.2, 0.8, 0.66], [0.68, 0.9, 1.25]]; let tintN = 0;
  // a skinned body material that shares the plain one's uniforms, so tint and lighting updates reach both
  const rigMatFor = (mat) => () => new THREE.ShaderMaterial({ uniforms: Object.assign({}, mat.uniforms, { tmap: { value: Human.tex }, nmap: { value: Human.nrm } }), vertexShader: VS_RIG, fragmentShader: FS_RIG });
  function setModel(o, rig) {
    if (o.model) { scene.remove(o.model.root); o.model.root.traverse(m => { if (m.geometry && !m.isSkinnedMesh) m.geometry.dispose(); }); if (o.model.dispose) o.model.dispose(); }
    const model = rig ? Human.make(o.mat, rigMatFor(o.mat)) : Models.soldier(o.mat); model.root.traverse(q => q.layers.enable(3)); model.root.rotation.order = 'YXZ'; scene.add(model.root); o.model = model;
  }
  function mkEnemy(id) {
    const mat = modelMat(1, 1, [0.3, 0.8, 0.5]); mat.uniforms.uFlat.value = 0; mat.uniforms.uMul.value.set(...TINTS[tintN++ % TINTS.length]);
    const o = { id, e: mkEnt(), mat, model: null, L: [0.3, 0.3, 0.3], snaps: [], lastEv: -1, seen: null, name: 'ENEMY', kills: 0, streak: 0, step: 0, bot: false };
    setModel(o, Human.ready); ENE.push(o); return o;
  }
  function dropEnemy(o) {
    scene.remove(o.model.root); o.model.root.traverse(m => { if (m.geometry && !m.isSkinnedMesh) m.geometry.dispose(); }); if (o.model.dispose) o.model.dispose(); o.mat.dispose();
    const i = ENE.indexOf(o); if (i >= 0) ENE.splice(i, 1);
  }
  const sameId = (a, b) => a != null && b != null && String(a) === String(b);
  const vmHolder = new THREE.Group(); vmScene.add(vmHolder);
  const flashMat = new THREE.MeshBasicMaterial({ map: Assets.flash(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const haloTex = Assets.halo(); haloTexLate = () => haloTex;
  const flameSprite = (s) => { const f = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: 0xffa23c, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); f.scale.set(s, s, 1); return f; };
  const vmFlame = flameSprite(0.11), VM = [];
  // The weapons in your own hands. Built once with drawn arms, then again without them when the rigged arms have loaded.
  function buildVM(noArms) {
    for (const v of VM) { vmHolder.remove(v.g); v.g.traverse(q => { if (q.geometry) q.geometry.dispose(); }); }
    VM.length = 0; Models.setNoArms(noArms);
    if (noArms) for (const w of WEAPONS) { const sp = Guns.SPEC[w.id]; if (sp) { w.muz = sp.muz; w.vAds = [w.vAds[0], -sp.sight, w.vAds[2]]; } }     // the detailed guns bring their own muzzle and sight line
    WEAPONS.forEach((w, i) => {
      const v = Models.weapon(i, vmMat, true, noArms); vmHolder.add(v.g); v.g.visible = false;
      if (!w.melee && !w.thrown) { v.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), flashMat); v.flash.position.set(w.muz[0], w.muz[1], w.muz[2] - 0.06); v.flash.visible = false; v.g.add(v.flash); }
      if (noArms && v.larm) v.larm.visible = false;
      VM.push(v);
    });
    Models.setNoArms(false);
    VM[KNIFE].g.rotation.set(0.2, 0.35, -0.3); VM[MOLOTOV].g.rotation.set(0.12, 0.3, -0.18);
    vmFlame.position.set(...VM[MOLOTOV].tip); VM[MOLOTOV].g.add(vmFlame);
  }
  buildVM(false);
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
    const o = Models.weapon(MOLOTOV, propMat, false), fl = flameSprite(0.5); fl.position.set(...o.tip); o.g.add(fl); o.g.scale.setScalar(1.3); o.g.position.set(x, y, z); o.g.traverse(q => { if (q.isMesh) q.layers.enable(3); }); scene.add(o.g);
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
    const haze = new THREE.Mesh(hazeGeo, hazeMat); haze.scale.set(MW.radius * 2.8, 4.2, 1); haze.position.set(x, y + 2.0, z); haze.layers.set(2); haze.renderOrder = 9; scene.add(haze);
    FIRES.push({ x, y, z, owner, t: MW.burn, tick: 0.05, n: 0, glow, haze });
    Snd.smash(distTo(x, y, z), panOf(x, z));
    FX.puff(x, y + 0.2, z, 0, 1, 0, 26, 1.0, 0.6, 0.2, 5, 9, 0.5); FX.puff(x, y + 0.1, z, 0, 0.6, 0, 14, 0.2, 0.42, 0.24, 4, 12, 0.6);
  }
  function dropFire(f) { scene.remove(f.glow); scene.remove(f.haze); f.glow.material.dispose(); const i = FIRES.indexOf(f); if (i >= 0) FIRES.splice(i, 1); }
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
      f.haze.quaternion.copy(cam.quaternion);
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
  // render each lamp's cube shadow map once; the world does not move, so they never need redoing
  function bakeLamps(W) {
    const gl = renderer.getContext(); gl.depthRange(0, 1); scene.updateMatrixWorld(true); scene.overrideMaterial = distMat; renderer.autoClear = true; renderer.setClearColor(0xffffff, 1);
    for (let i = 0; i < 8; i++) {
      const L = W.lamps[i]; if (!L) { U.lpPos.value[i].set(0, -99, 0, 0.01); U.lpCol.value[i].set(0, 0, 0); continue; }
      const c = lampCam[i], far = L.r * 1.05; c.position.set(L.p[0], L.p[1], L.p[2]); c.children.forEach(q => { q.far = far; q.updateProjectionMatrix(); });
      distMat.uniforms.uLP.value.set(L.p[0], L.p[1], L.p[2]); distMat.uniforms.uR.value = far; c.update(renderer, scene);
      U.lpPos.value[i].set(L.p[0], L.p[1], L.p[2], L.r); U.lpCol.value[i].set(L.c[0] * L.i, L.c[1] * L.i, L.c[2] * L.i);
    }
    scene.overrideMaterial = null; renderer.autoClear = false; renderer.setRenderTarget(null);
  }
  function loadMap(i) {
    if (G.worldMesh) { scene.remove(G.worldMesh); G.worldMesh.traverse(o => { if (o.geometry) o.geometry.dispose(); }); }
    if (G.halos) { scene.remove(G.halos); G.halos.traverse(o => { if (o.material) o.material.dispose(); }); }
    const def = Maps.LIST[i], W = G.world = new Maps.World(def); G.mapIdx = i;
    G.worldMesh = W.buildMesh(worldMat); scene.add(G.worldMesh); G.refrN = 0;
    for (const q of G.worldMesh.children) { if (q.material.userData.refr) { q.layers.set(2); G.refrN++; } else if (Assets.tex(q.userData.tex).emis !== 3) { q.layers.enable(3); q.layers.enable(4); } }
    U.uSnow.value = def.snow ? 1 : 0; U.amb.value.set(def.amb[0] * 1.25, def.amb[1] * 1.25, def.amb[2] * 1.25); bakeLamps(W);
    G.sun = null;
    if (def.sun) {       // moonlight: one shadow map covers the whole yard
      const d = new THREE.Vector3(...def.sun).normalize(), R = Math.hypot(def.half[0], def.half[1]) + 9; U.sunDir.value.copy(d); G.sun = def.sunCol || [0.085, 0.112, 0.185];
      shadowCam.left = -R; shadowCam.right = R; shadowCam.top = R; shadowCam.bottom = -R; shadowCam.position.copy(d).multiplyScalar(75).add(new THREE.Vector3(0, 2, 0)); shadowCam.lookAt(0, 2, 0);
      shadowCam.updateProjectionMatrix(); shadowCam.updateMatrixWorld(true); shadowCam.matrixWorldInverse.copy(shadowCam.matrixWorld).invert();
      U.shadowMat.value.multiplyMatrices(shadowCam.projectionMatrix, shadowCam.matrixWorldInverse);
    }
    const VL = W.lights.filter(L => L.i > 0).sort((a, b) => b.i * b.r - a.i * a.r), vp = volMat.uniforms.vlPos.value, vc = volMat.uniforms.vlCol.value;
    for (let k = 0; k < 10; k++) { const L = VL[k]; if (L) { vp[k].set(L.p[0], L.p[1], L.p[2], L.r * 1.1); vc[k].set(L.c[0] * L.i, L.c[1] * L.i, L.c[2] * L.i); } else { vp[k].set(0, -99, 0, 0.01); vc[k].set(0, 0, 0); } }
    volMat.uniforms.uDens.value = def.indoor ? 0.008 : 0.012;
    G.halos = new THREE.Group(); G.flickHalo = null;
    for (const L of W.lights) {
      if (L.fx === 'none' || (L.i <= 0 && !L.flicker)) continue;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: new THREE.Color(L.c[0], L.c[1], L.c[2]), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.5 }));
      const sc = 1.5 + (L.i || 0.6) * 1.7; s.position.set(L.p[0], L.p[1] + 0.1, L.p[2]); s.scale.set(sc, sc, 1); G.halos.add(s);
      if (L.flicker) G.flickHalo = s;
    }
    scene.add(G.halos);
    U.fogCol.value.setRGB(def.fog[0][0], def.fog[0][1], def.fog[0][2]); U.fogNear.value = def.fog[1]; U.fogFar.value = def.fog[2];
    skyMat.uniforms.top.value.set(...def.sky[0]); skyMat.uniforms.hor.value.set(...def.sky[1]); skyMat.uniforms.uOpen.value = def.indoor ? 0 : 1;
    if (G.skyline) { scene.remove(G.skyline); G.skyline.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.isSprite) o.material.dispose(); }); G.skyline = null; }
    if (!def.indoor) { G.skyline = buildSkyline(def, i + 3); scene.add(G.skyline); }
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
    const fk = G.fireK || 0, sd = U.sunDir.value, sc = G.sun;
    const inSun = sc && S.gfx && !G.world.blocked(P.x, P.y + 1.4, P.z, P.x + sd.x * 70, P.y + 1.4 + sd.y * 70, P.z + sd.z * 70) ? 1 : 0; G.sunVis = (G.sunVis || 0) + (inSun - (G.sunVis || 0)) * Math.min(1, dt * 7);
    const sv = 0; vmMat.uniforms.uAdd.value.set(f0 * 0.5 + fk * 0.5, f0 * 0.38 + fk * 0.22, f0 * 0.2 + fk * 0.06);
    vmMat.uniforms.uLight.value.set(vmL[0] + f0 * 0.5 + fk * 0.55 + (sc ? sc[0] * sv : 0), vmL[1] + f0 * 0.38 + fk * 0.24 + (sc ? sc[1] * sv : 0), vmL[2] + f0 * 0.2 + fk * 0.06 + (sc ? sc[2] * sv : 0));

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
    if (G.fpArms) { vmHolder.updateMatrixWorld(true); Human.poseArms(G.fpArms, v, wi, dt); }
    const scoped = W.scope && P.adsT > 0.93 && P.alive;
    G.showVM = P.alive && !scoped;
    postMat.uniforms.scope.value = scoped ? 1 : 0;
    G.hurt = Math.max(0, G.hurt - dt * 1.1);
    postMat.uniforms.hurt.value = Math.min(1, G.hurt + (P.alive ? Math.max(0, (45 - P.hp) / 90) : 0.6));
    postMat.uniforms.dead.value = G.deadK;

    // enemy
    for (const o of ENE) {
      const e = o.e, m = o.model;
      m.root.position.set(e.x, e.y, e.z); m.root.rotation.y = e.yaw; if (m.rig) Human.pose(m, e, dt); else Models.poseSoldier(m, e, dt);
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
    const gl = renderer.getContext(), hq = S.gfx > 0, sun = hq && G.sun;
    if (G.skyline) for (const b of G.skyline.userData.beacons) b.material.opacity = (G.time % 2.4) < 1.2 ? 0.9 : 0.12;
    U.uHQ.value = hq ? 1 : 0; U.uTime.value = G.time % 1000; cam.updateMatrixWorld(); U.eye.value.copy(cam.position); U.camW.value.copy(cam.matrixWorld); if (sun) U.sunCol.value.set(sun[0], sun[1], sun[2]); else U.sunCol.value.set(0, 0, 0);
    FLAME.mat.uniforms.scale.value = rt.height / (2 * Math.tan(cam.fov * DEG / 2));
    if (sun) {      // depth from the moon's point of view
      gl.depthRange(0, 1); scene.overrideMaterial = shadowDepth; renderer.setRenderTarget(shadowRT); renderer.setClearColor(0xffffff, 1); renderer.clear(); renderer.render(scene, shadowCam); scene.overrideMaterial = null;
    }
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 1); renderer.clear();
    // the world keeps the far nine tenths of the depth range and the gun the near tenth, so one depth texture holds both
    gl.depthRange(0.1, 1); cam.layers.set(0); renderer.render(scene, cam);
    if (G.refrN > 0 || FIRES.length) {      // copy what is drawn so far, then draw the surfaces that bend it
      gl.depthRange(0, 1); copyMat.uniforms.tex.value = rt.texture; renderer.setRenderTarget(grabRT); renderer.render(copyScene, postCam);
      renderer.setRenderTarget(rt); gl.depthRange(0.1, 1); cam.layers.set(2); renderer.render(scene, cam); cam.layers.set(0);
    }
    if (G.showVM && G.state === 'play') { gl.depthRange(0, 0.1); renderer.render(vmScene, vmCam); }
    gl.depthRange(0, 1);
    if (hq) {
      const tn = Math.tan(cam.fov * DEG / 2); postMat.uniforms.uTan.value.set(tn * cam.aspect, tn); volMat.uniforms.uCamMat.value.copy(cam.matrixWorld); volMat.uniforms.uCamPos.value.copy(cam.position);
      renderer.setRenderTarget(volRT); renderer.render(volScene, postCam);
    }
    renderer.setRenderTarget(null); renderer.render(postScene, postCam);
  }
  // drop to low graphics on machines that cannot hold a playable frame rate, unless the player chose High themselves
  let slowSum = 0, slowN = 0;
  function watchSpeed(raw) {
    if (!S.gfx || S.gfxLock || G.state !== 'play' || raw > 1) return;      // gaps over a second are a hidden tab, not a slow machine
    slowSum += raw; slowN++;
    if (slowSum > 4) { if (slowN / slowSum < 36) { S.gfx = 0; if (!S.res || S.res > 720) { S.res = 720; resize(); } saveS(); syncMenu(); feed('GRAPHICS SET TO LOW FOR SPEED · CHANGE IT IN SETTINGS'); } slowSum = slowN = 0; }
  }
  let last = 0;
  function frame(ms) {
    requestAnimationFrame(frame);
    const raw = (ms - last) / 1000, dt = Math.min(0.05, Math.max(0.001, raw)); last = ms; watchSpeed(raw);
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
    document.querySelectorAll('#gfx button, #gfx2 button').forEach(e => e.classList.toggle('on', +e.dataset.i === S.gfx));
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
    document.querySelectorAll('#gfx button, #gfx2 button').forEach(b => b.onclick = () => { S.gfx = +b.dataset.i; S.gfxLock = S.gfx; saveS(); syncMenu(); });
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
    Human.load('models/', () => { for (const o of ENE) setModel(o, true); buildVM(true); G.fpArms = Human.makeArms(rigMatFor(vmMat)); vmScene.add(G.fpArms.root); G.rigOn = 1; });
    Assets.loadHD('tex/', (name, T) => {
      const m = worldMats[name]; if (m && m.uniforms.uHasN) { m.uniforms.map.value = T.tex; m.uniforms.nmap.value = T.nrm; m.uniforms.uHasN.value = 1; }
      if (name === 'snow') { U.snowMap.value = T.tex; U.snowN.value = T.nrm; }
      if (name === 'panel') skylineMat.uniforms.map.value = T.tex;
      G.hdN = (G.hdN || 0) + 1;
    });
    Net.onChange = syncNet; Net.init(); syncNet(); syncMenu();
  }

  /* ---------------- boot ---------------- */
  resize(); loadMap(S.map); buildMenu();
  window.GF = { get E() { return E; }, ENE, G, P, S, I, keys, Bot, Net, FX, FLAME, MOL, FIRES, Snd, WEAPONS, cam, renderer, U, shadowRT, THREE_: THREE, throwMolotov, startFire, molotovUpdate, vmMat, VM, vmHolder, U, postMat, think, startMatch, quit, loadMap, update, draw, damageMe, switchSlot, curW };
  if (!G.test) requestAnimationFrame(t => { last = t; requestAnimationFrame(frame); });
})();
