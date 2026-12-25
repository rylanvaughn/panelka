'use strict';
/* Other players as a rigged, skinned figure (models/soldier.glb). The clip mixer drives the legs and body; on top of
   that the spine leans to the aim, the weapon is seated in the shoulder, and both arms are solved to reach its grips
   with the fingers curled round them. If the model cannot be loaded the game keeps the built soldier from models.js. */
const Human = (() => {
  const V3 = THREE.Vector3, Q = THREE.Quaternion, M4 = THREE.Matrix4, clamp = (v, a, b) => Math.max(a, Math.min(b, v === undefined ? 0 : v));
  const H = { ready: false }; let src = null, clips = null;
  const v1 = new V3(), v2 = new V3(), v3 = new V3(), v4 = new V3(), v5 = new V3(), v6 = new V3(), v7 = new V3(), v8 = new V3(), q1 = new Q(), qp = new Q(), qb = new Q(), m1 = new M4();
  // rotate a bone by q, or set its orientation, in world terms
  function rotW(b, q) { b.getWorldQuaternion(qb); b.parent.getWorldQuaternion(qp); b.quaternion.copy(qp.invert().multiply(q1.copy(q).multiply(qb))); }
  function setWQ(b, q) { b.parent.getWorldQuaternion(qp); b.quaternion.copy(qp.invert().multiply(q)); }
  const qa = new Q();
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
    if (!window.GLTFKit) return;
    const ver = window.PANELKA_BUILD ? '?v=' + window.PANELKA_BUILD : ''; let n = 0; const done = () => { if (++n === 3) { H.ready = true; cb && cb(); } }, fail = () => {};
    const tex = (f) => { const t = new THREE.TextureLoader().load(base + f + ver, done, undefined, fail); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; };
    H.tex = tex('soldier.webp'); H.nrm = tex('soldier_n.jpg');
    new GLTFKit.GLTFLoader().load(base + 'soldier.glb' + ver, (g) => { src = g.scene; clips = g.animations; done(); }, undefined, fail);
  }
  const FING = ['Index', 'Middle', 'Ring', 'Pinky'], BUTT = [0.3, 0.17, 0.36, 0.31];
  // gunMat: the material the weapon meshes use; rigMat(map): the skinned material for the body
  function make(gunMat, rigMat) {
    const inst = GLTFKit.SkeletonUtils.clone(src), root = new THREE.Group(), body = new THREE.Group(), bones = {}, mats = [];
    body.add(inst); root.add(body);
    inst.traverse(o => { if (o.name.indexOf('mixamorig') === 0) { bones[o.name.replace('mixamorig', '')] = o; o.userData.rq = o.quaternion.clone(); } if (o.isSkinnedMesh) { o.material = rigMat(); mats.push(o.material); o.frustumCulled = false; } });
    root.updateMatrixWorld(true);
    // how each hand bone sits relative to a frame of: fingers along -Z, back of the hand +Y. Measured from the rest pose.
    const handOff = (side) => { const h = bones[side + 'Hand'], wp = (n) => bones[side + 'Hand' + n].getWorldPosition(new V3()), f = wp('Middle1').sub(h.getWorldPosition(new V3())).normalize();
      const x = side === 'Right' ? wp('Pinky1').sub(wp('Index1')) : wp('Index1').sub(wp('Pinky1')); x.addScaledVector(f, -x.dot(f)).normalize(); const z = f.clone().negate(), y = new V3().crossVectors(z, x);
      return new Q().setFromRotationMatrix(new M4().makeBasis(x, y, z)).invert().multiply(h.getWorldQuaternion(new Q())); };
    const off = { Right: handOff('Right'), Left: handOff('Left') };
    const mixer = new THREE.AnimationMixer(inst), act = {};
    for (const c of clips) { const a = mixer.clipAction(c); a.play(); a.setEffectiveWeight(c.name === 'Idle' ? 1 : 0); act[c.name] = a; }
    const gunNode = new THREE.Group(), guns = []; gunNode.scale.setScalar(1.1); root.add(gunNode);
    for (let i = 0; i < Models.WEAPONS.length; i++) { const w = Models.weapon(i, gunMat, false); w.g.visible = false; gunNode.add(w.g); guns.push(w.g); }
    return { rig: true, root, body, inst, bones, off, mixer, act, gunNode, guns, mats, w: [1, 0, 0], fall: 0, crouchK: 0, dispose() { mixer.stopAllAction(); inst.traverse(o => { if (o.isSkinnedMesh) o.skeleton.dispose(); }); for (const m of mats) m.dispose(); } };
  }
  const rootQ = new Q(), aimQ = new Q(), pitchQ = new Q(), AX = new V3(), tmpQ = new Q(), hq = new Q(), T = new V3(), pole = new V3(), gm = new M4(), fL = new V3(), fR = new V3(), fqL = new Q(), fqR = new Q(), fwd = new V3(), X = new V3(1, 0, 0);
  // put one arm on a grip. G is the grip's world matrix; k is the size of the rig (1 for a body, less for view arms)
  function hand(s, side, G, curl, idx, poleV, lift, k) {
    const b = s.bones;
    T.set(0, lift * k, 0.074 * k).applyMatrix4(G); hq.setFromRotationMatrix(m1.extractRotation(G)).multiply(s.off[side]);
    ik(b[side + 'Arm'], b[side + 'ForeArm'], b[side + 'Hand'], T, poleV, hq);
    AX.set(1, 0, 0).applyQuaternion(tmpQ.setFromRotationMatrix(m1));       // the axis the knuckles hinge on
    for (let f = 0; f < 4; f++) for (let j = 1; j <= 3; j++) { const bn = b[side + 'Hand' + FING[f] + j]; bn.quaternion.copy(bn.userData.rq); rotW(bn, qa.setFromAxisAngle(AX, -curl[j - 1] * (f === 0 ? idx : 1 + f * 0.05))); }
    const sg = side === 'Right' ? -1 : 1; AX.set(0, 0, 1).applyQuaternion(tmpQ);
    for (let j = 1; j <= 3; j++) { const bn = b[side + 'HandThumb' + j]; bn.quaternion.copy(bn.userData.rq); if (j === 1) rotW(bn, qa.setFromAxisAngle(AX, sg * 0.55)); }
  }
  // e: { crouch, slideT, moveSpeed, pitch, w, alive }. The caller has already put root at the player's position and yaw.
  function pose(s, e, dt) {
    const b = s.bones, k = Math.min(1, dt * 12), sliding = e.slideT > 0, v = e.alive ? e.moveSpeed : 0;
    s.crouchK += ((sliding || e.crouch ? 1 : 0) - s.crouchK) * k; s.slideK = (s.slideK || 0) + ((sliding ? 1 : 0) - (s.slideK || 0)) * k;
    const run = sliding ? 0 : clamp((v - 2.6) / 2.2, 0, 1), walk = sliding ? 0 : clamp(v / 1.2, 0, 1) * (1 - run), tw = [1 - run - walk, walk, run];
    for (let i = 0; i < 3; i++) s.w[i] += (tw[i] - s.w[i]) * k;
    s.act.Idle.setEffectiveWeight(s.w[0]); s.act.Walk.setEffectiveWeight(s.w[1]); s.act.Run.setEffectiveWeight(s.w[2]); if (s.act.TPose) s.act.TPose.setEffectiveWeight(0);
    s.act.Walk.timeScale = clamp(v / 1.7, 0.7, 1.7); s.act.Run.timeScale = clamp(v / 4.6, 0.8, 1.45);
    s.fall += ((e.alive ? 0 : 1) - s.fall) * Math.min(1, dt * 7);
    s.root.rotation.x = s.fall * 1.5; s.root.position.y += s.fall * 0.22;
    s.body.position.set(0, 0, 0); s.mixer.update(dt); s.root.updateMatrixWorld(true);
    s.root.getWorldQuaternion(rootQ); AX.copy(X).applyQuaternion(rootQ); fwd.set(0, 0, -1).applyQuaternion(rootQ);
    // crouch and slide: sink the hips, then put the feet back where they were standing
    // The head goes where the game's head hit zone is (standing or ducked), whatever the clip is doing; the feet stay planted.
    const c = s.crouchK, sl = s.slideK, drop = e.alive ? (b.Head.getWorldPosition(v1).y - s.root.position.y + 0.1) - (1.64 - 0.65 * c) : 0;
    if (Math.abs(drop) > 0.005) {
      b.LeftFoot.getWorldPosition(fL); b.RightFoot.getWorldPosition(fR); b.LeftFoot.getWorldQuaternion(fqL); b.RightFoot.getWorldQuaternion(fqR);
      if (sl > 0.01) { fL.addScaledVector(fwd, 0.5 * sl); fR.addScaledVector(fwd, 0.28 * sl); s.body.position.z = 0.25 * sl; }
      s.body.position.y = -drop + 0.12 * sl; s.root.updateMatrixWorld(true);
      pole.copy(fwd).multiplyScalar(1).add(v7.set(0, 0.2, 0));
      ik(b.LeftUpLeg, b.LeftLeg, b.LeftFoot, fL, pole, fqL); ik(b.RightUpLeg, b.RightLeg, b.RightFoot, fR, pole, fqR);
    }
    // lean the spine and head into the aim
    const lean = e.pitch * 0.22 - 0.3 * sl + 0.12 * (c - sl);
    pitchQ.setFromAxisAngle(AX, lean); rotW(b.Spine, pitchQ); rotW(b.Spine1, pitchQ); rotW(b.Spine2, pitchQ); rotW(b.Neck, pitchQ.setFromAxisAngle(AX, e.pitch * 0.3 + 0.3 * sl));
    // long guns are shot bladed: support shoulder forward, head turned back onto the sights
    const blade = e.w < 4 ? 0.2 : 0; if (blade) { pitchQ.setFromAxisAngle(v7.set(0, 1, 0), -blade); rotW(b.Spine1, pitchQ); rotW(b.Spine2, pitchQ); pitchQ.setFromAxisAngle(v7, blade * 1.6); rotW(b.Neck, pitchQ); }
    // seat the weapon, then reach for it
    const wi = e.w, W = Models.WEAPONS[wi], GR = Models.GRIPS[wi]; s.wi = wi;
    for (let i = 0; i < s.guns.length; i++) s.guns[i].visible = i === wi && e.alive;
    if (!e.alive) return;                                         // a body lets go of its weapon
    aimQ.copy(rootQ).multiply(tmpQ.setFromAxisAngle(X, e.pitch * 0.92));
    if (wi < 4) { b.RightArm.getWorldPosition(v1); v2.set(-0.07, -0.035, -(BUTT[wi] - 0.03)).applyQuaternion(aimQ); }
    else if (wi === Models.PISTOL) { b.Neck.getWorldPosition(v1); v2.set(0.0, -0.05, -0.5).applyQuaternion(aimQ); }
    else { b.RightArm.getWorldPosition(v1); v2.set(0.05, -0.24, -0.36).applyQuaternion(aimQ); }
    s.gunNode.position.copy(s.root.worldToLocal(v1.add(v2))); s.gunNode.quaternion.copy(rootQ).invert().multiply(aimQ); s.gunNode.updateMatrixWorld(true);
    hand(s, 'Right', gm.multiplyMatrices(s.guns[wi].matrixWorld, GR.r), GR.rc, GR.ri, pole.set(0.55, -1, 0.25).applyQuaternion(aimQ), 0.004, 1);
    if (GR.l) hand(s, 'Left', gm.multiplyMatrices(s.guns[wi].matrixWorld, GR.l), GR.lc, 1, pole.set(-0.6, -1, 0.15).applyQuaternion(aimQ), wi === Models.PISTOL ? 0.004 : -0.024, 1);
  }
  // ---- your own arms in first person: the same model cut down to its arms, each one free of the body so it always reaches
  const ARMSET = /^(Left|Right)(Arm|ForeArm|Hand)/; let armGeo = null;
  function armsGeometry(mesh) {
    if (armGeo) return armGeo;
    const g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight, idx = g.index, bones = mesh.skeleton.bones, n = si.count, keep = new Uint8Array(n);
    const G4 = ['getX', 'getY', 'getZ', 'getW'];
    const MOVES = /^(Left|Right)(Shoulder|Arm|ForeArm|Hand)/, nm = bones.map(b => b.name.replace('mixamorig', ''));
    // keep a vertex only when the arm leads it and nothing in the body holds any of it back
    for (let i = 0; i < n; i++) { let bw = -1, bi = 0, tot = 0, mv = 0; for (let c = 0; c < 4; c++) { const w = sw[G4[c]](i), j = si[G4[c]](i); tot += w; if (MOVES.test(nm[j])) mv += w; if (w > bw) { bw = w; bi = j; } } keep[i] = ARMSET.test(nm[bi]) && mv > tot * 0.985 ? 1 : 0; }
    const out = [];
    for (let t = 0; t < idx.count; t += 3) { const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2); if (keep[a] + keep[b] + keep[c] === 3) out.push(a, b, c); }
    armGeo = new THREE.BufferGeometry(); for (const k in g.attributes) armGeo.setAttribute(k, g.attributes[k]); armGeo.setIndex(out); return armGeo;
  }
  const FPK = 0.84, SH = { Right: new V3(0.21, -0.29, 0.17), Left: new V3(-0.2, -0.3, 0.08) }, REST = new M4().makeRotationFromEuler(new THREE.Euler(0.4, 0.5, 2.2)).setPosition(-0.3, -0.7, -0.05), S0 = new V3(), lm = new M4();
  function makeArms(rigMat) {
    const inst = GLTFKit.SkeletonUtils.clone(src), root = new THREE.Group(), bones = {}, mats = []; root.scale.setScalar(FPK); root.add(inst);
    inst.traverse(o => { if (o.name.indexOf('mixamorig') === 0) { bones[o.name.replace('mixamorig', '')] = o; o.userData.rq = o.quaternion.clone(); o.userData.rp = o.position.clone(); }
      if (o.isSkinnedMesh) { if (/visor/i.test(o.name)) o.visible = false; else { o.geometry = armsGeometry(o); o.material = rigMat(); mats.push(o.material); o.frustumCulled = false; } } });
    for (const sd of ['Left', 'Right']) { bones[sd + 'ForeArm'].position.multiplyScalar(1.2); bones[sd + 'Hand'].position.multiplyScalar(1.12); }      // a little more arm than hand, so the shoulder stays out of view
    root.updateMatrixWorld(true);
    const wp = (n) => bones[n].getWorldPosition(new V3());
    const handOff = (side) => { const f = wp(side + 'HandMiddle1').sub(wp(side + 'Hand')).normalize(), x = side === 'Right' ? wp(side + 'HandPinky1').sub(wp(side + 'HandIndex1')) : wp(side + 'HandIndex1').sub(wp(side + 'HandPinky1'));
      x.addScaledVector(f, -x.dot(f)).normalize(); const z = f.clone().negate(), y = new V3().crossVectors(z, x); return new Q().setFromRotationMatrix(new M4().makeBasis(x, y, z)).invert().multiply(bones[side + 'Hand'].getWorldQuaternion(new Q())); };
    const reach = (side) => (wp(side + 'Arm').distanceTo(wp(side + 'ForeArm')) + wp(side + 'ForeArm').distanceTo(wp(side + 'Hand'))) * 0.9;
    return { root, bones, off: { Right: handOff('Right'), Left: handOff('Left') }, reach: { Right: reach('Right'), Left: reach('Left') }, mats };
  }
  function fpArm(s, side, G, curl, idx, poleV, lift) {
    const b = s.bones, sh = b[side + 'Shoulder'], a = b[side + 'Arm'], fa = b[side + 'ForeArm'];
    sh.position.copy(sh.userData.rp); sh.quaternion.copy(sh.userData.rq); a.quaternion.copy(a.userData.rq); fa.quaternion.copy(fa.userData.rq);
    // the shoulder sits low and behind the eye, and comes forward when the grip is further than the arm is long
    T.set(0, lift * FPK, 0.074 * FPK).applyMatrix4(G); S0.copy(SH[side]); const d = S0.distanceTo(T), r = s.reach[side]; if (d > r) { const q = 1 - r / d; S0.lerp(T, q); S0.y -= q * 0.16; }
    a.getWorldPosition(v1); sh.getWorldPosition(v2); v2.add(S0).sub(v1); sh.position.copy(sh.parent.worldToLocal(v2));
    hand(s, side, G, curl, idx, poleV, lift, FPK);
  }
  // v: the view weapon ({ g, larm }), wi: which weapon. Everything here is in the view scene, where the eye is the origin.
  function poseArms(s, v, wi) {
    const GR = Models.GRIPS[wi]; v.g.updateMatrixWorld(true);
    fpArm(s, 'Right', gm.multiplyMatrices(v.g.matrixWorld, GR.r), GR.rc, GR.ri, pole.set(0.7, -1, 0.5), 0.004);
    if (GR.l) { lm.copy(v.g.matrixWorld); if (v.larm) { v.larm.updateMatrix(); lm.multiply(v.larm.matrix); } fpArm(s, 'Left', gm.multiplyMatrices(lm, GR.l), GR.lc, 1, pole.set(-0.7, -1, 0.35), wi === Models.PISTOL ? 0.004 : -0.02); }
    else fpArm(s, 'Left', REST, [0.3, 0.5, 0.4], 1, pole.set(-0.7, -1, 0.35), 0);
  }
  H.load = load; H.make = make; H.pose = pose; H.makeArms = makeArms; H.poseArms = poseArms; return H;
})();
