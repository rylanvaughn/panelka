'use strict';
/* Detailed weapon models, built to the real guns' measurements (metres). Barrel along -Z, +Y up, +X to the shooter's right,
   origin at the top of the firing grip. Each also says how it is held: GRASP gives, for either hand, the centre of what the
   hand closes round (c), the line of the knuckles from index to little finger (a), the way the palm faces (n) and the
   radius of the thing gripped (r). The rigged hands are solved from those, so the fingers close on the gun itself. */
const Guns = (() => {
  const MB = Models.MB, PI = Math.PI, M4 = THREE.Matrix4, ID = new M4();
  const C = { blued: 0x15171a, park: 0x1f2124, steel: 0x33373b, worn: 0x5d6368, wood: 0x4a2410, wood2: 0x552a11, walnut: 0x3d2311, bake: 0x4d1e0e, poly: 0x141516, poly2: 0x1d1e20, rubber: 0x0d0d0d, brass: 0xa07b2a, shell: 0x7a1611, glass: 0x070c14, white: 0xb9bcbe };
  for (const k of ['poly', 'poly2', 'rubber', 'bake', 'shell']) Models.setMat(C[k], 0.75);
  const sgn = (v) => v < 0 ? -1 : 1;
  /* A lofted solid: rings [z, y, width, height, squareness] joined into one smooth skin. squareness 2 is an ellipse, 6 or more is a box with soft edges.
     perp: stand each ring square to the path (for grips and magazines that run downward); otherwise rings stay upright. */
  function loft(mb, rings, col, o) {
    o = o || {}; const S = o.seg || 18, x0 = o.x || 0, P = [], I = [], n = rings.length;
    for (let i = 0; i < n; i++) {
      const r = rings[i], a = rings[Math.max(0, i - 1)], b = rings[Math.min(n - 1, i + 1)]; let uz = 0, uy = 1;
      if (o.perp) { let tz = b[0] - a[0], ty = b[1] - a[1]; const l = Math.hypot(tz, ty) || 1; tz /= l; ty /= l; uz = -ty; uy = tz; if (uz < 0) { uz = -uz; uy = -uy; } }
      const e = 2 / (r[4] || 2.6);
      for (let j = 0; j < S; j++) { const t = j / S * 2 * PI, ca = Math.cos(t), sa = Math.sin(t), ex = sgn(ca) * Math.pow(Math.abs(ca), e) * r[2] / 2, eh = sgn(sa) * Math.pow(Math.abs(sa), e) * r[3] / 2; P.push(x0 + ex, r[1] + eh * uy, r[0] + eh * uz); }
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < S; j++) { const a = i * S + j, b = i * S + (j + 1) % S, c = a + S, d = b + S; I.push(a, b, c, b, d, c); }
    for (const [i, flip] of [[0, false], [n - 1, true]]) {                                                              // flat ends, with their own vertices so the rim stays crisp
      const base = P.length / 3; let cx = 0, cy = 0, cz = 0; for (let j = 0; j < S; j++) { const k = (i * S + j) * 3; P.push(P[k], P[k + 1], P[k + 2]); cx += P[k]; cy += P[k + 1]; cz += P[k + 2]; }
      P.push(cx / S, cy / S, cz / S); const ce = base + S; for (let j = 0; j < S; j++) { const a = base + j, b = base + (j + 1) % S; if (flip) I.push(a, b, ce); else I.push(b, a, ce); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
    // make sure the skin faces outward
    const N = g.attributes.normal, r0 = rings[0], dx = P[0] - x0, dy = P[1] - r0[1], dz = P[2] - r0[0];
    if (N.getX(0) * dx + N.getY(0) * dy + N.getZ(0) * dz < 0) { for (let k = 0; k < I.length; k += 3) { const t = I[k]; I[k] = I[k + 1]; I[k + 1] = t; } g.setIndex(I); g.computeVertexNormals(); }
    mb.addM(g, col, ID, o.wood); return mb;
  }
  const tube = (mb, r, z0, z1, y, col, x, r2) => mb.add(new THREE.CylinderGeometry(r2 || r, r, Math.abs(z1 - z0), 20), col, x || 0, y, (z0 + z1) / 2, PI / 2, 0, 0);   // round bar along the barrel line; r2 is the rear radius
  const pin = (mb, r, w, y, z, col, x) => mb.add(new THREE.CylinderGeometry(r, r, w, 10), col, x || 0, y, z, 0, 0, PI / 2);                                           // cross pin through the width
  const arc = (zc, yc, rad, t0, t1, n, f) => { const out = []; for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n; out.push(f(zc + rad * Math.cos(t), yc - rad * Math.sin(t), t)); } return out; };

  const BUILD = {
    // AKM: 880 mm overall, 415 mm barrel, stamped receiver, laminated wood, ribbed steel magazine
    ak(mat) {
      const g = new THREE.Group(), b = new MB();
      loft(b, [[0.072, 0.018, 0.033, 0.052, 9], [-0.19, 0.018, 0.033, 0.052, 9]], C.park);                                              // receiver
      loft(b, [[0.064, 0.05, 0.0335, 0.03, 2.4], [-0.148, 0.05, 0.0335, 0.03, 2.4]], C.park);                                           // dust cover, arched
      for (let i = 0; i < 5; i++) loft(b, [[0.046 - i * 0.042, 0.0505, 0.0345, 0.031, 2.4], [0.04 - i * 0.042, 0.0505, 0.0345, 0.031, 2.4]], C.park);      // cover ribs
      b.prof([[-0.148, 0.04], [-0.148, 0.064], [-0.165, 0.068], [-0.202, 0.066], [-0.202, 0.04]], 0.03, C.park)                         // rear sight block
        .box(0.011, 0.0035, 0.066, C.blued, 0, 0.0725, -0.2, 0.05).box(0.015, 0.012, 0.007, C.blued, 0, 0.0745, -0.168)                // sight leaf and notch plate
        .box(0.035, 0.05, 0.022, C.park, 0, 0.019, -0.199)                                                                             // front trunnion
        .box(0.0015, 0.011, 0.105, C.blued, 0.0175, 0.012, -0.055, 0, 0, 0).box(0.003, 0.014, 0.012, C.blued, 0.019, 0.008, -0.108)    // selector lever and its tab
        .box(0.002, 0.016, 0.07, C.blued, 0.0168, 0.036, -0.1)                                                                         // bolt carrier seen through the port
        .prof([[0.014, -0.008], [-0.056, -0.008], [-0.056, -0.012], [-0.05, -0.012], [0.002, -0.046], [0.03, -0.046], [0.03, -0.042], [0.004, -0.042], [-0.045, -0.012], [0.014, -0.012]], 0.014, C.park, 0, 0.001)   // trigger guard
        .box(0.005, 0.024, 0.005, C.blued, 0, -0.022, -0.012, 0.35).box(0.011, 0.026, 0.005, C.blued, 0, -0.024, -0.05, -0.3);         // trigger, magazine catch
      pin(b, 0.0045, 0.03, 0.036, -0.088, C.blued, 0.03); pin(b, 0.0062, 0.006, 0.036, -0.088, C.blued, 0.046);                         // charging handle
      for (const [y, z] of [[0.034, -0.15], [0.004, -0.172], [0.034, 0.05], [0.004, 0.03], [0.006, -0.03], [0.022, -0.006], [0.03, -0.118]]) pin(b, 0.0028, 0.0345, y, z, C.steel);   // rivets and axis pins
      loft(b, [[-0.203, 0.006, 0.038, 0.044, 3.2], [-0.235, 0.004, 0.047, 0.05, 3], [-0.3, 0.004, 0.049, 0.05, 3], [-0.345, 0.008, 0.04, 0.042, 3.2]], C.wood, { wood: true });   // lower handguard with its palm swell
      loft(b, [[-0.206, 0.051, 0.036, 0.03, 2.2], [-0.334, 0.051, 0.034, 0.028, 2.2]], C.wood2, { wood: true });                         // gas tube cover
      for (const s of [-1, 1]) for (const z of [-0.245, -0.292]) b.box(0.002, 0.007, 0.028, C.blued, s * 0.0245, 0.018, z);              // cooling slots
      b.box(0.04, 0.06, 0.008, C.park, 0, 0.026, -0.349).box(0.037, 0.03, 0.007, C.park, 0, 0.05, -0.2045);                              // handguard retainers
      tube(b, 0.0078, -0.19, -0.556, 0.022, C.blued); tube(b, 0.0072, -0.334, -0.378, 0.051, C.park);                                   // barrel, gas tube
      b.prof([[-0.372, 0.014], [-0.372, 0.06], [-0.392, 0.06], [-0.412, 0.03], [-0.412, 0.014]], 0.022, C.park)                          // gas block
        .prof([[-0.512, 0.013], [-0.512, 0.046], [-0.538, 0.046], [-0.546, 0.013]], 0.02, C.park);                                      // front sight base
      for (const s of [-1, 1]) b.prof([[-0.516, 0.044], [-0.514, 0.07], [-0.52, 0.082], [-0.532, 0.082], [-0.538, 0.07], [-0.536, 0.044]], 0.0028, C.park, s * 0.0095 - 0.0014, 0.0005);   // sight ears
      b.add(new THREE.CylinderGeometry(0.0014, 0.0018, 0.03, 8), C.blued, 0, 0.065, -0.526);                                             // front post, top at the sight line
      tube(b, 0.0105, -0.548, -0.566, 0.022, C.blued); b.prof([[-0.566, 0.0115], [-0.566, 0.0325], [-0.572, 0.0325], [-0.588, 0.0115]], 0.02, C.blued, 0, 0.004);   // muzzle nut and slant brake
      tube(b, 0.0024, -0.352, -0.552, 0.007, C.steel); b.box(0.01, 0.012, 0.022, C.park, 0, 0.006, -0.4);                                // cleaning rod, bayonet lug
      b.tor(0.007, 0.0017, C.steel, -0.016, 0.024, -0.392, 0, PI / 2, 0).tor(0.008, 0.0018, C.steel, -0.02, -0.03, 0.255, 0, PI / 2, 0);   // sling loops
      loft(b, [[0.026, -0.004, 0.027, 0.036, 3.4], [0.034, -0.03, 0.028, 0.04, 3], [0.049, -0.075, 0.029, 0.043, 3], [0.057, -0.1, 0.029, 0.045, 3.6]], C.bake, { perp: true });   // pistol grip
      pin(b, 0.004, 0.0295, -0.052, 0.042, C.steel);
      loft(b, [[0.07, 0.02, 0.031, 0.044, 3.4], [0.11, 0.012, 0.033, 0.05, 3], [0.2, -0.004, 0.035, 0.072, 3], [0.298, -0.02, 0.036, 0.104, 3.4]], C.wood, { wood: true });   // stock
      loft(b, [[0.298, -0.02, 0.037, 0.106, 4], [0.304, -0.02, 0.037, 0.106, 4]], C.park); b.box(0.034, 0.05, 0.012, C.park, 0, 0.02, 0.074);   // butt plate, rear trunnion tang
      g.add(b.mesh(mat));
      const m = new MB(), Rm = 0.205, zc = -0.079 - Rm, yc = 0.0;
      loft(m, [[-0.079, 0.012, 0.025, 0.06, 6]].concat(arc(zc, yc, Rm, 0, 0.86, 9, (z, y) => [z, y, 0.026, 0.064, 6])), C.blued, { perp: true });
      for (const dr of [-0.017, 0.004, 0.022]) loft(m, arc(zc, yc, Rm + dr, 0.1, 0.8, 8, (z, y) => [z, y, 0.0285, 0.009, 3]), C.blued, { perp: true });   // pressed ribs
      loft(m, arc(zc, yc, Rm, 0.845, 0.875, 1, (z, y) => [z, y, 0.029, 0.07, 6]), C.park, { perp: true });                               // floor plate
      const mag = m.mesh(mat); g.add(mag); const larm = new THREE.Group(); g.add(larm);
      return { g, mag, larm };
    },
    // Uzi: 470 mm with the stock folded, 260 mm barrel, magazine up through the grip
    uzi(mat) {
      const g = new THREE.Group(), b = new MB();
      loft(b, [[0.168, 0.032, 0.04, 0.064, 10], [-0.186, 0.032, 0.04, 0.064, 10]], C.park);                                              // receiver
      loft(b, [[0.16, 0.066, 0.036, 0.008, 5], [-0.18, 0.066, 0.036, 0.008, 5]], C.park);                                                // top cover
      for (let i = 0; i < 4; i++) for (const s of [-1, 1]) b.box(0.0016, 0.006, 0.05, C.blued, s * 0.0203, 0.046, 0.12 - i * 0.085);    // stiffening ribs
      b.box(0.012, 0.014, 0.026, C.poly, 0, 0.078, -0.045).box(0.004, 0.004, 0.2, C.blued, 0, 0.0705, -0.02)                            // cocking knob in its slot
        .box(0.002, 0.02, 0.05, C.blued, 0.0203, 0.04, -0.03);                                                                           // ejection port
      for (const [z, w] of [[-0.165, 1], [0.145, 1]]) for (const s of [-1, 1]) b.prof([[z - 0.012, 0.068], [z - 0.012, 0.086], [z - 0.008, 0.094], [z + 0.008, 0.094], [z + 0.012, 0.086], [z + 0.012, 0.068]], 0.003, C.park, s * 0.012 - 0.0015, 0.0006);   // sight ears
      b.add(new THREE.CylinderGeometry(0.0015, 0.002, 0.02, 8), C.blued, 0, 0.082, -0.165).box(0.012, 0.012, 0.003, C.blued, 0, 0.086, 0.145);   // front post, rear aperture
      tube(b, 0.0165, -0.186, -0.212, 0.03, C.park); tube(b, 0.014, -0.212, -0.222, 0.03, C.blued); tube(b, 0.008, -0.222, -0.296, 0.03, C.blued);   // barrel nut, barrel
      loft(b, [[-0.05, -0.006, 0.046, 0.034, 4], [-0.11, -0.008, 0.047, 0.038, 4], [-0.168, -0.004, 0.044, 0.03, 4]], C.poly2);            // fore grip panels
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) b.box(0.002, 0.022, 0.006, C.poly, s * 0.0238, -0.008, -0.07 - i * 0.02);     // fore grip grooves
      loft(b, [[0.022, 0.002, 0.034, 0.05, 5], [0.024, -0.06, 0.035, 0.05, 4.5], [0.027, -0.118, 0.036, 0.052, 5]], C.poly2, { perp: true });   // grip frame
      b.box(0.012, 0.07, 0.006, C.blued, 0, -0.05, 0.05, 0.02)                                                                           // grip safety
        .prof([[0.0, -0.002], [-0.05, -0.002], [-0.05, -0.006], [-0.044, -0.006], [-0.006, -0.04], [0.004, -0.04], [0.004, -0.036], [-0.004, -0.036], [-0.038, -0.006], [0.0, -0.006]], 0.012, C.park, 0, 0.001)
        .box(0.005, 0.02, 0.005, C.blued, 0, -0.018, -0.018, 0.3).box(0.003, 0.008, 0.02, C.poly, -0.0205, 0.004, 0.0);                  // trigger, selector
      for (const s of [-1, 1]) { b.limb([s * 0.017, 0.004, 0.168], [s * 0.017, -0.012, 0.02], 0.003, 0.003, C.blued, 6); b.limb([s * 0.017, -0.012, 0.02], [s * 0.014, -0.03, -0.12], 0.003, 0.003, C.blued, 6); }   // folded stock struts
      b.box(0.04, 0.028, 0.006, C.blued, 0, -0.03, -0.124).box(0.04, 0.012, 0.016, C.park, 0, 0.004, 0.172);                             // butt plate folded under, stock hinge
      g.add(b.mesh(mat));
      const m = new MB(); loft(m, [[0.025, -0.02, 0.022, 0.034, 7], [0.03, -0.225, 0.022, 0.034, 7]], C.blued, { perp: true }); loft(m, [[0.03, -0.222, 0.025, 0.038, 7], [0.0302, -0.23, 0.025, 0.038, 7]], C.park, { perp: true });
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) pin(m, 0.0016, 0.001, -0.135 - i * 0.017, 0.035, C.worn, s * 0.0112);          // witness holes
      const mag = m.mesh(mat); g.add(mag); const larm = new THREE.Group(); g.add(larm);
      return { g, mag, larm };
    },
    // Karabiner 98k: 1110 mm overall, 600 mm barrel, turned down bolt, 4x scope in two rings
    kar(mat) {
      const g = new THREE.Group(), b = new MB(), BY = 0.034;
      loft(b, [[-0.6, 0.014, 0.032, 0.032, 3], [-0.45, 0.012, 0.037, 0.038, 3], [-0.2, 0.006, 0.043, 0.05, 3.2], [-0.05, 0.002, 0.046, 0.058, 3.4], [0.03, -0.004, 0.04, 0.046, 3], [0.085, -0.016, 0.037, 0.042, 2.6],
        [0.14, -0.022, 0.039, 0.056, 2.8], [0.22, -0.028, 0.041, 0.086, 3], [0.336, -0.036, 0.043, 0.118, 3.2]], C.walnut, { wood: true, seg: 22 });      // stock, one piece from butt to band
      loft(b, [[0.336, -0.036, 0.044, 0.12, 4], [0.342, -0.036, 0.044, 0.12, 4]], C.steel);                                              // butt plate
      loft(b, [[-0.19, 0.04, 0.03, 0.022, 2.2], [-0.42, 0.038, 0.027, 0.02, 2.2]], C.walnut, { wood: true });                             // upper handguard
      tube(b, 0.0088, -0.16, -0.75, BY, C.blued, 0, 0.0115); tube(b, 0.017, -0.02, -0.165, BY, C.blued); tube(b, 0.0125, 0.055, -0.02, BY, C.blued);   // barrel, receiver ring, bridge
      b.box(0.018, 0.006, 0.05, C.blued, 0, 0.05, -0.2, 0.04).box(0.014, 0.01, 0.006, C.blued, 0, 0.054, -0.178)                          // rear sight
        .box(0.04, 0.046, 0.012, C.steel, 0, 0.022, -0.425).box(0.036, 0.044, 0.03, C.steel, 0, 0.02, -0.575).box(0.008, 0.012, 0.05, C.steel, 0, -0.004, -0.6)   // lower band, upper band, bayonet bar
        .box(0.012, 0.012, 0.02, C.blued, 0, 0.05, -0.725).box(0.002, 0.012, 0.004, C.blued, 0, 0.06, -0.725);                           // front sight base and blade
      b.add(new THREE.TorusGeometry(0.011, 0.0012, 6, 16, PI), C.blued, 0, 0.056, -0.725, 0, PI / 2, 0);                                  // sight hood
      tube(b, 0.0028, -0.6, -0.69, 0.006, C.steel);                                                                                     // cleaning rod
      b.prof([[-0.004, -0.024], [-0.004, -0.03], [-0.13, -0.03], [-0.13, -0.024]], 0.022, C.blued, 0, 0.002)                              // floor plate
        .prof([[0.03, -0.026], [-0.004, -0.026], [-0.004, -0.03], [0.0, -0.03], [0.012, -0.056], [0.046, -0.056], [0.06, -0.034], [0.056, -0.032], [0.044, -0.052], [0.014, -0.052], [0.004, -0.03], [0.03, -0.03]], 0.014, C.blued, 0, 0.001)   // trigger guard
        .box(0.005, 0.02, 0.005, C.blued, 0, -0.038, 0.028, -0.25);
      pin(b, 0.011, 0.002, -0.03, 0.25, C.steel, -0.021); b.box(0.004, 0.02, 0.05, C.blued, -0.022, -0.03, 0.25);                         // stock disc, sling slot
      // scope: 25 mm tube, bells at each end, two turrets, two rings on bases
      const SY = 0.094; tube(b, 0.0125, 0.06, -0.2, SY, C.blued); tube(b, 0.019, -0.2, -0.26, SY, C.blued, 0, 0.013); tube(b, 0.0195, -0.26, -0.275, SY, C.blued);
      tube(b, 0.013, 0.1, 0.06, SY, C.blued, 0, 0.0175); tube(b, 0.018, 0.13, 0.1, SY, C.blued); tube(b, 0.016, 0.1305, 0.1295, SY, C.glass); tube(b, 0.0175, -0.2745, -0.2755, SY, C.glass);
      b.add(new THREE.CylinderGeometry(0.009, 0.009, 0.014, 14), C.blued, 0, SY + 0.018, -0.07).add(new THREE.CylinderGeometry(0.009, 0.009, 0.014, 14), C.blued, 0.018, SY, -0.07, 0, 0, PI / 2);
      for (const z of [-0.005, -0.145]) { tube(b, 0.0155, z + 0.008, z - 0.008, SY, C.steel); b.box(0.014, 0.034, 0.016, C.steel, 0, SY - 0.03, z).box(0.02, 0.008, 0.024, C.steel, 0, 0.054, z); }
      g.add(b.mesh(mat));
      // bolt: body, shroud, cocking piece, and the handle turned down to the right with its ball
      const bolt = new THREE.Group(), q = new MB(); bolt.position.set(0, BY, 0);
      tube(q, 0.0095, 0.085, -0.02, 0, C.worn); tube(q, 0.011, 0.11, 0.085, 0, C.blued); tube(q, 0.007, 0.13, 0.11, 0, C.blued);
      q.limb([0.006, 0, 0.05], [0.034, -0.012, 0.05], 0.0055, 0.005, C.worn, 8).limb([0.034, -0.012, 0.05], [0.042, -0.036, 0.05], 0.005, 0.0045, C.worn, 8).sph(0.0105, C.worn, 0.043, -0.044, 0.05);
      q.box(0.004, 0.014, 0.012, C.blued, 0.004, 0.014, 0.1, 0, 0, -0.5);                                                                // safety flag
      bolt.add(q.mesh(mat)); g.add(bolt);
      return { g, bolt };
    },
    // Benelli M4: 1010 mm overall, 470 mm barrel, pistol grip stock, ghost ring sights on a top rail
    m4(mat) {
      const g = new THREE.Group(), b = new MB();
      loft(b, [[0.09, 0.02, 0.036, 0.06, 5], [-0.17, 0.02, 0.036, 0.06, 5]], C.park);                                                    // receiver
      loft(b, [[0.07, 0.054, 0.022, 0.008, 8], [-0.13, 0.054, 0.022, 0.008, 8]], C.blued); for (let i = 0; i < 13; i++) b.box(0.022, 0.004, 0.006, C.blued, 0, 0.059, 0.06 - i * 0.015);   // top rail and its slots
      b.box(0.002, 0.02, 0.06, C.blued, 0.0182, 0.03, -0.06).box(0.0025, 0.012, 0.05, C.worn, 0.0186, 0.03, -0.058);                     // ejection port and bolt
      pin(b, 0.0045, 0.022, 0.03, -0.09, C.blued, 0.028); pin(b, 0.006, 0.006, 0.03, -0.09, C.blued, 0.04);                               // charging handle
      pin(b, 0.006, 0.003, 0.012, -0.03, C.blued, 0.0185);                                                                               // bolt release
      for (const s of [-1, 1]) b.prof([[0.04, 0.058], [0.036, 0.08], [0.046, 0.086], [0.06, 0.086], [0.066, 0.08], [0.066, 0.058]], 0.003, C.park, s * 0.011 - 0.0015, 0.0006);   // rear sight wings
      b.add(new THREE.TorusGeometry(0.0055, 0.0016, 6, 14), C.blued, 0, 0.076, 0.052);                                                    // ghost ring
      tube(b, 0.0108, -0.17, -0.66, 0.036, C.blued, 0, 0.012); tube(b, 0.0128, -0.17, -0.6, 0.008, C.park); tube(b, 0.0135, -0.6, -0.612, 0.008, C.blued);   // barrel, magazine tube and its cap
      b.box(0.034, 0.05, 0.012, C.park, 0, 0.024, -0.455);                                                                               // barrel band
      loft(b, [[-0.172, 0.02, 0.046, 0.066, 3.4], [-0.25, 0.02, 0.05, 0.07, 3], [-0.36, 0.02, 0.048, 0.066, 3], [-0.43, 0.022, 0.04, 0.058, 3.4]], C.poly2);   // handguard
      for (let i = 0; i < 7; i++) for (const s of [-1, 1]) b.box(0.002, 0.03, 0.007, C.poly, s * 0.025, 0.012, -0.21 - i * 0.03);          // handguard grooves
      for (const s of [-1, 1]) b.prof([[-0.632, 0.046], [-0.63, 0.064], [-0.636, 0.072], [-0.648, 0.072], [-0.654, 0.064], [-0.652, 0.046]], 0.0028, C.park, s * 0.0085 - 0.0014, 0.0005);
      b.box(0.02, 0.008, 0.026, C.park, 0, 0.047, -0.642).add(new THREE.CylinderGeometry(0.0014, 0.0018, 0.022, 8), C.white, 0, 0.065, -0.642);   // front sight
      loft(b, [[0.03, -0.006, 0.03, 0.04, 3.4], [0.04, -0.04, 0.031, 0.044, 3], [0.058, -0.09, 0.032, 0.046, 3], [0.068, -0.118, 0.032, 0.048, 4]], C.poly2, { perp: true });   // pistol grip
      loft(b, [[0.088, 0.026, 0.03, 0.04, 3], [0.2, 0.024, 0.032, 0.044, 2.8], [0.3, 0.018, 0.034, 0.05, 3]], C.poly2);                     // stock comb
      loft(b, [[0.2, 0.006, 0.03, 0.04, 3.2], [0.26, -0.02, 0.032, 0.08, 3.2], [0.33, -0.028, 0.034, 0.126, 3.4]], C.poly2);               // stock body
      loft(b, [[0.33, -0.028, 0.036, 0.13, 3.6], [0.346, -0.028, 0.035, 0.126, 3.2]], C.rubber);                                          // recoil pad
      b.prof([[0.02, -0.01], [-0.06, -0.01], [-0.06, -0.014], [-0.054, -0.014], [-0.008, -0.046], [0.024, -0.046], [0.024, -0.042], [-0.006, -0.042], [-0.048, -0.014], [0.02, -0.014]], 0.014, C.poly, 0, 0.001)
        .box(0.005, 0.022, 0.005, C.blued, 0, -0.024, -0.014, 0.3).box(0.012, 0.008, 0.008, C.blued, 0, -0.012, -0.05);                   // trigger, safety button
      b.box(0.004, 0.034, 0.12, C.poly, -0.02, 0.022, -0.05);                                                                            // shell carrier on the left side
      for (let i = 0; i < 6; i++) { b.add(new THREE.CylinderGeometry(0.0098, 0.0098, 0.044, 12), C.shell, -0.031, 0.024, -0.002 - i * 0.0205); b.add(new THREE.CylinderGeometry(0.0102, 0.0102, 0.012, 12), C.brass, -0.031, -0.004, -0.002 - i * 0.0205); }
      g.add(b.mesh(mat)); const larm = new THREE.Group(); g.add(larm);
      return { g, larm };
    },
    // M1911A1: 216 mm long, 127 mm barrel, wood grip panels
    p1911(mat) {
      const g = new THREE.Group(), b = new MB(), s = new MB();
      loft(s, [[0.046, 0.032, 0.0235, 0.034, 5], [-0.168, 0.032, 0.0235, 0.034, 5]], C.park);                                            // slide
      for (let i = 0; i < 7; i++) for (const sd of [-1, 1]) { s.box(0.0012, 0.02, 0.0025, C.blued, sd * 0.012, 0.032, 0.036 - i * 0.0055); }   // cocking serrations
      s.box(0.002, 0.012, 0.03, C.worn, 0.0115, 0.04, -0.04)                                                                             // ejection port, barrel hood showing
        .box(0.014, 0.006, 0.01, C.blued, 0, 0.0505, 0.036).box(0.003, 0.0055, 0.008, C.blued, 0, 0.0508, -0.158);                       // rear sight, front blade
      tube(s, 0.0098, -0.168, -0.174, 0.031, C.blued); tube(s, 0.0072, -0.174, -0.18, 0.031, C.worn); tube(s, 0.0048, -0.168, -0.176, 0.018, C.blued);   // bushing, muzzle, recoil plug
      const slide = s.mesh(mat);
      loft(b, [[0.03, 0.01, 0.022, 0.012, 5], [-0.165, 0.01, 0.022, 0.012, 5]], C.park);                                                  // frame rails and dust cover
      loft(b, [[0.018, 0.004, 0.022, 0.05, 4], [0.03, -0.04, 0.0225, 0.052, 3.6], [0.05, -0.104, 0.023, 0.054, 4]], C.park, { perp: true });   // grip frame
      for (const sd of [-1, 1]) { loft(b, [[0.022, -0.008, 0.005, 0.04, 3], [0.032, -0.05, 0.006, 0.042, 2.6], [0.046, -0.094, 0.005, 0.04, 3]], C.walnut, { perp: true, x: sd * 0.0128, wood: true }); pin(b, 0.0028, 0.002, -0.022, 0.027, C.steel, sd * 0.0156); pin(b, 0.0028, 0.002, -0.082, 0.043, C.steel, sd * 0.0156); }   // grip panels and their screws
      b.prof([[-0.008, 0.004], [-0.07, 0.004], [-0.074, -0.004], [-0.07, -0.034], [-0.058, -0.042], [-0.004, -0.042], [-0.004, -0.037], [-0.056, -0.037], [-0.065, -0.031], [-0.068, -0.004], [-0.008, -0.004]], 0.012, C.park, 0, 0.0015)   // trigger guard
        .box(0.006, 0.018, 0.006, C.blued, 0, -0.018, -0.03).box(0.003, 0.006, 0.03, C.blued, 0.0125, 0.012, -0.05)                      // trigger, slide stop
        .box(0.004, 0.007, 0.022, C.blued, -0.0125, 0.014, 0.02).prof([[0.04, 0.012], [0.066, 0.006], [0.07, -0.004], [0.052, -0.012], [0.04, -0.006]], 0.016, C.park, 0, 0.004)   // thumb safety, grip safety tang
        .prof([[0.044, 0.02], [0.05, 0.05], [0.062, 0.048], [0.058, 0.022]], 0.008, C.blued, 0, 0.002);                                  // hammer
      b.add(new THREE.TorusGeometry(0.004, 0.0012, 5, 10), C.steel, 0, -0.108, 0.062, 0, PI / 2, 0);                                       // lanyard loop
      g.add(b.mesh(mat)); g.add(slide);
      const m = new MB(); loft(m, [[0.04, -0.07, 0.014, 0.036, 6], [0.052, -0.112, 0.014, 0.036, 6]], C.blued, { perp: true }); loft(m, [[0.052, -0.11, 0.022, 0.05, 5], [0.0535, -0.116, 0.022, 0.05, 5]], C.park, { perp: true });
      const mag = m.mesh(mat); g.add(mag); const larm = new THREE.Group(); g.add(larm);
      return { g, mag, larm, slide };
    }
  };
  const nrm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
  const G = (c, a, n, r, o) => Object.assign({ c, a: nrm(a), n: nrm(n), r }, o || {});
  const TRIG = (lift) => ({ index: [0.1, 0.28, 0.18], lift });                 // trigger finger laid along the frame
  // by weapon index: ak, uzi, kar, m4, knife, 1911, molotov
  const GRASP = [
    { r: G([0, -0.054, 0.0445], [0, -0.957, 0.29], [-0.82, 0, -0.57], 0.017, TRIG(0.3)), l: G([0, 0.004, -0.272], [0, 0, 1], [0.22, 0.97, 0], 0.0245, { thumb: 'side' }), m: G([0, -0.105, -0.108], [0, -0.9, -0.43], [0.85, 0, -0.52], 0.03) },
    { r: G([0, -0.06, 0.0245], [0, -0.999, 0.05], [-0.82, 0, -0.57], 0.02, TRIG(0.08)), l: G([0, 0.004, -0.108], [0, 0, 1], [0.22, 0.97, 0], 0.03, { thumb: 'side' }), m: G([0, -0.185, 0.03], [0, -1, 0.02], [0.85, 0, -0.52], 0.02) },
    { r: G([0, -0.016, 0.075], [0, -0.72, 0.69], [-0.85, 0, -0.53], 0.025), l: G([0, 0.016, -0.3], [0, 0, 1], [0.22, 0.97, 0], 0.028, { thumb: 'side' }) },
    { r: G([0, -0.062, 0.049], [0, -0.94, 0.34], [-0.82, 0, -0.57], 0.019, TRIG(0.34)), l: G([0, 0.02, -0.3], [0, 0, 1], [0.2, 0.98, 0], 0.03, { thumb: 'side' }) },
    { r: G([0, -0.002, 0.012], [0, -0.993, -0.12], [-0.9, 0, -0.43], 0.021, { thumb: 'wrap' }), l: null },
    { r: G([0, -0.05, 0.034], [0, -0.951, 0.308], [-0.72, 0, -0.69], 0.019, TRIG(0.32)), l: G([0, -0.058, 0.03], [0, -0.951, 0.308], [0.8, 0, -0.6], 0.031, { thumb: 'fwd' }), m: G([0, -0.1, 0.05], [0, -0.951, 0.308], [0.85, 0, -0.52], 0.022) },
    { r: G([0, -0.004, 0.012], [0, -0.993, -0.12], [-0.9, 0, -0.43], 0.038, { thumb: 'wrap' }), l: null }
  ];
  // what the game needs to know about each: muzzle point, sight line height, and how far the butt sits behind the grip
  const SPEC = { ak: { muz: [0, 0.022, -0.588], sight: 0.08, butt: 0.304 }, uzi: { muz: [0, 0.03, -0.296], sight: 0.092, butt: 0.172 }, kar: { muz: [0, 0.034, -0.75], sight: 0.094, butt: 0.342 }, m4: { muz: [0, 0.036, -0.66], sight: 0.076, butt: 0.346 }, p1911: { muz: [0, 0.031, -0.18], sight: 0.0535, butt: 0 } };
  return { BUILD, GRASP, SPEC, loft };
})();
