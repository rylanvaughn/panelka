'use strict';
/* Models: the four guns, the 1911, the karambit, the molotov, first person arms with fingered hands, and the enemy soldier.
   Guns are built from extruded side profiles plus turned parts, so they have real silhouettes. */
const Models = (() => {
  const V3 = THREE.Vector3, M4 = THREE.Matrix4, PI = Math.PI;
  const T = (x, y, z) => new M4().makeTranslation(x, y, z);
  const RX = a => new M4().makeRotationX(a), RY = a => new M4().makeRotationY(a);
  const TRS = (p, r) => new M4().compose(new V3(p[0], p[1], p[2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'YXZ')), new V3(1, 1, 1));

  // Mesh builder: merges primitives into one geometry. tint.a marks wood so the shader can add grain.
  class MB {
    constructor() { this.p = []; this.n = []; this.c = []; this.u = []; }
    addM(geo, col, m, wood) {
      const g = geo.index ? geo.toNonIndexed() : geo; if (!g.attributes.normal) g.computeVertexNormals(); g.applyMatrix4(m);
      const P = g.attributes.position.array, N = g.attributes.normal.array, c = new THREE.Color(col), w = wood ? 1 : col === 0xb0866a ? 0.5 : 0;   // 1 wood, 0.5 skin
      for (let i = 0; i < P.length; i += 3) {
        this.p.push(P[i], P[i + 1], P[i + 2]); this.n.push(N[i], N[i + 1], N[i + 2]);
        this.c.push(c.r, c.g, c.b, w); this.u.push(P[i + 2] * 6, (P[i] + P[i + 1]) * 6);
      }
      return this;
    }
    add(geo, col, x, y, z, rx, ry, rz, wood) { return this.addM(geo, col, new M4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)), new V3(1, 1, 1)), wood); }
    box(w, h, d, col, x, y, z, rx, ry, rz, wood) { return this.add(new THREE.BoxGeometry(w, h, d), col, x, y, z, rx, ry, rz, wood); }
    // cylinder along Z by default; r2 is the radius at the +Z (rear) end
    cyl(r, len, col, x, y, z, rx, ry, rz, r2, wood) { return this.add(new THREE.CylinderGeometry(r2 || r, r, len, 12), col, x, y, z, rx === undefined ? PI / 2 : rx, ry, rz, wood); }
    tor(R, r, col, x, y, z, rx, ry, rz) { return this.add(new THREE.TorusGeometry(R, r, 6, 14), col, x, y, z, rx, ry, rz); }
    sph(r, col, x, y, z, sx, sy, sz) { const g = new THREE.SphereGeometry(r, 10, 8); g.scale(sx || 1, sy || 1, sz || 1); return this.add(g, col, x, y, z); }
    // tapered round limb between two points
    limb(a, b, r0, r1, col, seg, wood) {
      const A = new V3(a[0], a[1], a[2]), B = new V3(b[0], b[1], b[2]), d = B.clone().sub(A), len = d.length();
      const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), d.normalize());
      return this.addM(new THREE.CylinderGeometry(r1, r0, len, seg || 10), col, new M4().compose(A.add(B).multiplyScalar(0.5), q, new V3(1, 1, 1)), wood);
    }
    // side profile [[z, y], ...] extruded across X to the given width, with a small bevel
    prof(pts, w, col, x, bev, wood) {
      const sh = new THREE.Shape(); pts.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
      const b = bev === undefined ? Math.min(0.004, w * 0.22) : bev;
      const geo = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.0004, w - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, steps: 1, curveSegments: 4 });
      const m = new M4().makeBasis(new V3(0, 0, 1), new V3(0, 1, 0), new V3(-1, 0, 0)); m.setPosition((x || 0) + w / 2 - b, 0, 0);
      return this.addM(geo, col, m, wood);
    }
    mesh(mat) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
      g.setAttribute('tint', new THREE.Float32BufferAttribute(this.c, 4));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
      const m = new THREE.Mesh(g, mat); m.frustumCulled = false; return m;
    }
  }

  const C = { metal: 0x2e3134, metal2: 0x44484c, blued: 0x22262b, wood: 0x4c3019, wood2: 0x583a1f, poly: 0x1d1e20, poly2: 0x2a2b2d, steel: 0x8e949a, glove: 0x18191a, pad: 0x2c2d2f,
    skin: 0xb0866a, sleeve: 0x30362a, cuff: 0x22261d, bake: 0x4a2416, rubber: 0x141414, glass: 0x0c1420, bottle: 0x24482a, label: 0xb9b08a, rag: 0xbdb7a4, park: 0x3a3d41 };

  /* Weapon table. Angles in degrees, distances in metres, times in seconds.
     vHip/vAds: viewmodel offsets from the camera. fall: [start, end, multiplier at end]. */
  const WEAPONS = [
    { id: 'ak', name: 'AK', cls: 'ASSAULT', ru: 'ШТУРМ', blurb: 'Full auto. Three to the body.', auto: true, rpm: 600, dmg: 34, head: 1.6, leg: 0.85, mag: 30, reload: 2.1,
      hip: 2.0, adsSp: 0.2, move: 1.7, rec: [1.45, 0.5], adsT: 0.2, adsFov: 55, fall: [24, 48, 0.75], spd: 0.97, pel: 1, pref: 14,
      vHip: [0.15, -0.155, -0.36], vAds: [0, -0.0965, -0.33], muz: [0, 0.022, -0.75] },
    { id: 'uzi', name: 'UZI', cls: 'RUNNER', ru: 'БЕГУН', blurb: 'Fastest feet and fire rate. Melts up close.', auto: true, rpm: 950, dmg: 22, head: 1.5, leg: 0.9, mag: 32, reload: 1.7,
      hip: 2.5, adsSp: 0.7, move: 0.9, rec: [0.95, 0.75], adsT: 0.14, adsFov: 66, fall: [9, 24, 0.55], spd: 1.07, pel: 1, pref: 7,
      vHip: [0.14, -0.16, -0.38], vAds: [0, -0.1065, -0.36], muz: [0, 0.03, -0.3] },
    { id: 'kar', name: 'KAR98K', cls: 'SNIPER', ru: 'СНАЙПЕР', blurb: 'Scoped bolt action. One shot above the belt.', bolt: true, rpm: 50, dmg: 125, head: 1.5, leg: 0.68, mag: 5, reload: 2.5,
      hip: 5.5, adsSp: 0, move: 1.5, rec: [4.5, 0.8], adsT: 0.24, adsFov: 20, scope: true, fall: [200, 300, 1], spd: 0.95, pel: 1, pref: 22,
      vHip: [0.14, -0.155, -0.33], vAds: [0, -0.094, -0.16], muz: [0, 0.034, -0.77] },
    { id: 'm4', name: 'M4 SHOTGUN', cls: 'BREACHER', ru: 'ШТУРМОВИК', blurb: 'Semi auto 12 gauge. Owns corners.', rpm: 230, dmg: 14, head: 1.2, leg: 0.9, mag: 7, reload: 0.5, shell: 0.42,
      hip: 4.0, adsSp: 3.2, move: 0.6, rec: [4.2, 1.2], adsT: 0.18, adsFov: 68, fall: [6, 17, 0.22], spd: 0.99, pel: 9, pref: 5,
      vHip: [0.15, -0.155, -0.35], vAds: [0, -0.0975, -0.3], muz: [0, 0.042, -0.69] },
    { id: 'knife', name: 'KARAMBIT', melee: true, dmg: 55, back: 200, range: 2.2, rate: 0.48, spd: 1.12, adsFov: 90,
      vHip: [0.19, -0.2, -0.4], vAds: [0.19, -0.2, -0.4], muz: [0, 0, 0] },
    { id: 'p1911', name: '1911', cls: 'SIDEARM', blurb: 'Seven rounds of .45. Faster than reloading.', rpm: 420, dmg: 40, head: 1.75, leg: 0.85, mag: 7, reload: 1.45,
      hip: 1.5, adsSp: 0.3, move: 0.7, rec: [2.3, 0.6], adsT: 0.11, adsFov: 72, fall: [12, 30, 0.6], spd: 1.08, pel: 1, pref: 9,
      vHip: [0.13, -0.135, -0.38], vAds: [0, -0.0535, -0.37], muz: [0, 0.03, -0.2] },
    { id: 'molotov', name: 'MOLOTOV', thrown: true, mag: 1, spd: 1.06, adsFov: 90, burn: 6.5, radius: 2.6, tick: 0.25, dmg: 10,
      vHip: [0.2, -0.21, -0.42], vAds: [0.2, -0.21, -0.42], muz: [0, 0, 0] }
  ];
  // slots a player carries: primary, sidearm, knife, molotov
  const KNIFE = 4, PISTOL = 5, MOLOTOV = 6;

  /* A hand in its own frame: fingers along -Z, back of the hand +Y, palm -Y, thumb on the x = side edge.
     curl: three joint angles; idx: curl multiplier for the index finger (kept straighter on the trigger). */
  function hand(mb, M, side, curl, idx, thumb) {
    const g1 = new THREE.SphereGeometry(1, 10, 8); g1.scale(0.041, 0.019, 0.048); mb.addM(g1, C.glove, M.clone());
    const g2 = new THREE.SphereGeometry(1, 8, 6); g2.scale(0.036, 0.012, 0.03); mb.addM(g2, C.pad, M.clone().multiply(T(0, 0.012, -0.006)));
    const fx = [-0.0285, -0.0095, 0.0095, 0.0285], L = [[0.036, 0.024, 0.02], [0.04, 0.027, 0.021], [0.037, 0.025, 0.02], [0.03, 0.02, 0.017]];
    for (let i = 0; i < 4; i++) {
      const k = side > 0 ? 3 - i : i, mul = k === 0 ? idx : 1 + k * 0.05;       // k = 0 is the index finger, nearest the thumb
      let m = M.clone().multiply(T(fx[i], -0.002, -0.04));
      mb.addM(new THREE.SphereGeometry(0.0105, 6, 5), C.pad, m.clone().multiply(T(0, 0.004, 0)));
      for (let s = 0; s < 3; s++) {
        m = m.multiply(RX(-curl[s] * mul)); const len = L[k][s], r = 0.0095 - s * 0.0011;
        const cg = new THREE.CylinderGeometry(r * 0.88, r, len, 7); cg.rotateX(-PI / 2); cg.translate(0, 0, -len / 2);
        mb.addM(cg, s === 0 ? C.glove : C.skin, m.clone());
        m = m.multiply(T(0, 0, -len));
        if (s === 2) mb.addM(new THREE.SphereGeometry(r * 0.88, 6, 5), C.skin, m.clone());
      }
    }
    const th = thumb || [0.75, 0.25, 0.4];
    let m = M.clone().multiply(T(side * 0.034, -0.006, 0.012)).multiply(RY(-side * th[0])).multiply(RX(-th[1]));
    for (let s = 0; s < 2; s++) {
      const len = s ? 0.027 : 0.036, r = 0.0115 - s * 0.0015;
      const cg = new THREE.CylinderGeometry(r * 0.85, r, len, 7); cg.rotateX(-PI / 2); cg.translate(0, 0, -len / 2);
      mb.addM(cg, s ? C.skin : C.glove, m.clone()); m = m.multiply(T(0, 0, -len));
      if (!s) m = m.multiply(RY(side * 0.35)).multiply(RX(-th[2]));
      else mb.addM(new THREE.SphereGeometry(r * 0.85, 6, 5), C.skin, m.clone());
    }
  }
  // hand plus a tapered sleeve running back to the elbow
  function arm(mb, pos, rot, side, curl, idx, elbow, thumb) {
    const M = TRS(pos, rot); hand(mb, M, side, curl, idx, thumb);
    const w = new V3(0, 0.002, 0.05).applyMatrix4(M), w2 = new V3(0, 0.002, 0.025).applyMatrix4(M);
    mb.limb([w2.x, w2.y, w2.z], [w.x, w.y, w.z], 0.03, 0.033, C.cuff, 10);
    mb.limb([w.x, w.y, w.z], elbow, 0.034, 0.052, C.sleeve, 12);
  }
  const R_GRIP = [-0.3, 0, -PI / 2], L_UNDER = [0, -PI / 2, PI];

  // Each builder returns { g, mag, bolt, larm }. Barrel along -Z, top of the pistol grip near the origin.
  const BUILD = {
    ak(mat, fp) {
      const g = new THREE.Group(), b = new MB();
      b.prof([[0.07, 0.044], [0.07, -0.008], [0.03, -0.008], [0.015, -0.004], [-0.19, -0.004], [-0.19, 0.044]], 0.04, C.metal)                 // receiver
        .prof([[0.066, 0.044], [0.06, 0.064], [-0.155, 0.064], [-0.162, 0.044]], 0.036, C.metal2, 0, 0.007)                                    // dust cover
        .prof([[-0.165, 0.044], [-0.165, 0.07], [-0.2, 0.066], [-0.2, 0.044]], 0.03, C.metal)                                                  // rear sight block
        .box(0.004, 0.012, 0.01, C.metal, -0.007, 0.076, -0.17).box(0.004, 0.012, 0.01, C.metal, 0.007, 0.076, -0.17)                          // rear notch
        .prof([[-0.19, 0.03], [-0.19, -0.01], [-0.21, -0.02], [-0.36, -0.02], [-0.385, -0.008], [-0.385, 0.03]], 0.046, C.wood, 0, 0.009, true) // lower handguard
        .cyl(0.019, 0.15, C.wood2, 0, 0.05, -0.29, undefined, 0, 0, 0, true)                                                                   // gas tube cover
        .cyl(0.008, 0.07, C.metal2, 0, 0.05, -0.4).prof([[-0.39, 0.012], [-0.39, 0.06], [-0.425, 0.06], [-0.44, 0.012]], 0.024, C.metal)       // gas block
        .cyl(0.0088, 0.5, C.blued, 0, 0.022, -0.44).cyl(0.003, 0.26, C.metal2, 0, 0.004, -0.5)                                                 // barrel, cleaning rod
        .prof([[-0.615, 0.012], [-0.615, 0.05], [-0.645, 0.05], [-0.655, 0.012]], 0.02, C.metal)                                               // front sight base
        .box(0.003, 0.04, 0.02, C.metal, -0.011, 0.07, -0.632).box(0.003, 0.04, 0.02, C.metal, 0.011, 0.07, -0.632).box(0.003, 0.03, 0.003, C.metal2, 0, 0.0815, -0.632)
        .cyl(0.0135, 0.06, C.metal2, 0, 0.022, -0.72).cyl(0.011, 0.012, C.blued, 0, 0.022, -0.685)                                             // muzzle brake
        .prof([[0.012, -0.006], [0.048, -0.008], [0.076, -0.098], [0.038, -0.106]], 0.03, C.bake, 0, 0.008)                                    // pistol grip
        .prof([[0.012, -0.008], [-0.06, -0.008], [-0.06, -0.012], [0.004, -0.044], [0.03, -0.044], [0.03, -0.04], [0.006, -0.04], [-0.05, -0.012], [0.012, -0.012]], 0.012, C.metal, 0, 0.001)
        .box(0.005, 0.022, 0.006, C.metal2, 0, -0.02, -0.012, 0.3)                                                                             // trigger
        .prof([[0.07, 0.042], [0.07, 0.002], [0.285, -0.072], [0.302, -0.072], [0.302, 0.026], [0.285, 0.032]], 0.036, C.wood, 0, 0.009, true)  // stock
        .box(0.038, 0.1, 0.006, C.metal2, 0, -0.023, 0.305)
        .box(0.003, 0.012, 0.11, C.metal2, 0.0215, 0.012, -0.06).cyl(0.005, 0.028, C.metal2, 0.03, 0.036, -0.08, 0, 0, PI / 2);                // selector, charging handle
      if (fp) arm(b, [0.034, -0.052, 0.036], R_GRIP, -1, [0.55, 1.35, 1.0], 0.35, [0.28, -0.33, 0.44]);
      g.add(b.mesh(mat));
      const m = new MB();
      m.prof([[-0.048, -0.002], [-0.052, -0.06], [-0.07, -0.122], [-0.104, -0.18], [-0.156, -0.156], [-0.128, -0.1], [-0.114, -0.05], [-0.11, -0.002]], 0.026, C.bake, 0, 0.005)
        .box(0.028, 0.004, 0.05, C.bake, 0, -0.06, -0.083, 0.1).box(0.028, 0.004, 0.05, C.bake, 0, -0.11, -0.098, 0.4);
      const mag = m.mesh(mat); g.add(mag);
      let larm = null;
      if (fp) { const a = new MB(); arm(a, [0.004, -0.04, -0.29], L_UNDER, 1, [0.5, 1.2, 0.8], 1, [-0.42, -0.36, 0.12]); larm = a.mesh(mat); g.add(larm); }
      return { g, mag, larm };
    },
    uzi(mat, fp) {
      const g = new THREE.Group(), b = new MB();
      const ear = [[-0.165, 0.066], [-0.165, 0.1], [-0.172, 0.106], [-0.182, 0.106], [-0.19, 0.1], [-0.19, 0.066]];
      const rear = [[0.05, 0.066], [0.05, 0.098], [0.042, 0.104], [0.034, 0.104], [0.026, 0.098], [0.026, 0.066]];
      b.prof([[0.062, 0.066], [0.062, 0.0], [-0.19, 0.0], [-0.19, 0.066]], 0.046, C.metal, 0, 0.005)                                           // receiver
        .box(0.006, 0.006, 0.2, C.metal2, -0.012, 0.068, -0.06).box(0.006, 0.006, 0.2, C.metal2, 0.012, 0.068, -0.06).box(0.006, 0.006, 0.2, C.metal2, 0, 0.068, -0.06)
        .cyl(0.009, 0.014, C.metal2, 0, 0.078, -0.09, 0).box(0.02, 0.004, 0.02, C.metal2, 0, 0.086, -0.09)                                     // cocking knob
        .cyl(0.018, 0.035, C.metal2, 0, 0.032, -0.207).cyl(0.0085, 0.09, C.blued, 0, 0.032, -0.26).cyl(0.011, 0.012, C.metal, 0, 0.032, -0.3)
        .prof(ear, 0.004, C.metal, -0.014, 0.0008).prof(ear, 0.004, C.metal, 0.014, 0.0008).box(0.003, 0.026, 0.003, C.metal2, 0, 0.0935, -0.178)
        .prof(rear, 0.004, C.metal, -0.013, 0.0008).prof(rear, 0.004, C.metal, 0.013, 0.0008).box(0.022, 0.008, 0.01, C.metal, 0, 0.086, 0.038)
        .prof([[-0.05, 0.0], [0.0, 0.0], [0.014, -0.104], [-0.038, -0.11]], 0.036, C.poly2, 0, 0.008)                                          // grip
        .box(0.038, 0.06, 0.03, C.poly, 0, -0.058, -0.016, -0.1)
        .prof([[-0.05, -0.002], [-0.11, -0.002], [-0.11, -0.006], [-0.066, -0.04], [-0.04, -0.04], [-0.04, -0.036], [-0.064, -0.036], [-0.1, -0.006], [-0.05, -0.006]], 0.012, C.metal, 0, 0.001)
        .box(0.005, 0.02, 0.006, C.metal2, 0, -0.016, -0.064, 0.3)
        .box(0.006, 0.01, 0.2, C.metal2, -0.026, 0.02, 0.05).box(0.006, 0.01, 0.2, C.metal2, 0.026, 0.02, 0.05).box(0.058, 0.03, 0.008, C.metal2, 0, 0.02, 0.152)
        .box(0.002, 0.02, 0.05, C.steel, 0.0235, 0.04, -0.07);
      if (fp) arm(b, [0.036, -0.056, -0.012], [-0.1, 0, -PI / 2], -1, [0.55, 1.35, 1.0], 0.35, [0.28, -0.33, 0.44]);
      g.add(b.mesh(mat));
      const m = new MB(); m.prof([[-0.034, -0.1], [-0.004, -0.098], [0.004, -0.23], [-0.03, -0.234]], 0.022, C.metal2, 0, 0.003).box(0.026, 0.006, 0.04, C.metal, 0, -0.235, -0.013, -0.03);
      const mag = m.mesh(mat); g.add(mag);
      let larm = null;
      if (fp) { const a = new MB(); arm(a, [0.004, -0.02, -0.135], L_UNDER, 1, [0.5, 1.25, 0.8], 1, [-0.42, -0.36, 0.12]); larm = a.mesh(mat); g.add(larm); }
      return { g, mag, larm };
    },
    kar(mat, fp) {
      const g = new THREE.Group(), b = new MB();
      b.prof([[0.365, 0.012], [0.365, -0.1], [0.335, -0.106], [0.17, -0.052], [0.105, -0.04], [0.03, -0.034], [-0.05, -0.028], [-0.52, -0.02], [-0.52, 0.014], [-0.1, 0.02], [0.05, 0.02], [0.12, 0.012], [0.17, 0.024]], 0.042, C.wood, 0, 0.01, true)
        .box(0.044, 0.118, 0.006, C.steel, 0, -0.045, 0.368)
        .cyl(0.0165, 0.27, C.wood2, 0, 0.03, -0.27, undefined, 0, 0, 0, true)                                                                  // upper handguard
        .cyl(0.0095, 0.72, C.blued, 0, 0.034, -0.41, undefined, 0, 0, 0.0125)                                                                  // barrel, tapered
        .cyl(0.0245, 0.018, C.metal2, 0, 0.012, -0.405).cyl(0.0245, 0.022, C.metal2, 0, 0.012, -0.51).box(0.008, 0.016, 0.03, C.metal2, 0, -0.03, -0.5)
        .cyl(0.013, 0.03, C.metal, 0, 0.05, -0.745).box(0.003, 0.016, 0.003, C.metal2, 0, 0.052, -0.745).cyl(0.011, 0.012, C.blued, 0, 0.034, -0.765)
        .cyl(0.0175, 0.2, C.metal, 0, 0.036, 0.03).box(0.03, 0.014, 0.05, C.metal, 0, 0.05, 0.1)                                               // receiver
        .prof([[0.06, -0.03], [-0.06, -0.026], [-0.06, -0.032], [-0.03, -0.036], [0.0, -0.062], [0.03, -0.062], [0.05, -0.04], [0.05, -0.036], [0.028, -0.057], [0.003, -0.057], [-0.02, -0.034]], 0.014, C.metal, 0, 0.0012)
        .box(0.005, 0.022, 0.006, C.metal2, 0, -0.045, 0.02, 0.35)
        // scope
        .cyl(0.013, 0.26, C.poly, 0, 0.094, -0.03).cyl(0.021, 0.05, C.poly, 0, 0.094, -0.185, undefined, 0, 0, 0.013).cyl(0.021, 0.03, C.poly, 0, 0.094, -0.222)
        .cyl(0.013, 0.04, C.poly, 0, 0.094, 0.115, undefined, 0, 0, 0.0185).cyl(0.0185, 0.04, C.poly, 0, 0.094, 0.155).cyl(0.0195, 0.008, C.poly2, 0, 0.094, 0.178)
        .cyl(0.0165, 0.003, C.glass, 0, 0.094, 0.1775).cyl(0.019, 0.003, C.glass, 0, 0.094, -0.2365)
        .box(0.03, 0.03, 0.03, C.poly, 0, 0.094, -0.03).cyl(0.011, 0.018, C.poly2, 0, 0.116, -0.03, 0).cyl(0.011, 0.018, C.poly2, 0.022, 0.094, -0.03, 0, 0, PI / 2)
        .cyl(0.0165, 0.016, C.metal2, 0, 0.094, -0.1).cyl(0.0165, 0.016, C.metal2, 0, 0.094, 0.06).box(0.014, 0.03, 0.016, C.metal2, 0, 0.068, -0.1).box(0.014, 0.03, 0.016, C.metal2, 0, 0.068, 0.06);
      if (fp) {
        arm(b, [0.036, -0.05, 0.13], [-0.45, 0, -PI / 2], -1, [0.5, 1.3, 1.0], 0.4, [0.28, -0.33, 0.5]);
        arm(b, [0.004, -0.042, -0.26], L_UNDER, 1, [0.5, 1.2, 0.8], 1, [-0.42, -0.36, 0.12]);
      }
      g.add(b.mesh(mat));
      const m = new MB();
      m.cyl(0.0115, 0.1, C.steel, 0, 0.036, 0.15).cyl(0.013, 0.018, C.metal2, 0, 0.036, 0.205).limb([0.008, 0.036, 0.115], [0.036, 0.016, 0.118], 0.0055, 0.0055, C.steel, 7).limb([0.036, 0.016, 0.118], [0.05, -0.006, 0.122], 0.0055, 0.0055, C.steel, 7)
        .sph(0.0125, C.steel, 0.052, -0.012, 0.123);
      const bolt = m.mesh(mat); g.add(bolt);
      return { g, bolt };
    },
    m4(mat, fp) {
      const g = new THREE.Group(), b = new MB();
      const wing = [[0.03, 0.064], [0.03, 0.092], [0.06, 0.092], [0.06, 0.064]];
      b.prof([[0.085, 0.058], [0.09, 0.02], [0.065, -0.004], [-0.17, -0.004], [-0.17, 0.058]], 0.044, C.metal, 0, 0.006)                        // receiver
        .box(0.022, 0.006, 0.2, C.metal2, 0, 0.061, -0.045);
      for (let i = 0; i < 9; i++) b.box(0.022, 0.005, 0.011, C.metal2, 0, 0.0665, -0.135 + i * 0.0225);                                         // rail teeth
      b.cyl(0.0118, 0.52, C.blued, 0, 0.042, -0.43).cyl(0.0128, 0.44, C.metal2, 0, 0.014, -0.39).cyl(0.0135, 0.02, C.metal, 0, 0.014, -0.612)
        .prof([[-0.5, -0.002], [-0.5, 0.058], [-0.53, 0.058], [-0.53, -0.002]], 0.02, C.metal, 0, 0.003)                                       // barrel clamp
        .prof([[-0.17, 0.03], [-0.17, -0.012], [-0.2, -0.022], [-0.4, -0.022], [-0.43, -0.008], [-0.43, 0.03]], 0.05, C.poly2, 0, 0.01);        // forend
      for (let i = 0; i < 6; i++) b.box(0.052, 0.016, 0.006, C.poly, 0, -0.004, -0.23 - i * 0.03);
      b.tor(0.0095, 0.0028, C.metal2, 0, 0.083, 0.045).box(0.008, 0.012, 0.012, C.metal2, 0, 0.07, 0.045)
        .prof(wing, 0.003, C.metal, -0.014, 0.0006).prof(wing, 0.003, C.metal, 0.014, 0.0006)
        .prof([[-0.63, 0.05], [-0.63, 0.068], [-0.66, 0.068], [-0.66, 0.05]], 0.016, C.metal, 0, 0.002).box(0.003, 0.024, 0.004, C.steel, 0, 0.077, -0.645)
        .box(0.003, 0.03, 0.03, C.metal, -0.01, 0.078, -0.645).box(0.003, 0.03, 0.03, C.metal, 0.01, 0.078, -0.645)
        .prof([[0.02, -0.004], [0.058, -0.006], [0.086, -0.1], [0.046, -0.108], [0.034, -0.06], [0.024, -0.04]], 0.032, C.poly, 0, 0.009)       // pistol grip
        .prof([[0.02, -0.006], [-0.055, -0.006], [-0.055, -0.01], [0.006, -0.042], [0.034, -0.042], [0.034, -0.038], [0.008, -0.038], [-0.045, -0.01], [0.02, -0.01]], 0.012, C.metal, 0, 0.001)
        .box(0.005, 0.022, 0.006, C.metal2, 0, -0.02, -0.01, 0.3)
        .prof([[0.085, 0.05], [0.085, 0.012], [0.28, -0.052], [0.31, -0.052], [0.31, 0.046], [0.29, 0.058], [0.18, 0.062]], 0.036, C.poly2, 0, 0.009)
        .box(0.04, 0.108, 0.014, C.rubber, 0, -0.002, 0.318)
        .box(0.002, 0.022, 0.07, C.steel, 0.0225, 0.036, -0.06).cyl(0.005, 0.024, C.metal2, 0.03, 0.036, -0.03, 0, 0, PI / 2);
      if (fp) {
        arm(b, [0.036, -0.054, 0.046], R_GRIP, -1, [0.55, 1.35, 1.0], 0.35, [0.28, -0.33, 0.44]);
        arm(b, [0.004, -0.043, -0.3], L_UNDER, 1, [0.5, 1.2, 0.8], 1, [-0.42, -0.36, 0.12]);
      }
      g.add(b.mesh(mat));
      return { g };
    },
    p1911(mat, fp) {
      const g = new THREE.Group(), b = new MB();
      b.prof([[0.03, 0.013], [0.03, -0.002], [-0.135, -0.002], [-0.14, 0.004], [-0.14, 0.013]], 0.022, C.park, 0, 0.003)                        // frame and dust cover
        .prof([[-0.05, 0.0], [0.0, 0.0], [0.014, -0.104], [-0.038, -0.11]], 0.024, C.park, 0, 0.006)                                           // grip frame
        .prof([[-0.044, -0.012], [-0.006, -0.012], [0.008, -0.096], [-0.034, -0.1]], 0.032, C.wood, 0, 0.005, true)                           // walnut panels
        .cyl(0.004, 0.034, C.steel, 0, -0.03, -0.022, 0, 0, PI / 2).cyl(0.004, 0.034, C.steel, 0, -0.08, -0.016, 0, 0, PI / 2)                 // grip screws
        .prof([[-0.002, 0.006], [0.03, 0.012], [0.04, 0.0], [0.03, -0.006], [0.012, -0.022]], 0.018, C.park, 0, 0.004)                         // beavertail
        .prof([[-0.05, -0.002], [-0.105, -0.002], [-0.105, -0.006], [-0.066, -0.04], [-0.04, -0.04], [-0.04, -0.036], [-0.064, -0.036], [-0.097, -0.006], [-0.05, -0.006]], 0.012, C.park, 0, 0.001)
        .box(0.005, 0.02, 0.006, C.steel, 0, -0.016, -0.064, 0.3)                                                                              // trigger
        .box(0.003, 0.006, 0.034, C.metal2, 0.0125, 0.009, -0.035).box(0.003, 0.009, 0.018, C.metal2, -0.0125, 0.011, 0.02)                    // slide stop, safety
        .cyl(0.0058, 0.05, C.steel, 0, 0.03, -0.155);                                                                                          // barrel
      if (fp) arm(b, [0.036, -0.056, -0.012], [-0.1, 0, -PI / 2], -1, [0.55, 1.35, 1.0], 0.35, [0.2, -0.54, 0.2]);
      g.add(b.mesh(mat));
      const s = new MB();
      s.prof([[0.042, 0.013], [0.046, 0.04], [0.034, 0.047], [-0.168, 0.047], [-0.176, 0.04], [-0.176, 0.013]], 0.026, C.blued, 0, 0.005);     // slide
      for (let i = 0; i < 7; i++) s.box(0.0272, 0.024, 0.0018, C.metal, 0, 0.03, 0.004 + i * 0.0048);                                          // rear serrations
      s.box(0.013, 0.004, 0.034, C.steel, 0.0065, 0.0462, -0.052)                                                                              // ejection port, barrel hood
        .box(0.005, 0.0065, 0.009, C.poly, -0.0055, 0.0502, 0.034).box(0.005, 0.0065, 0.009, C.poly, 0.0055, 0.0502, 0.034).box(0.016, 0.003, 0.009, C.poly, 0, 0.0484, 0.034)
        .box(0.003, 0.0065, 0.008, C.poly, 0, 0.0502, -0.165)
        .cyl(0.0092, 0.008, C.metal2, 0, 0.03, -0.176).cyl(0.0052, 0.008, C.metal2, 0, 0.0185, -0.176)                                         // bushing, spring plug
        .prof([[0.046, 0.028], [0.058, 0.041], [0.063, 0.034], [0.052, 0.018]], 0.008, C.metal2, 0, 0.002);                                    // hammer
      const slide = s.mesh(mat); g.add(slide);
      const m = new MB(); m.prof([[-0.036, -0.012], [-0.008, -0.01], [0.006, -0.1], [-0.03, -0.104]], 0.018, C.steel, 0, 0.003).box(0.024, 0.006, 0.046, C.metal, 0, -0.109, -0.011, -0.03);
      const mag = m.mesh(mat); g.add(mag);
      let larm = null;
      if (fp) { const a = new MB(); arm(a, [-0.03, -0.066, -0.016], [-0.1, 0, PI / 2], 1, [0.6, 1.3, 1.0], 1, [-0.22, -0.54, 0.18]); larm = a.mesh(mat); g.add(larm); }
      return { g, mag, larm, slide };
    },
    molotov(mat, fp) {
      const g = new THREE.Group(), b = new MB();
      b.cyl(0.03, 0.112, C.bottle, 0, -0.012, 0, 0).cyl(0.03, 0.03, C.bottle, 0, 0.059, 0, 0, 0, 0, 0.0125).cyl(0.0125, 0.046, C.bottle, 0, 0.097, 0, 0)
        .cyl(0.015, 0.008, C.bottle, 0, 0.121, 0, 0).cyl(0.0265, 0.006, C.bottle, 0, -0.071, 0, 0, 0, 0, 0.03)
        .cyl(0.0306, 0.05, C.label, 0, -0.012, 0, 0)
        .limb([0, 0.112, 0], [0.006, 0.158, 0.004], 0.0125, 0.009, C.rag, 8).limb([0.006, 0.158, 0.004], [0.028, 0.136, 0.012], 0.009, 0.006, C.rag, 7)
        .limb([0, 0.1, 0.013], [0.004, 0.062, 0.022], 0.006, 0.008, C.rag, 6);
      if (fp) arm(b, [0.042, -0.004, 0.012], [0.12, 0.0, -PI / 2], -1, [0.75, 1.15, 0.95], 1, [0.28, -0.3, 0.44], [0.45, 0.5, 0.7]);
      g.add(b.mesh(mat));
      return { g, tip: [0.008, 0.168, 0.004] };
    },
    knife(mat, fp) {
      const g = new THREE.Group(), b = new MB();
      // handle follows a gentle curve, ring at the pommel
      b.prof([[0.012, 0.05], [0.016, 0.0], [0.01, -0.05], [-0.016, -0.05], [-0.02, -0.02], [-0.014, 0.02], [-0.018, 0.05]], 0.017, C.poly, 0, 0.005)
        .prof([[0.008, 0.04], [0.011, 0.0], [0.006, -0.04], [-0.01, -0.04], [-0.013, -0.02], [-0.009, 0.02], [-0.012, 0.04]], 0.02, C.poly2, 0, 0.004)
        .box(0.02, 0.008, 0.034, C.steel, 0, 0.053, -0.003).tor(0.017, 0.0045, C.steel, 0, -0.069, -0.003, 0, PI / 2, 0);
      // crescent blade in ten slices so the fade finish can run along it
      const fade = [0x2f62ff, 0x5a4cff, 0x8a3ff5, 0xb93ae6, 0xe0409a, 0xff5a6a, 0xff7a45, 0xff9a3a, 0xffbe3a, 0xffe07a], n = 10, cy = 0.056, cz = -0.092;
      const Ro = a => 0.092 - 0.004 * Math.sin(a * 1.2), Ri = a => 0.092 - 0.04 * Math.pow(Math.max(0, 1 - a / 2.35), 0.75) - 0.0005;
      const pt = (R, a) => [cz + R * Math.cos(a), cy + R * Math.sin(a)];
      for (let i = 0; i < n; i++) {
        const a0 = 0.02 + i * 0.233, a1 = a0 + 0.24;
        b.prof([pt(Ro(a0), a0), pt(Ro(a1), a1), pt(Ri(a1), a1), pt(Ri(a0), a0)], 0.0042, fade[i], 0, 0.0016);
      }
      if (fp) arm(b, [0.027, -0.002, 0.016], [0.12, 0.0, -PI / 2], -1, [1.0, 1.5, 1.2], 1, [0.26, -0.3, 0.44], [0.5, 0.7, 0.9]);
      g.add(b.mesh(mat));
      return { g };
    }
  };

  function weapon(i, mat, fp) { const w = WEAPONS[i], o = BUILD[w.id](mat, fp); o.def = w; return o; }

  /* Third person soldier. Root at the feet, facing -Z.
     A faceted low poly figure: every part is a few flat planes and the shader shades each face flat. */
  function soldier(mat) {
    const root = new THREE.Group(), JACKET = 0x7d8068, JACKET2 = 0x666a55, PANTS = 0x2c3036, BOOT = 0x101010, MASK = 0x141516, BAND = 0xd2cdb8, GLOVE = 0x131313,
      VEST = 0x2f3529, VEST2 = 0x3c4234, HELM = 0x3a4033, STRAP = 0x161716;
    const HIP = 0.92;
    const leg = (side) => {
      const t = new MB().limb([0, 0.02, 0], [0, -0.43, 0], 0.098, 0.068, PANTS, 12);
      if (side > 0) t.box(0.05, 0.13, 0.09, STRAP, 0.085, -0.17, 0).box(0.03, 0.05, 0.04, 0x2a2b2d, 0.1, -0.09, 0.015);                 // thigh holster
      else t.box(0.045, 0.1, 0.085, VEST2, -0.088, -0.2, 0);
      const th = t.mesh(mat);
      const sh = new MB().limb([0, 0.01, 0], [0, -0.4, 0.012], 0.066, 0.046, PANTS, 12)
        .sph(0.07, STRAP, 0, -0.005, -0.03, 0.9, 1.05, 0.75)                                                                              // knee pad
        .limb([0, -0.3, 0.01], [0, -0.42, 0.014], 0.056, 0.058, BOOT, 10)                                                                 // boot shaft
        .prof([[0.078, -0.49], [0.074, -0.4], [0.03, -0.385], [-0.03, -0.395], [-0.15, -0.44], [-0.195, -0.462], [-0.195, -0.49]], 0.108, BOOT, 0, 0.02)
        .box(0.112, 0.018, 0.27, 0x0a0a0a, 0, -0.492, -0.06).mesh(mat);
      sh.position.set(0, -0.43, 0); th.add(sh); th.shin = sh; return th;
    };
    const legL = leg(-1), legR = leg(1); legL.position.set(-0.095, HIP, 0); legR.position.set(0.095, HIP, 0);
    const torso = new THREE.Group(); torso.position.set(0, HIP, 0);
    const b = new MB();
    // stacked round sections, squashed front to back: pelvis, waist, chest, shoulder yoke
    const sec = (r0, r1, y0, y1, col, sz, z) => { const cg = new THREE.CylinderGeometry(r1, r0, y1 - y0, 14); cg.scale(1, 1, sz); b.add(cg, col, 0, (y0 + y1) / 2, z || 0); };
    sec(0.15, 0.158, -0.08, 0.1, PANTS, 0.72); sec(0.158, 0.172, 0.1, 0.27, JACKET2, 0.68); sec(0.172, 0.245, 0.27, 0.55, JACKET, 0.6); sec(0.245, 0.085, 0.55, 0.63, JACKET, 0.62);
    sec(0.163, 0.163, 0.07, 0.125, STRAP, 0.74);                                                                                          // belt
    sec(0.176, 0.222, 0.25, 0.52, VEST, 0.7, -0.004); sec(0.222, 0.15, 0.52, 0.58, VEST, 0.66, -0.004);                                   // plate carrier
    for (const px of [-0.085, 0, 0.085]) b.box(0.066, 0.1, 0.045, VEST2, px, 0.19, -0.128).box(0.068, 0.02, 0.048, STRAP, px, 0.235, -0.128); // mag pouches
    b.box(0.2, 0.22, 0.075, VEST2, 0, 0.39, 0.15).box(0.07, 0.07, 0.05, STRAP, 0.1, 0.3, 0.135).cyl(0.006, 0.2, STRAP, -0.085, 0.57, 0.15, 0); // pack, radio, aerial
    b.limb([-0.12, 0.56, -0.08], [-0.12, 0.56, 0.1], 0.03, 0.03, STRAP, 6).limb([0.12, 0.56, -0.08], [0.12, 0.56, 0.1], 0.03, 0.03, STRAP, 6);
    b.limb([0, 0.62, 0.005], [0, 0.7, 0], 0.055, 0.05, MASK, 10);
    const head = new THREE.SphereGeometry(0.112, 14, 11); head.scale(0.9, 1.14, 1.0); b.add(head, MASK, 0, 0.805, -0.005);
    const hel = new THREE.SphereGeometry(0.128, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.52); hel.scale(0.94, 1.0, 1.08); b.add(hel, HELM, 0, 0.835, 0.0);
    b.tor(0.119, 0.008, HELM, 0, 0.828, 0, Math.PI / 2, 0, 0).box(0.012, 0.11, 0.02, STRAP, 0.098, 0.775, -0.01).box(0.012, 0.11, 0.02, STRAP, -0.098, 0.775, -0.01);
    b.box(0.15, 0.03, 0.03, 0x54606a, 0, 0.81, -0.098).box(0.17, 0.045, 0.024, STRAP, 0, 0.81, -0.088);                                   // goggles
    // arms brought up onto the gun: shoulder, elbow, hand
    const armTo = (s, e, h) => { b.limb(s, e, 0.068, 0.052, JACKET, 10).limb(e, h, 0.052, 0.038, JACKET2, 10).sph(0.074, JACKET, s[0], s[1], s[2]).sph(0.054, JACKET2, e[0], e[1], e[2]);
      b.sph(0.046, GLOVE, h[0], h[1], h[2], 1, 0.85, 1.15);
      b.limb([s[0] * 0.98 + e[0] * 0.02, s[1] * 0.62 + e[1] * 0.38, s[2] * 0.62 + e[2] * 0.38], [s[0] * 0.5 + e[0] * 0.5, s[1] * 0.5 + e[1] * 0.5, s[2] * 0.5 + e[2] * 0.5], 0.066, 0.062, BAND, 10); };
    armTo([0.25, 0.54, 0], [0.26, 0.31, -0.13], [0.105, 0.37, -0.35]);
    armTo([-0.25, 0.54, 0], [-0.21, 0.3, -0.3], [0.06, 0.37, -0.7]);
    torso.add(b.mesh(mat));
    const guns = [];
    for (let i = 0; i < WEAPONS.length; i++) { const w = weapon(i, mat, false); w.g.position.set(0.07, 0.42, -0.4); w.g.scale.setScalar(1.12); w.g.visible = false; torso.add(w.g); guns.push(w.g); }
    guns[KNIFE].position.set(0.1, 0.4, -0.36); guns[PISTOL].position.set(0.08, 0.42, -0.62); guns[MOLOTOV].position.set(0.105, 0.36, -0.36);
    root.add(legL, legR, torso);
    return { root, legL, legR, torso, guns, phase: 0, fall: 0, crouchK: 0, HIP };
  }

  // e: { crouch, slideT, moveSpeed, pitch, w, alive }
  function poseSoldier(s, e, dt) {
    const k = Math.min(1, dt * 14), sliding = e.slideT > 0;
    s.crouchK += ((sliding ? 0.75 : e.crouch ? 0.6 : 0) - s.crouchK) * k;
    const c = s.crouchK, amp = sliding ? 0 : Math.min(1, e.moveSpeed / 4) * 0.7;
    s.phase += e.moveSpeed * dt * 2.1;
    const sw = Math.sin(s.phase) * amp;
    // thighs swing, knees bend on the back swing; crouching folds both
    s.legL.rotation.x = sw + c * 1.25; s.legR.rotation.x = -sw + c * 0.55;
    s.legL.shin.rotation.x = -(Math.max(0, -Math.cos(s.phase)) * amp * 1.1 + c * 1.9);
    s.legR.shin.rotation.x = -(Math.max(0, Math.cos(s.phase)) * amp * 1.1 + c * 1.75);
    if (sliding) { s.legL.rotation.x = 1.35; s.legR.rotation.x = 1.0; s.legL.shin.rotation.x = -0.25; s.legR.shin.rotation.x = -0.9; }
    const drop = c * (sliding ? 0.98 : 0.52);
    s.legL.position.y = s.legR.position.y = s.HIP - drop; s.torso.position.y = s.HIP - drop;
    s.torso.rotation.x = (sliding ? 0.55 : -c * 0.3) + e.pitch * 0.5;
    for (let i = 0; i < s.guns.length; i++) s.guns[i].visible = i === e.w;
    s.fall += ((e.alive ? 0 : 1) - s.fall) * Math.min(1, dt * 7);
    s.root.rotation.x = s.fall * 1.5; s.root.position.y += s.fall * 0.2;
  }

  return { MB, WEAPONS, KNIFE, PISTOL, MOLOTOV, weapon, soldier, poseSoldier };
})();
