'use strict';
/* Players as a rigged, skinned figure (models/soldier.glb), and your own arms cut from the same model.
   A clip mixer drives the legs and body. On top of that the spine leans to the aim, the weapon is seated in the shoulder,
   and each hand is solved onto the weapon from Guns.GRASP: the palm is laid against the grip, the arm reaches the wrist,
   and every finger is bent, joint by joint, until it lies on the surface of what it holds.
   If the model cannot be loaded the game keeps the drawn soldier and arms from models.js. */
const Human = (() => {
  const V3 = THREE.Vector3, Q = THREE.Quaternion, M4 = THREE.Matrix4, clamp = (v, a, b) => Math.max(a, Math.min(b, v === undefined ? 0 : v));
  const H = { ready: false }; let src = null, clips = null;
  const v1 = new V3(), v2 = new V3(), v3 = new V3(), v4 = new V3(), v5 = new V3(), v6 = new V3(), v7 = new V3(), v8 = new V3(), q1 = new Q(), qp = new Q(), qb = new Q(), m1 = new M4(), qa = new Q();
  // rotate a bone by q, or set its orientation, in world terms
  function rotW(b, q) { b.getWorldQuaternion(qb); b.parent.getWorldQuaternion(qp); b.quaternion.copy(qp.invert().multiply(q1.copy(q).multiply(qb))); }
  function setWQ(b, q) { b.parent.getWorldQuaternion(qp); b.quaternion.copy(qp.invert().multiply(q)); }
  // two bone reach: bend a-b-c so c lands on T, with the middle joint pushed toward pole
  function ik(a, b, c, T, pole, endQ) {
    const S = a.getWorldPosition(v1), E0 = b.getWorldPosition(v2), W0 = c.getWorldPosition(v3), l1 = S.distanceTo(E0), l2 = E0.distanceTo(W0);
    const dir = v4.copy(T).sub(S); let d = dir.length() || 1e-6; dir.multiplyScalar(1 / d); d = clamp(d, Math.abs(l1 - l2) * 1.02 + 1e-4, (l1 + l2) * 0.999);
    const ca = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), sa = Math.sqrt(1 - ca * ca), pp = v5.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    const E = v6.copy(S).addScaledVector(dir, l1 * ca).addScaledVector(pp, l1 * sa);
    rotW(a, qa.setFromUnitVectors(v7.copy(E0).sub(S).normalize(), v8.copy(E).sub(S).normalize()));
    b.getWorldPosition(v2); c.getWorldPosition(v3); const Tc = v8.copy(S).addScaledVector(dir, d);
    rotW(b, qa.setFromUnitVectors(v7.copy(v3).sub(v2).normalize(), Tc.sub(v2).normalize()));
    if (endQ) setWQ(c, endQ);
  }
  function load(base, cb) {
    if (!window.GLTFKit || typeof Guns === 'undefined') return;
    const ver = window.PANELKA_BUILD ? '?v=' + window.PANELKA_BUILD : ''; let n = 0; const done = () => { if (++n === 3) { H.ready = true; cb && cb(); } }, fail = () => {};
    const tex = (f) => { const t = new THREE.TextureLoader().load(base + f + ver, done, undefined, fail); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; };
    H.tex = tex('soldier.webp'); H.nrm = tex('soldier_n.jpg');
    new GLTFKit.GLTFLoader().load(base + 'soldier.glb' + ver, (g) => { src = g.scene; clips = g.animations; done(); }, undefined, fail);
  }
  const FING = ['Index', 'Middle', 'Ring', 'Pinky'];
  /* The hand, measured on the model at full size in the hand's own frame (x across the knuckles, y out of the back of the hand,
     z toward the wrist): the palm's skin lies PALM below the bones, a finger is FT thick to its pad, and something held in a
     fist sits GZ in front of the wrist joint and GX toward the little finger. */
  const PALM = 0.017, FT = 0.0125, GZ = 0.116, GX = 0.013;
  // thumb poses as directions in that frame for a right hand: first the base of the thumb, then its end
  const THUMB = { grip: [[0.2, -0.8, -0.56], [0.5, -0.55, -0.67]], side: [[-0.8, -0.36, -0.48], [-0.88, -0.22, -0.42]], over: [[-0.1, -0.9, -0.42], [0.35, -0.85, -0.4]], wrap: [[0.25, -0.78, -0.57], [0.6, -0.36, -0.71]], fwd: [[-0.5, 0.12, -0.86], [-0.45, 0.14, -0.88]] };
  // per hand: how the hand bone sits in that frame, and where each finger's joints are in the plane the finger bends in
  function handInfo(bones, side) {
    const wp = (n) => bones[side + 'Hand' + n].getWorldPosition(new V3()), h = bones[side + 'Hand'].getWorldPosition(new V3()), f = wp('Middle1').sub(h).normalize();
    const x = side === 'Right' ? wp('Pinky1').sub(wp('Index1')) : wp('Index1').sub(wp('Pinky1')); x.addScaledVector(f, -x.dot(f)).normalize(); const z = f.clone().negate(), y = new V3().crossVectors(z, x);
    const off = new Q().setFromRotationMatrix(new M4().makeBasis(x, y, z)).invert().multiply(bones[side + 'Hand'].getWorldQuaternion(new Q()));
    const fd = FING.map(n => { const p = [1, 2, 3, 4].map(j => wp(n + j)), d = p[0].clone().sub(h); return { u: -d.dot(z), w: -d.dot(y), l: [p[1].distanceTo(p[0]), p[2].distanceTo(p[1]), p[3].distanceTo(p[2])] }; });
    return { off, fd };
  }
  // one phalanx: from joint P, of length l, laid onto the circle of radius R round C, going the way a finger closes
  function step(P, l, C, R, prev) {
    const du = C[0] - P[0], dw = C[1] - P[1], d = Math.hypot(du, dw) || 1e-6, base = Math.atan2(dw, du);
    if (d >= R + l) return base - Math.asin(clamp(R / d, 0, 1));                           // too far to touch: aim along the tangent
    if (d <= Math.abs(R - l)) return prev + 0.5;
    const al = Math.acos(clamp((l * l + d * d - R * R) / (2 * l * d), -1, 1));
    for (const a of [base - al, base + al]) { const qu = P[0] + l * Math.cos(a) - C[0], qw = P[1] + l * Math.sin(a) - C[1]; if ((P[0] - C[0]) * qw - (P[1] - C[1]) * qu > 0) return a; }
    return base - al;
  }
  const gc = new V3(), gA = new V3(), gN = new V3(), gX = new V3(), gY = new V3(), gZ = new V3(), hq = new Q(), T = new V3(), tq = new Q(), td = new V3();
  /* Close one hand on a grip. Gm: the weapon's world matrix. gr: the grip from Guns.GRASP. k: the size of this rig (1 for a body).
     before(T): called with the wrist's target before the arm is solved, so the caller can move the shoulder. */
  function grasp(s, side, Gm, gr, k, poleV, before) {
    const b = s.bones, info = s.hand[side], sx = side === 'Right' ? 1 : -1, sc = v1.setFromMatrixColumn(Gm, 0).length(), r = gr.r * sc;
    m1.extractRotation(Gm); gc.set(gr.c[0], gr.c[1], gr.c[2]).applyMatrix4(Gm); gA.set(gr.a[0], gr.a[1], gr.a[2]).applyMatrix4(m1); gN.set(gr.n[0], gr.n[1], gr.n[2]).applyMatrix4(m1);
    gN.addScaledVector(gA, -gN.dot(gA)).normalize(); gX.copy(gA).multiplyScalar(sx); gY.copy(gN).negate(); gZ.crossVectors(gX, gY);
    // the wrist goes where it must for the hollow of the fist to sit on the grip's centre
    T.copy(gc).addScaledVector(gX, -sx * GX * k).addScaledVector(gY, PALM * k + r).addScaledVector(gZ, GZ * k);
    hq.setFromRotationMatrix(m1.makeBasis(gX, gY, gZ)).multiply(info.off);
    if (before) before(T);
    ik(b[side + 'Arm'], b[side + 'ForeArm'], b[side + 'Hand'], T, poleV, hq);
    const C = [GZ * k, PALM * k + r], R = r + FT * k;
    for (let f = 0; f < 4; f++) {
      const d = info.fd[f], fixed = f === 0 && gr.index; let P = [d.u, d.w], prev = 0;
      for (let j = 0; j < 3; j++) {
        let flex;
        if (fixed) flex = gr.index[j]; else { let a = step(P, d.l[j], C, R, prev); while (a < prev - 0.3) a += Math.PI * 2; flex = clamp(a - prev, -0.12, 1.75); }
        const a2 = prev + flex; P = [P[0] + d.l[j] * Math.cos(a2), P[1] + d.l[j] * Math.sin(a2)]; prev = a2;
        const bn = b[side + 'Hand' + FING[f] + (j + 1)]; bn.quaternion.copy(bn.userData.rq); if (fixed && j === 0 && gr.lift) rotW(bn, qa.setFromAxisAngle(gY, sx * gr.lift)); rotW(bn, qa.setFromAxisAngle(gX, -flex));
      }
    }
    const tp = THUMB[gr.thumb || 'grip'];
    for (let j = 0; j < 3; j++) { const bn = b[side + 'HandThumb' + (j + 1)]; bn.quaternion.copy(bn.userData.rq); }
    for (let j = 0; j < 2; j++) {
      const a = b[side + 'HandThumb' + (j + 1)], e = b[side + 'HandThumb' + (j === 0 ? 2 : 4)]; a.getWorldPosition(v2); e.getWorldPosition(v3); v3.sub(v2).normalize();
      td.set(0, 0, 0).addScaledVector(gX, tp[j][0] * sx).addScaledVector(gY, tp[j][1]).addScaledVector(gZ, tp[j][2]).normalize(); rotW(a, tq.setFromUnitVectors(v3, td));
    }
  }
  // gunMat: the material the weapon meshes use; rigMat(): the skinned material for the body
  function make(gunMat, rigMat) {
    const inst = GLTFKit.SkeletonUtils.clone(src), root = new THREE.Group(), body = new THREE.Group(), bones = {}, mats = [];
    body.add(inst); root.add(body);
    inst.traverse(o => { if (o.name.indexOf('mixamorig') === 0) { bones[o.name.replace('mixamorig', '')] = o; o.userData.rq = o.quaternion.clone(); } if (o.isSkinnedMesh) { o.material = rigMat(); mats.push(o.material); o.frustumCulled = false; } });
    root.updateMatrixWorld(true);
    const hand = { Right: handInfo(bones, 'Right'), Left: handInfo(bones, 'Left') };
    const mixer = new THREE.AnimationMixer(inst), act = {};
    for (const c of clips) { const a = mixer.clipAction(c); a.play(); a.setEffectiveWeight(c.name === 'Idle' ? 1 : 0); act[c.name] = a; }
    const gunNode = new THREE.Group(), guns = []; gunNode.scale.setScalar(1.1); root.add(gunNode);
    for (let i = 0; i < Models.WEAPONS.length; i++) { const w = Models.weapon(i, gunMat, false, true); w.g.visible = false; gunNode.add(w.g); guns.push(w.g); }
    return { rig: true, root, body, inst, bones, hand, mixer, act, gunNode, guns, mats, w: [1, 0, 0], fall: 0, crouchK: 0, dispose() { mixer.stopAllAction(); inst.traverse(o => { if (o.isSkinnedMesh) o.skeleton.dispose(); }); for (const m of mats) m.dispose(); } };
  }
  const rootQ = new Q(), aimQ = new Q(), pitchQ = new Q(), AX = new V3(), tmpQ = new Q(), pole = new V3(), fL = new V3(), fR = new V3(), fqL = new Q(), fqR = new Q(), fwd = new V3(), X = new V3(1, 0, 0);
  // e: { crouch, slideT, moveSpeed, pitch, w, alive }. The caller has already put root at the player's position and yaw.
  function pose(s, e, dt) {
    const b = s.bones, k = Math.min(1, dt * 12), sliding = e.slideT > 0, v = e.alive ? e.moveSpeed : 0;
    s.crouchK += ((sliding || e.crouch ? 1 : 0) - s.crouchK) * k; s.slideK = (s.slideK || 0) + ((sliding ? 1 : 0) - (s.slideK || 0)) * k;
    const run = sliding ? 0 : clamp((v - 2.6) / 2.2, 0, 1), walk = sliding ? 0 : clamp(v / 1.2, 0, 1) * (1 - run), tw = [1 - run - walk, walk, run];
    for (let i = 0; i < 3; i++) s.w[i] += (tw[i] - s.w[i]) * k;
    s.act.Idle.setEffectiveWeight(s.w[0]); s.act.Walk.setEffectiveWeight(s.w[1]); s.act.Run.setEffectiveWeight(s.w[2]);
    s.act.Walk.timeScale = clamp(v / 1.7, 0.7, 1.7); s.act.Run.timeScale = clamp(v / 4.6, 0.8, 1.45);
    s.fall += ((e.alive ? 0 : 1) - s.fall) * Math.min(1, dt * 7);
    s.root.rotation.x = s.fall * 1.5; s.root.position.y += s.fall * 0.22;
    s.body.position.set(0, 0, 0); s.mixer.update(dt); s.root.updateMatrixWorld(true);
    s.root.getWorldQuaternion(rootQ); AX.copy(X).applyQuaternion(rootQ); fwd.set(0, 0, -1).applyQuaternion(rootQ);
    // The head goes where the game's head hit zone is (standing or ducked), whatever the clip is doing; the feet stay planted.
    const c = s.crouchK, sl = s.slideK, drop = e.alive ? (b.Head.getWorldPosition(v1).y - s.root.position.y + 0.1) - (1.64 - 0.65 * c) : 0;
    if (Math.abs(drop) > 0.005) {
      b.LeftFoot.getWorldPosition(fL); b.RightFoot.getWorldPosition(fR); b.LeftFoot.getWorldQuaternion(fqL); b.RightFoot.getWorldQuaternion(fqR);
      if (sl > 0.01) { fL.addScaledVector(fwd, 0.5 * sl); fR.addScaledVector(fwd, 0.28 * sl); s.body.position.z = 0.25 * sl; }
      s.body.position.y = -drop + 0.12 * sl; s.root.updateMatrixWorld(true);
      pole.copy(fwd).add(v7.set(0, 0.2, 0));
      ik(b.LeftUpLeg, b.LeftLeg, b.LeftFoot, fL, pole, fqL); ik(b.RightUpLeg, b.RightLeg, b.RightFoot, fR, pole, fqR);
    }
    // lean the spine and head into the aim
    const lean = e.pitch * 0.22 - 0.3 * sl + 0.12 * (c - sl);
    pitchQ.setFromAxisAngle(AX, lean); rotW(b.Spine, pitchQ); rotW(b.Spine1, pitchQ); rotW(b.Spine2, pitchQ); rotW(b.Neck, pitchQ.setFromAxisAngle(AX, e.pitch * 0.3 + 0.3 * sl));
    // long guns are shot bladed: support shoulder forward, head turned back onto the sights
    const blade = e.w < 4 ? 0.2 : 0; if (blade) { pitchQ.setFromAxisAngle(v7.set(0, 1, 0), -blade); rotW(b.Spine1, pitchQ); rotW(b.Spine2, pitchQ); pitchQ.setFromAxisAngle(v7, blade * 1.6); rotW(b.Neck, pitchQ); }
    // seat the weapon, then close the hands on it
    const wi = e.w, GR = Guns.GRASP[wi], sp = Guns.SPEC[Models.WEAPONS[wi].id];
    for (let i = 0; i < s.guns.length; i++) s.guns[i].visible = i === wi && e.alive;
    if (!e.alive) return;                                         // a body lets go of its weapon
    aimQ.copy(rootQ).multiply(tmpQ.setFromAxisAngle(X, e.pitch * 0.92));
    if (wi < 4) { b.RightArm.getWorldPosition(v1); v2.set(-0.075, -0.045, -(sp.butt * 1.1 - 0.035)).applyQuaternion(aimQ); }
    else if (wi === Models.PISTOL) { b.Neck.getWorldPosition(v1); v2.set(0.0, -0.05, -0.52).applyQuaternion(aimQ); }
    else { b.RightArm.getWorldPosition(v1); v2.set(0.05, -0.24, -0.36).applyQuaternion(aimQ); }
    s.gunNode.position.copy(s.root.worldToLocal(v1.add(v2))); s.gunNode.quaternion.copy(rootQ).invert().multiply(aimQ); s.gunNode.updateMatrixWorld(true);
    grasp(s, 'Right', s.guns[wi].matrixWorld, GR.r, 1, pole.set(0.55, -1, 0.25).applyQuaternion(aimQ));
    if (GR.l) grasp(s, 'Left', s.guns[wi].matrixWorld, GR.l, 1, pole.set(-0.6, -1, 0.15).applyQuaternion(aimQ));
  }
  // ---- your own arms in first person: the same model cut down to its arms, each one free of the body so it always reaches
  const ARMSET = /^(Left|Right)(Arm|ForeArm|Hand)/; let armGeo = null;
  function armsGeometry(mesh) {
    if (armGeo) return armGeo;
    const g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, idx = g.index, bones = mesh.skeleton.bones, n = si.count, keep = new Uint8Array(n);
    const G4 = ['getX', 'getY', 'getZ', 'getW'], MOVES = /^(Left|Right)(Shoulder|Arm|ForeArm|Hand)/, nm = bones.map(b => b.name.replace('mixamorig', ''));
    // keep a vertex only when the arm leads it and nothing in the body holds any of it back
    for (let i = 0; i < n; i++) { let bw = -1, bi = 0, tot = 0, mv = 0; for (let c = 0; c < 4; c++) { const w = sw[G4[c]](i), j = si[G4[c]](i); tot += w; if (MOVES.test(nm[j])) mv += w; if (w > bw) { bw = w; bi = j; } } keep[i] = ARMSET.test(nm[bi]) && mv > tot * 0.985 ? 1 : 0; }
    const out = [];
    for (let t = 0; t < idx.count; t += 3) { const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2); if (keep[a] + keep[b] + keep[c] === 3) out.push(a, b, c); }
    armGeo = new THREE.BufferGeometry(); for (const k in g.attributes) armGeo.setAttribute(k, g.attributes[k]); armGeo.setIndex(out); return armGeo;
  }
  const FPK = 0.8, SH = { Right: new V3(0.21, -0.29, 0.17), Left: new V3(-0.2, -0.3, 0.08) }, REST = new M4().makeTranslation(-0.3, -0.75, -0.05), RESTG = { c: [0, 0, 0], a: [0, 0, 1], n: [0, 1, 0], r: 0.03, thumb: 'side' }, S0 = new V3(), lm = new M4();
  function makeArms(rigMat) {
    const inst = GLTFKit.SkeletonUtils.clone(src), root = new THREE.Group(), bones = {}, mats = []; root.scale.setScalar(FPK); root.add(inst);
    inst.traverse(o => { if (o.name.indexOf('mixamorig') === 0) { bones[o.name.replace('mixamorig', '')] = o; o.userData.rq = o.quaternion.clone(); o.userData.rp = o.position.clone(); }
      if (o.isSkinnedMesh) { if (/visor/i.test(o.name)) o.visible = false; else { o.geometry = armsGeometry(o); o.material = rigMat(); mats.push(o.material); o.frustumCulled = false; } } });
    for (const sd of ['Left', 'Right']) { bones[sd + 'ForeArm'].position.multiplyScalar(1.2); bones[sd + 'Hand'].position.multiplyScalar(1.12); }      // a little more arm than hand, so the shoulder stays out of view
    root.updateMatrixWorld(true);
    const wp = (n) => bones[n].getWorldPosition(new V3()), reach = (side) => (wp(side + 'Arm').distanceTo(wp(side + 'ForeArm')) + wp(side + 'ForeArm').distanceTo(wp(side + 'Hand'))) * 0.9;
    return { root, bones, hand: { Right: handInfo(bones, 'Right'), Left: handInfo(bones, 'Left') }, reach: { Right: reach('Right'), Left: reach('Left') }, mats };
  }
  function fpArm(s, side, Gm, gr, poleV) {
    const b = s.bones, sh = b[side + 'Shoulder'], a = b[side + 'Arm'], fa = b[side + 'ForeArm'];
    sh.position.copy(sh.userData.rp); sh.quaternion.copy(sh.userData.rq); a.quaternion.copy(a.userData.rq); fa.quaternion.copy(fa.userData.rq);
    // the shoulder sits low and behind the eye, and comes forward when the grip is further than the arm is long
    grasp(s, side, Gm, gr, FPK, poleV, (W) => { S0.copy(SH[side]); const d = S0.distanceTo(W), r = s.reach[side]; if (d > r) { const q = 1 - r / d; S0.lerp(W, q); S0.y -= q * 0.16; }
      a.getWorldPosition(v1); sh.getWorldPosition(v2); v2.add(S0).sub(v1); sh.position.copy(sh.parent.worldToLocal(v2)); });
  }
  // v: the view weapon ({ g, larm }), wi: which weapon. Everything here is in the view scene, where the eye is the origin.
  const LCHAIN = ['LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand'].concat(...FING.concat(['Thumb']).map(f => [1, 2, 3].map(j => 'LeftHand' + f + j)));
  function poseArms(s, v, wi, dt) {
    const GR = Guns.GRASP[wi]; v.g.updateMatrixWorld(true);
    fpArm(s, 'Right', v.g.matrixWorld, GR.r, pole.set(0.7, -1, 0.5));
    // the support hand: on the fore end, or on the magazine while it is out of the gun
    const onMag = GR.m && v.mag && v.mag.position.y < -0.004, key = wi * 3 + (onMag ? 2 : GR.l ? 1 : 0);
    if (key !== s.lkey) { if (s.lkey !== undefined) { s.blend = 0.16; s.from = LCHAIN.map(n => ({ q: s.bones[n].quaternion.clone(), p: s.bones[n].position.clone() })); } s.lkey = key; }
    if (onMag) { v.mag.updateMatrix(); fpArm(s, 'Left', lm.copy(v.g.matrixWorld).multiply(v.mag.matrix), GR.m, pole.set(-0.7, -1, 0.35)); }
    else if (GR.l) fpArm(s, 'Left', v.g.matrixWorld, GR.l, pole.set(-0.7, -1, 0.35));
    else fpArm(s, 'Left', REST, RESTG, pole.set(-0.7, -1, 0.35));
    if (s.blend > 0) {                                                   // ease from the old hold into the new one
      s.blend -= dt || 0.016; const t = clamp(1 - s.blend / 0.16, 0, 1), e = t * t * (3 - 2 * t);
      LCHAIN.forEach((n, i) => { const bn = s.bones[n], f = s.from[i]; tq.copy(bn.quaternion); bn.quaternion.copy(f.q).slerp(tq, e); if (i === 0) { td.copy(bn.position); bn.position.copy(f.p).lerp(td, e); } });
    }
  }
  H.load = load; H.make = make; H.pose = pose; H.makeArms = makeArms; H.poseArms = poseArms; return H;
})();
