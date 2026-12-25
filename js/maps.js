'use strict';
/* Map definitions and the World: box geometry, vertex baked lighting, collision, raycasts and bot navigation.
   Every map is point symmetric through the origin so both sides are identical. */
const Maps = (() => {
  class MapB {
    constructor() { this.boxes = []; this.lights = []; this.spawns = []; this.sg = 1; }
    bx(x0, y0, z0, x1, y1, z1, tex, o) {
      if (this.sg < 0) { const a = -x1, b = -x0, c = -z1, d = -z0; x0 = a; x1 = b; z0 = c; z1 = d; }
      this.boxes.push(Object.assign({ min: [x0, y0, z0], max: [x1, y1, z1], tex }, o || {}));
    }
    // box given by centre, footprint and height, standing at y0
    b(cx, cz, w, d, h, tex, y0, o) { y0 = y0 || 0; this.bx(cx - w / 2, y0, cz - d / 2, cx + w / 2, y0 + h, cz + d / 2, tex, o); }
    light(x, y, z, c, i, r, fx, o) { this.lights.push(Object.assign({ p: [x * this.sg, y, z * this.sg], c, i, r, fx: fx || 'none' }, o || {})); }
    spawn(x, z, yaw, y) { this.spawns.push({ p: [x * this.sg, y || 0, z * this.sg], yaw: this.sg > 0 ? yaw : yaw + Math.PI, side: this.sg > 0 ? 0 : 1 }); }
    sym(fn) { this.sg = 1; fn(this); this.sg = -1; fn(this); this.sg = 1; }
    // a shaped prop: the outline pts [[u, y], ...] swept along 'x' or 'z' from a0 to a1. Drawn only; pair it with an inv box to collide.
    prism(axis, a0, a1, pts, tex, o) {
      if (this.sg < 0) { const t = -a1; a1 = -a0; a0 = t; pts = pts.map(q => [-q[0], q[1]]); }
      const us = pts.map(q => q[0]), ys = pts.map(q => q[1]), u0 = Math.min(...us), u1 = Math.max(...us), y0 = Math.min(...ys), y1 = Math.max(...ys);
      this.boxes.push(Object.assign({ min: axis === 'x' ? [a0, y0, u0] : [u0, y0, a0], max: axis === 'x' ? [a1, y1, u1] : [u1, y1, a1], tex, nc: 1, prism: { axis, a0, a1, pts } }, o || {}));
    }
    // concrete road barrier with the sloped foot, filling the given footprint
    jersey(x0, z0, x1, z1, h) {
      h = h || 1; this.bx(x0, 0, z0, x1, h, z1, 'concrete', { inv: 1 });
      const alongX = (x1 - x0) >= (z1 - z0), c = alongX ? (z0 + z1) / 2 : (x0 + x1) / 2, w = (alongX ? z1 - z0 : x1 - x0) / 2;
      this.prism(alongX ? 'x' : 'z', alongX ? x0 : z0, alongX ? x1 : z1, [[c - w, 0], [c + w, 0], [c + w, h * 0.2], [c + w * 0.48, h * 0.5], [c + w * 0.36, h], [c - w * 0.36, h], [c - w * 0.48, h * 0.5], [c - w, h * 0.2]], 'concrete');
    }
    barrel(x, z, tex, h) {
      h = h || 0.92; this.bx(x - 0.3, 0, z - 0.3, x + 0.3, h, z + 0.3, tex || 'metal_r', { cyl: 'y' });
      for (const y of [0.02, h * 0.36, h * 0.68, h - 0.05]) this.bx(x - 0.32, y, z - 0.32, x + 0.32, y + 0.035, z + 0.32, 'metal_dark', { nc: 1, cyl: 'y' });
    }
    stairsX(x0, x1, z0, z1, H, n, tex) { // rises from x0 toward x1, solid underneath
      const dx = (x1 - x0) / n;
      for (let i = 0; i < n; i++) { const a = x0 + dx * i; this.bx(Math.min(a, x1), 0, z0, Math.max(a, x1), H * (i + 1) / n, z1, tex); }
    }
  }
  // nine rays over a hemisphere, as [tangent, bitangent, normal] parts: six low, three high
  const AO_DIRS = [], AO_N = 9;
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + 0.3, e = 0.42; AO_DIRS.push([Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)]); }
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2 + 1.1, e = 1.05; AO_DIRS.push([Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)]); }
  const NC = { nc: 1 }, DEC = { nc: 1, dec: 1 }, INV = { inv: 1 }, ROUND = { cyl: 'y' };
  const SOD = [1.0, 0.62, 0.26], COOL = [0.72, 0.86, 1.0], WARM = [1.0, 0.8, 0.52], TUBE = [0.74, 0.95, 0.84], RED = [1.0, 0.16, 0.1];
  const E = -Math.PI / 2; // yaw facing +X

  const LIST = [
    {
      name: 'ДВОР', en: 'DVOR', sub: 'Panel block courtyard', half: [19, 13], snow: true,
      sky: [[0.035, 0.045, 0.075], [0.16, 0.11, 0.09]], fog: [[0.075, 0.075, 0.095], 10, 70], amb: [0.085, 0.1, 0.14], sun: [0.62, 0.62, 0.28],
      build(m) {
        m.bx(-25, -1, -13, 25, 0, 13, 'snow');
        m.bx(-19, -0.5, -1.6, 19, 0.02, 1.6, 'asphalt', NC);
        m.bx(-0.9, -0.5, -13, 0.9, 0.02, 13, 'asphalt', NC);
        m.b(0, 0, 4, 3, 3.2, 'brick', 0, { top: 'concrete' });                    // transformer booth
        m.bx(-0.6, 1.2, 1.5, 0.6, 2.4, 1.53, 'warn', DEC); m.bx(-0.6, 1.2, -1.53, 0.6, 2.4, -1.5, 'warn', DEC);
        m.sym(m => {
          m.bx(-19, 0, -19, 19, 13, -13, 'panel');                                // long khrushchyovka
          m.bx(-19, 0, -13, 19, 0.7, -12.93, 'concrete', NC);                     // plinth
          for (let k = -6; k < 6; k++) for (let f = 1; f < 4; f++) {              // balconies under some windows
            if (((k * 7 + f * 13 + 60) % 4) !== 0) continue;
            const x0 = 3 * k + 0.4, x1 = 3 * k + 2.6, y = 3 * f + 0.5;
            m.bx(x0, y, -13, x1, y + 0.12, -12.05, 'concrete', NC); m.bx(x0, y + 0.12, -12.1, x1, y + 1.0, -12.05, (k + f) % 2 ? 'metal_g' : 'metal_r', NC);
            m.bx(x0, y + 0.12, -13, x0 + 0.05, y + 1.0, -12.1, 'concrete', NC); m.bx(x1 - 0.05, y + 0.12, -13, x1, y + 1.0, -12.1, 'concrete', NC);
          }
          for (const px of [-15.1, -3.1, 8.9]) m.bx(px - 0.07, 0, -13.0, px + 0.07, 13, -12.86, 'metal_dark', { nc: 1, cyl: 'y' });  // drainpipes
          m.bx(-19.4, 0, -13, -19, 2.6, 13, 'concrete');                          // end fence
          m.bx(-28, 0, -13, -25, 15, 13, 'panel', NC);                            // far block behind the fence
          m.bx(-10.6, 2.4, -13, -7.4, 2.6, -11.2, 'concrete'); m.bx(-10.6, 0, -13, -10.4, 2.4, -11.2, 'concrete'); m.bx(-7.6, 0, -13, -7.4, 2.4, -11.2, 'concrete');
          m.bx(-9.6, 0, -13.0, -8.4, 2.1, -12.96, 'door', DEC);
          m.bx(-5.5, 0.9, -13.0, -2.5, 2.0, -12.96, 'graf2', DEC);
          m.light(-9, 2.25, -11.9, COOL, 0.75, 7, 'bulb');
          m.bx(-11, 0, 3, -7, 2.5, 9, 'metal_g', { top: 'metal_dark' });          // shell garages
          m.prism('z', 2.9, 9.1, [[-11.12, 2.5], [-6.85, 2.5], [-6.85, 2.6], [-11.12, 2.94]], 'metal_dark');
          m.barrel(-11.6, 2.35, 'metal_r'); m.bx(-11.9, 0, 9.3, -11.3, 0.62, 9.9, 'metal_dark', ROUND);
          m.bx(-13, 0, -1.5, -3.5, 0.014, 1.5, 'ice', DEC); m.bx(-18, 0, 4.5, -12.5, 0.014, 9.5, 'ice', DEC); m.bx(-6, 0, -10, -1, 0.014, -7.6, 'ice', DEC);      // frozen puddles
          m.bx(-19, 0, 1.6, 19, 0.09, 1.76, 'concrete', NC); m.bx(0.9, 0, 1.76, 1.06, 0.09, 13, 'concrete', NC);                                   // kerbs
          m.bx(-13.6, 3.3, -13.0, -12.7, 3.85, -12.62, 'metal_dark', NC); m.bx(4.3, 6.3, -13.0, 5.2, 6.85, -12.62, 'metal_dark', NC);              // window units
          m.bx(-9.9, 0, -11.2, -8.1, 0.13, -10.8, 'concrete', NC);                                                                                 // door step
          m.bx(-7.0, 0, 3.4, -6.96, 2.2, 5.8, 'gdoor', DEC); m.bx(-7.0, 0, 6.2, -6.96, 2.2, 8.6, 'gdoor', DEC);
          m.light(-6.6, 2.7, 6, WARM, 0.7, 8, 'bulb');
          m.bx(-6.4, 0.22, 6.3, -2.4, 0.8, 7.9, 'car', INV); m.bx(-6.2, 0, 6.5, -2.6, 0.22, 7.7, 'metal_dark'); m.bx(-5.6, 0.8, 6.35, -3.5, 1.32, 7.85, 'car', INV); // the Zhiguli
          m.prism('z', 6.3, 7.9, [[-6.4, 0.22], [-2.4, 0.22], [-2.4, 0.66], [-2.62, 0.8], [-3.45, 0.84], [-3.86, 1.3], [-5.2, 1.32], [-5.66, 0.86], [-6.3, 0.8], [-6.4, 0.7]], 'car');
          m.bx(-5.12, 0.9, 6.285, -3.98, 1.25, 6.3, 'glass', DEC); m.bx(-5.12, 0.9, 7.9, -3.98, 1.25, 7.915, 'glass', DEC);
          m.bx(-2.4, 0.48, 6.42, -2.37, 0.62, 6.72, 'white', { nc: 1, glow: [0.42, 0.38, 0.26] }); m.bx(-2.4, 0.48, 7.48, -2.37, 0.62, 7.78, 'white', { nc: 1, glow: [0.42, 0.38, 0.26] });
          m.bx(-6.48, 0.3, 6.32, -6.4, 0.4, 7.88, 'metal_dark', NC); m.bx(-2.4, 0.3, 6.32, -2.32, 0.4, 7.88, 'metal_dark', NC);                 // bumpers
          for (const wx of [-5.7, -3.2]) m.bx(wx - 0.3, 0, 6.22, wx + 0.3, 0.6, 7.98, 'metal_dark', { nc: 1, cyl: 'z' });
          m.bx(-6.46, 0.42, 6.5, -6.4, 0.56, 6.8, 'white', { nc: 1, glow: [0.5, 0.06, 0.04] }); m.bx(-6.46, 0.42, 7.4, -6.4, 0.56, 7.7, 'white', { nc: 1, glow: [0.5, 0.06, 0.04] });
          m.bx(-12.75, 0, -7, -12.5, 2.4, -2, 'concrete'); m.bx(-12.5, 0.6, -6, -12.46, 1.6, -3, 'graf3', DEC);
          m.bx(-6, 0, -7.25, -1.5, 2.4, -7, 'concrete');
          m.bx(-16.6, 0, 10.4, -15, 1.25, 11.5, 'metal_r'); m.bx(-14.8, 0, 10.4, -13.2, 1.25, 11.5, 'metal_g');
          m.prism('x', -16.66, -14.94, [[10.36, 1.25], [11.54, 1.25], [11.54, 1.52], [10.36, 1.31]], 'metal_dark'); m.prism('x', -14.86, -13.14, [[10.36, 1.25], [11.54, 1.25], [11.54, 1.52], [10.36, 1.31]], 'metal_dark');
          m.bx(-4, 0.38, -10.6, -2, 0.5, -10.1, 'wood'); m.bx(-4, 0.5, -10.64, -2, 0.98, -10.57, 'wood', NC);                                      // bench with a back
          for (const bx of [-3.8, -2.2]) { m.bx(bx - 0.05, 0, -10.56, bx + 0.05, 0.38, -10.14, 'metal_dark'); m.bx(bx - 0.04, 0.38, -10.66, bx + 0.04, 0.98, -10.6, 'metal_dark', NC); }
          m.bx(-6.2, 0, -3.8, -3.8, 0.35, -1.9, 'wood');                           // sandbox
          m.jersey(-9, -3.6, -7.4, -2.5);
          m.bx(-15, 0, 3, -14, 1.0, 4.4, 'crate');
          m.light(-9.5, 5.6, -0.2, SOD, 1.0, 16, 'pole');
          m.light(-15, 5.6, 8, SOD, 0.8, 13, 'pole');
          m.light(0.2, 3.5, 1.9, WARM, 0.6, 8, 'bulb');
          m.spawn(-17.3, 0, E); m.spawn(-17, -10, E); m.spawn(-17.3, 7.5, E);
        });
      }
    },
    {
      name: 'ГАРАЖИ', en: 'GARAZHI', sub: 'Garage co-op lanes', half: [18, 12], snow: true,
      sky: [[0.03, 0.035, 0.06], [0.13, 0.1, 0.1]], fog: [[0.065, 0.065, 0.08], 9, 62], amb: [0.08, 0.09, 0.12], sun: [-0.5, 0.66, 0.36],
      build(m) {
        m.bx(-19, -1, -13, 19, 0, 13, 'asphalt');
        m.bx(-1.25, 0.55, -3, 1.25, 3.05, 3, 'container');                         // container up on blocks
        m.sym(m => {
          m.bx(-18, 0, -13, 18, 4, -12, 'brick'); m.bx(-19, 0, -12, -18, 4, 12, 'brick');
          m.bx(-18, 0, -24, 18, 15, -20, 'panel', NC);
          m.bx(-1.1, 0, -2.8, -0.5, 0.55, -2.2, 'concrete'); m.bx(0.5, 0, -2.8, 1.1, 0.55, -2.2, 'concrete');
          m.bx(-12, 0, -8, -3, 2.8, -3, 'metal_r', { top: 'metal_dark' });          // garage row
          m.prism('x', -12.12, -2.88, [[-8.1, 2.8], [-2.82, 2.8], [-2.82, 2.9], [-8.1, 3.22]], 'metal_dark');
          m.prism('x', -12.12, -6.88, [[2.82, 2.8], [7.6, 2.8], [7.6, 3.22], [2.82, 2.9]], 'metal_dark');
          m.bx(-12, 0, -2.6, -2.5, 0.014, 2.6, 'ice', DEC); m.bx(-18, 0, -11, -13, 0.014, -5, 'ice', DEC);
          m.bx(-18, 3.3, -12.0, 18, 3.36, -11.94, 'metal_dark', { nc: 1, cyl: 'x' }); m.bx(-18, 3.5, -12.0, 18, 3.54, -11.96, 'metal_dark', { nc: 1, cyl: 'x' });   // cables on the wall
          m.bx(-0.62, 0.62, -3.06, -0.56, 3.0, -3.0, 'metal_dark', { nc: 1, cyl: 'y' }); m.bx(0.56, 0.62, -3.06, 0.62, 3.0, -3.0, 'metal_dark', { nc: 1, cyl: 'y' }); // container lock rods
          m.bx(-0.3, 1.5, -3.08, 0.3, 1.58, -3.0, 'metal_dark', NC);
          for (let i = 0; i < 3; i++) m.bx(-11.7 + i * 3, 0, -3.0, -9.3 + i * 3, 2.3, -2.96, 'gdoor', DEC);
          m.light(-7.5, 3.0, -2.6, WARM, 0.8, 9, 'bulb');
          m.bx(-12, 0, 3, -7, 2.8, 7.5, 'metal_g', { top: 'metal_dark' });
          m.bx(-11.6, 0, 2.96, -9.6, 2.3, 3.0, 'gdoor', DEC); m.bx(-9.2, 0, 2.96, -7.2, 2.3, 3.0, 'gdoor', DEC);
          m.light(-9.5, 3.0, 2.6, WARM, 0.6, 8, 'bulb');
          m.bx(-4.5, 0, 5, -4.3, 2.6, 10, 'metal_r'); m.bx(-0.7, 0, 5, -0.5, 2.6, 10, 'metal_r');   // open garage you can enter
          m.bx(-4.5, 0, 9.8, -0.5, 2.6, 10, 'metal_r'); m.bx(-4.7, 2.6, 4.8, -0.3, 2.8, 10.2, 'metal_dark');
          m.light(-2.5, 2.35, 8, WARM, 0.75, 7, 'bulb');
          m.bx(-3.6, 0, 8.6, -2.6, 1.0, 9.6, 'crate');
          m.bx(-6.4, 0, 0.6, -5.4, 0.9, 1.6, 'metal_dark', { cyl: 'y' });                        // tyre stack
          m.bx(-14.4, 0, -1.6, -13.7, 1.05, -0.9, 'metal_r', { cyl: 'y' }); m.bx(-14.4, 0, -0.7, -13.7, 1.05, 0.0, 'pipe_y', { cyl: 'y' });
          for (const bz of [-1.25, -0.35]) for (const by of [0.02, 0.36, 0.7, 1.0]) m.bx(-14.42, by, bz - 0.37, -13.68, by + 0.035, bz + 0.37, 'metal_dark', { nc: 1, cyl: 'y' });
          m.bx(-6.44, 0.28, 0.56, -5.36, 0.33, 1.64, 'metal_dark', NC); m.bx(-6.44, 0.58, 0.56, -5.36, 0.63, 1.64, 'metal_dark', NC);
          for (const px of [-10.5, -4.5]) m.bx(px - 0.06, 0, -3.0, px + 0.06, 2.8, -2.88, 'metal_dark', { nc: 1, cyl: 'y' });
          m.bx(-15.5, 0, -9, -14.5, 1.0, -8, 'crate'); m.bx(-15.5, 0, 9.5, -13.5, 1.0, 10.5, 'crate');
          m.bx(-17.96, 1.0, -6, -17.92, 2.2, -2.5, 'graf1', DEC);
          m.light(-15, 6, -10.5, COOL, 1.0, 16, 'pole');
          m.light(-17.8, 3.4, 5, SOD, 0.7, 11, 'bulb');
          m.light(-1.4, 2.8, 0, SOD, 0.5, 8, 'bulb');
          m.spawn(-16.3, 0.5, E); m.spawn(-16.3, -10.3, E); m.spawn(-16.3, 8.8, E);
        });
      }
    },
    {
      name: 'ПЕРЕХОД', en: 'PEREKHOD', sub: 'Pedestrian underpass', half: [21, 9], indoor: true,
      sky: [[0.02, 0.02, 0.02], [0.02, 0.02, 0.02]], fog: [[0.03, 0.036, 0.032], 8, 46], amb: [0.062, 0.072, 0.066],
      build(m) {
        m.bx(-22, -1, -9, 22, 0, 9, 'floor_tile');
        m.bx(-15, 3.2, -5, 15, 4.2, 5, 'ceiling');
        m.light(0, 3.0, 0, TUBE, 0.0, 9, 'tube', { flicker: 0.85 });
        m.sym(m => {
          m.bx(-21, 0, -9, 21, 5.4, -5, 'tile');                                   // long wall
          m.bx(-15, 2.86, -4.92, 15, 3.0, -4.78, 'pipe_y', { nc: 1, cyl: 'x' }); m.bx(-15, 2.62, -4.9, 15, 2.72, -4.8, 'metal_dark', { nc: 1, cyl: 'x' });   // ceiling pipes
          m.bx(-15, 0, -5.0, 15, 0.14, -4.96, 'metal_dark', NC);
          m.bx(-18.2, 2.3, -5.0, -15.4, 2.38, -4.9, 'metal_dark', { nc: 1, cyl: 'x' });
          m.bx(-21, 0, -1, -15, 5.4, 5, 'tile');                                   // end block beside the stairwell
          m.bx(-22, 0, -5, -21, 5.4, -1, 'tile');
          m.bx(-21, 4.7, -5, -15, 5.4, -1, 'ceiling');
          m.bx(-15, 3.2, -5, -14.7, 4.7, -1, 'tile');
          m.stairsX(-15.45, -18.15, -5, -1, 1.5, 6, 'concrete');
          m.bx(-21, 0, -5, -18.15, 1.5, -1, 'concrete');
          m.bx(-15.0, 2.0, 0.2, -14.96, 2.7, 3.6, 'sign_exit', DEC);
          m.light(-18, 4.4, -3, COOL, 0.8, 9, 'tube');
          for (const [cx, cz] of [[-10, 0], [-5, 0], [0, -2.6]]) {                 // round columns with a foot and a collar
            m.b(cx, cz, 0.8, 0.8, 3.2, 'tile', 0, ROUND);
            m.bx(cx - 0.5, 0, cz - 0.5, cx + 0.5, 0.16, cz + 0.5, 'concrete', { nc: 1, cyl: 'y' }); m.bx(cx - 0.47, 3.04, cz - 0.47, cx + 0.47, 3.2, cz + 0.47, 'concrete', { nc: 1, cyl: 'y' });
          }
          m.bx(-12, 0, -5, -8.5, 2.5, -3.3, 'metal_g', { top: 'metal_dark' });      // open kiosk
          m.bx(-11.9, 0.3, -3.3, -8.6, 2.4, -3.26, 'kiosk', DEC);
          m.prism('x', -12.1, -8.4, [[-3.3, 2.5], [-3.3, 2.4], [-2.62, 2.16], [-2.62, 2.23]], 'metal_r');                                         // awning
          m.prism('x', -7.1, -3.5, [[-3.5, 2.5], [-3.5, 2.4], [-2.95, 2.2], [-2.95, 2.27]], 'metal_g');
          m.bx(-13.95, 0, -4.92, -13.45, 0.82, -4.42, 'metal_dark', ROUND);
          m.bx(-13, 0, -2.6, -6.5, 0.012, 1.4, 'puddle', DEC); m.bx(-4.5, 0, 0.6, -0.5, 0.012, 4.2, 'puddle', DEC);                               // leaks from the ceiling                                                                        // bin
          m.light(-10.2, 1.6, -2.5, WARM, 0.55, 6);
          m.bx(-7, 0, -5, -3.6, 2.5, -3.5, 'metal_r', { top: 'metal_dark' });       // shuttered kiosk
          m.bx(-6.8, 0.2, -3.5, -3.8, 2.3, -3.46, 'shutter', DEC);
          m.bx(-1.6, 1.5, -5.0, -0.2, 2.9, -4.96, 'sign_apt', DEC);
          m.jersey(-7.6, 2.0, -6.0, 2.8);
          m.bx(-13.2, 0, 3.6, -12.2, 1.0, 4.6, 'crate'); m.bx(-12.1, 0, 3.9, -11.1, 1.0, 4.9, 'crate');
          m.bx(-3, 0, 3.9, -1.4, 0.5, 4.5, 'wood');
          m.bx(-12, 1.0, 4.96, -8.5, 2.1, 5.0, 'graf1', DEC);
          m.light(-12, 3.0, -1.6, TUBE, 0.9, 10, 'tube');
          m.light(-3.2, 3.0, 2.2, TUBE, 0.6, 8, 'tube');
          m.spawn(-19.6, -3, E, 1.5); m.spawn(-14, 4.2, E); m.spawn(-14.2, -0.2, E);
        });
      }
    },
    {
      name: 'ЗАВОД', en: 'ZAVOD', sub: 'Factory yard and catwalk', half: [19, 13], snow: true,
      sky: [[0.03, 0.04, 0.06], [0.12, 0.1, 0.11]], fog: [[0.06, 0.065, 0.08], 10, 68], amb: [0.08, 0.09, 0.115], sun: [0.55, 0.6, -0.4],
      build(m) {
        m.bx(-25, -1, -13, 25, 0, 13, 'slab');
        m.bx(-6, 2.5, -1.2, 6, 2.7, 1.2, 'metal_dark');        // catwalk deck
        m.bx(-6, 2.7, -1.2, 6, 3.6, -1.1, 'metal_dark'); m.bx(-6, 2.7, 1.1, 6, 3.6, 1.2, 'metal_dark');
        m.light(0, 2.3, 0, RED, 0.8, 7, 'bulb');
        m.sym(m => {
          m.bx(-19, 0, -18, 19, 9, -13, 'fbrick'); m.bx(-19.5, 0, -13, -19, 3, 13, 'concrete');
          m.bx(-30, 0, -13, -25, 12, 13, 'fbrick', NC);
          m.b(-5.8, -1.0, 0.3, 0.3, 2.5, 'metal_dark', 0, ROUND); m.b(-5.8, 1.0, 0.3, 0.3, 2.5, 'metal_dark', 0, ROUND);
          m.b(-2, -1.0, 0.3, 0.3, 2.5, 'metal_dark', 0, ROUND);
          for (const px of [-15, -9, -3, 3, 9, 15]) m.bx(px - 0.28, 0, -13.0, px + 0.28, 9, -12.78, 'fbrick', NC);                                 // pilasters
          m.bx(-6, 3.56, -1.24, 6, 3.64, -1.06, 'pipe_y', { nc: 1, cyl: 'x' });                                                                    // handrail
          for (const ry of [0.5, 1.5, 2.5]) m.bx(-9.56, ry, 8.44, -7.44, ry + 0.06, 10.56, 'metal_dark', { nc: 1, cyl: 'y' });                     // tank bands
          m.barrel(-12.3, 9.6, 'pipe_y'); m.barrel(-12.9, 10.3, 'metal_r');
          m.bx(-13.5, 0, 2.5, -7, 0.014, 7.5, 'ice', DEC); m.bx(-5, 0, -10.5, 0.5, 0.014, -5.5, 'ice', DEC);
          m.stairsX(-10.5, -6, -1.2, 1.2, 2.7, 10, 'metal_dark');
          m.bx(-13, 0, -9.2, -7, 2.6, -6.7, 'container');
          m.bx(-4, 0, 5, -1.5, 2.6, 11, 'container');
          m.bx(-11.5, 0, 3.5, -10.5, 1.0, 4.5, 'crate'); m.bx(-10.4, 0, 3.8, -9.4, 1.0, 4.8, 'crate'); m.bx(-11, 1.0, 3.7, -10, 2.0, 4.7, 'crate');
          m.bx(-3.2, 0, -4.8, -2.2, 1.0, -3.8, 'crate'); m.bx(-2.1, 0, -4.6, -1.1, 1.0, -3.6, 'crate');
          m.bx(-15.2, 0, -6, -14.4, 0.85, 6, 'pipe_y', { cyl: 'z' });                            // gas main, low cover
          for (const pz of [-5.5, -2, 2, 5.5]) m.bx(-15.25, 0, pz - 0.1, -14.35, 0.5, pz + 0.1, 'concrete', NC);
          m.bx(-19, 3.6, -13.0, 19, 3.9, -12.7, 'pipe_y', { nc: 1, cyl: 'x' }); m.bx(-19, 4.1, -12.95, 19, 4.3, -12.75, 'metal_dark', { nc: 1, cyl: 'x' });
          m.bx(-27, 0, -30, -23, 26, -26, 'brick', { nc: 1, cyl: 'y' });               // chimney stack
          m.bx(-9.5, 0, 8.5, -7.5, 3.0, 10.5, 'metal_r', { cyl: 'y' });
          m.bx(-18.96, 1.0, -4, -18.92, 2.1, -0.5, 'graf3', DEC);
          m.bx(-6.5, 0.4, -13.0, -5.3, 1.6, -12.96, 'warn', DEC);
          m.light(-11, 6.2, 1.8, COOL, 1.0, 17, 'pole');
          m.light(-6, 4.2, -12.85, WARM, 0.8, 11, 'bulb');
          m.light(-16, 4.5, 9.5, COOL, 0.7, 12, 'pole');
          m.spawn(-17.3, 0, E); m.spawn(-17.3, -10.5, E); m.spawn(-17, 10.5, E);
        });
      }
    }
  ];

  const CELL = 0.5;

  class World {
    constructor(def) {
      this.def = def;
      const m = new MapB(); def.build(m);
      this.lights = m.lights; this.spawns = m.spawns; this.amb = def.amb;
      // the eight strongest lamps are lit per pixel with their own shadow maps; the rest stay in the vertex bake
      this.lamps = this.lights.filter(L => L.i > 0).sort((a, b) => b.i * b.r - a.i * a.r).slice(0, 8); for (const L of this.lamps) L.pp = 1;
      // light fixtures
      for (const L of m.lights) {
        const [x, y, z] = L.p, glow = [Math.min(1, L.c[0] * 1.3), Math.min(1, L.c[1] * 1.3), Math.min(1, L.c[2] * 1.3)];
        const dead = L.i <= 0 && !L.flicker;
        if (L.fx === 'pole') {      // the post stands to one side with the lamp head out on an arm, so the post throws a shadow instead of swallowing the light
          const sx = x > 0.5 ? -1 : 1, px = x + sx * 0.85, a0 = Math.min(px, x) - 0.05, a1 = Math.max(px, x) + 0.3 * (sx > 0 ? 0 : 0) + 0.05;
          m.bx(px - 0.07, 0, z - 0.07, px + 0.07, y + 0.42, z + 0.07, 'metal_dark', { nc: 1, cyl: 'y' }); m.bx(px - 0.13, 0, z - 0.13, px + 0.13, 0.9, z + 0.13, 'metal_dark', { nc: 1, cyl: 'y' });
          m.bx(a0, y + 0.3, z - 0.04, a1, y + 0.38, z + 0.04, 'metal_dark', { nc: 1, cyl: 'x' });
          m.bx(x - 0.3, y + 0.2, z - 0.16, x + 0.3, y + 0.3, z + 0.16, 'metal_dark', { nc: 1 }); m.bx(x - 0.26, y + 0.1, z - 0.12, x + 0.26, y + 0.2, z + 0.12, 'white', { nc: 1, glow });
        }
        else if (L.fx === 'bulb') m.bx(x - 0.1, y - 0.02, z - 0.1, x + 0.1, y + 0.14, z + 0.1, 'white', { nc: 1, glow });
        else if (L.fx === 'tube') m.bx(x - 0.65, y + 0.06, z - 0.07, x + 0.65, y + 0.16, z + 0.07, 'white', { nc: 1, glow: dead ? [0.1, 0.1, 0.1] : glow, flick: !!L.flicker });
      }
      this.boxes = m.boxes;
      this.solid = m.boxes.filter(b => !b.nc);
      this.flicker = m.lights.find(L => L.flicker) || null;
      this.buildNav();
    }

    /* ---- collision ---- */
    hit(x0, y0, z0, x1, y1, z1) {
      const S = this.solid;
      for (let i = 0; i < S.length; i++) { const a = S[i].min, b = S[i].max; if (x1 > a[0] && x0 < b[0] && y1 > a[1] && y0 < b[1] && z1 > a[2] && z0 < b[2]) return S[i]; }
      return null;
    }
    topUnder(x0, z0, x1, z1, yLo, yHi) {
      let top = -Infinity; const S = this.solid;
      for (let i = 0; i < S.length; i++) { const a = S[i].min, b = S[i].max; if (x1 > a[0] && x0 < b[0] && z1 > a[2] && z0 < b[2] && yHi > a[1] && yLo < b[1] && b[1] > top) top = b[1]; }
      return top;
    }
    // Ray against all solid boxes. Returns distance or -1; fills this.rn with the hit normal.
    ray(ox, oy, oz, dx, dy, dz, max) {
      let best = max, hitAny = false; const S = this.solid, rn = this.rn || (this.rn = [0, 0, 0]);
      const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
      for (let i = 0; i < S.length; i++) {
        const a = S[i].min, b = S[i].max;
        let t1 = (a[0] - ox) * ix, t2 = (b[0] - ox) * ix, tn = Math.min(t1, t2), tf = Math.max(t1, t2), ax = 0;
        t1 = (a[1] - oy) * iy; t2 = (b[1] - oy) * iy; let n = Math.min(t1, t2), f = Math.max(t1, t2);
        if (n > tn) { tn = n; ax = 1; } if (f < tf) tf = f;
        t1 = (a[2] - oz) * iz; t2 = (b[2] - oz) * iz; n = Math.min(t1, t2); f = Math.max(t1, t2);
        if (n > tn) { tn = n; ax = 2; } if (f < tf) tf = f;
        if (tf >= tn && tn > 0 && tn < best) { best = tn; hitAny = true; rn[0] = rn[1] = rn[2] = 0; rn[ax] = (ax === 0 ? dx : ax === 1 ? dy : dz) > 0 ? -1 : 1; }
      }
      return hitAny ? best : -1;
    }
    blocked(ax, ay, az, bx, by, bz, vis) {
      const dx = bx - ax, dy = by - ay, dz = bz - az, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz, S = this.solid;
      for (let i = 0; i < S.length; i++) {
        if (vis && S[i].inv) continue;       // light is shaped by what you can see, not by hidden colliders
        const a = S[i].min, b = S[i].max;
        let t1 = (a[0] - ax) * ix, t2 = (b[0] - ax) * ix, tn = Math.min(t1, t2), tf = Math.max(t1, t2);
        t1 = (a[1] - ay) * iy; t2 = (b[1] - ay) * iy; tn = Math.max(tn, Math.min(t1, t2)); tf = Math.min(tf, Math.max(t1, t2));
        t1 = (a[2] - az) * iz; t2 = (b[2] - az) * iz; tn = Math.max(tn, Math.min(t1, t2)); tf = Math.min(tf, Math.max(t1, t2));
        if (tf >= tn && tf > 0.0001 && tn < 0.9999) return true;
      }
      return false;
    }

    /* ---- lighting ---- */
    // returns [r, g, b, sky, ar, ag, ab, ao]: all light for the flat renderer, whether the point sees the sky, then the
    // ambient share (plus any lamp too weak to earn a shadow map) and corner occlusion for the per pixel renderer
    bake(px, py, pz, nx, ny, nz) {
      const A = this.amb, ox = px + nx * 0.06, oy = py + ny * 0.06, oz = pz + nz * 0.06;
      let tx, ty, tz; if (Math.abs(ny) < 0.9) { const q = Math.hypot(nx, nz) || 1; tx = nz / q; ty = 0; tz = -nx / q; } else { tx = 1; ty = 0; tz = 0; }
      const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx; let hit = 0;
      for (let q = 0; q < AO_N; q++) {
        const D = AO_DIRS[q], dx = nx * D[2] + tx * D[0] + bx * D[1], dy = ny * D[2] + ty * D[0] + by * D[1], dz = nz * D[2] + tz * D[0] + bz * D[1];
        if (this.blocked(ox, oy, oz, ox + dx * 1.3, oy + dy * 1.3, oz + dz * 1.3, true)) hit++;
      }
      const ao = 1 - hit / AO_N * 0.78, k = (0.8 + 0.2 * ny) * ao; let r = A[0] * k, g = A[1] * k, b = A[2] * k, ar = r, ag = g, ab = b; const sk = 0.55 + 0.45 * ao;
      const sky = ny > 0.3 && !this.blocked(ox, oy, oz, ox + 0.3, oy + 45, oz + 0.2, true) ? 1 : 0;
      for (const L of this.lights) {
        if (L.i <= 0) continue;
        const dx = L.p[0] - ox, dy = L.p[1] - oy, dz = L.p[2] - oz, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > L.r * L.r) continue;
        const d = Math.sqrt(d2), ndl = (nx * dx + ny * dy + nz * dz) / d;
        if (ndl <= 0.02 || this.blocked(ox, oy, oz, L.p[0], L.p[1], L.p[2], true)) continue;
        let att = 1 - d / L.r; att *= att; const w = L.i * att * (ndl * 0.85 + 0.15) * sk;
        r += L.c[0] * w; g += L.c[1] * w; b += L.c[2] * w;
        if (!L.pp) { ar += L.c[0] * w; ag += L.c[1] * w; ab += L.c[2] * w; }
      }
      return [r, g, b, sky, ar, ag, ab, ao];
    }
    // light arriving at a point, for guns and players
    lightAt(x, y, z, out) {
      const A = this.amb; let r = A[0] * 1.25, g = A[1] * 1.25, b = A[2] * 1.25;
      for (const L of this.lights) {
        if (L.i <= 0) continue;
        const dx = L.p[0] - x, dy = L.p[1] - y, dz = L.p[2] - z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > L.r * L.r || this.blocked(x, y, z, L.p[0], L.p[1], L.p[2])) continue;
        let att = 1 - Math.sqrt(d2) / L.r; att *= att; const w = L.i * att * 0.75;
        r += L.c[0] * w; g += L.c[1] * w; b += L.c[2] * w;
      }
      out[0] = r; out[1] = g; out[2] = b; return out;
    }

    /* ---- render mesh ---- */
    inside(x, y, z, skip) {
      const B = this.boxes;
      for (let i = 0; i < B.length; i++) { const q = B[i]; if (q === skip || q.nc || q.inv) continue; if (x > q.min[0] && x < q.max[0] && y > q.min[1] && y < q.max[1] && z > q.min[2] && z < q.max[2]) return true; }
      return false;
    }
    buildMesh(matFor) {
      const groups = {}, H = this.def.half;
      const grp = (n) => groups[n] || (groups[n] = { p: [], n: [], u: [], b: [], d: [], i: [] });
      for (const b of this.boxes) {
        const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
        if (b.inv) continue;
        if (b.prism) { this.prismMesh(b, grp); continue; }
        if (b.cyl) { this.cylinder(b, size, grp); continue; }
        for (let f = 0; f < 6; f++) {
          const a = f >> 1, s = (f & 1) ? 1 : -1, ua = a === 0 ? 2 : 0, va = a === 1 ? 2 : 1;
          if (a === 1 && s < 0 && b.min[1] < 0.3) continue;
          if (a === 1 && s > 0 && b.max[1] > 7.5) continue;
          if (b.dec && (size[ua] < 0.2 || size[va] < 0.2)) continue;
          const c = s > 0 ? b.max[a] : b.min[a];
          // drop faces buried in other boxes or facing away outside the playable area
          const pt = [0, 0, 0], e = 0.03; let hidden = !b.nc;
          if (hidden) for (const [fu, fv] of [[0.5, 0.5], [0.08, 0.08], [0.92, 0.08], [0.08, 0.92], [0.92, 0.92], [0.5, 0.1], [0.5, 0.9]]) {
            pt[a] = c + s * e; pt[ua] = b.min[ua] + size[ua] * fu; pt[va] = b.min[va] + size[va] * fv;
            if (!this.inside(pt[0], pt[1], pt[2], b)) { hidden = false; break; }
          }
          if (hidden) continue;
          if (a !== 1 && Math.abs(c) > (a === 0 ? H[0] : H[1]) + 12) continue;
          const tn = (a === 1 && b.top) ? b.top : b.tex, T = Assets.tex(tn), G = grp(tn);
          const nu = Math.max(1, Math.min(96, Math.ceil(size[ua] / CELL))), nv = Math.max(1, Math.min(96, Math.ceil(size[va] / CELL)));
          const base = G.p.length / 3, nrm = [0, 0, 0]; nrm[a] = s;
          for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
            const P = [0, 0, 0]; P[a] = c; P[ua] = b.min[ua] + size[ua] * i / nu; P[va] = b.min[va] + size[va] * j / nv;
            G.p.push(P[0], P[1], P[2]); G.n.push(nrm[0], nrm[1], nrm[2]);
            let U, V;
            if (T.fit) {
              U = i / nu; V = j / nv;
              if (a === 0 && s > 0) U = 1 - U; if (a === 2 && s < 0) U = 1 - U;
            } else if (a === 0) { U = (s > 0 ? -P[2] : P[2]) / T.tile[0]; V = P[1] / T.tile[1]; }
            else if (a === 2) { U = (s > 0 ? P[0] : -P[0]) / T.tile[0]; V = P[1] / T.tile[1]; }
            else { U = P[0] / T.tile[0]; V = P[2] / T.tile[1]; }
            G.u.push(U, V);
            const L = b.glow ? b.glow : this.bake(P[0], P[1], P[2], nrm[0], nrm[1], nrm[2]);
            G.b.push(L[0], L[1], L[2], L[3] === undefined ? 1 : L[3]); if (L.length > 4) G.d.push(L[4], L[5], L[6], L[7]); else G.d.push(L[0], L[1], L[2], 1);
          }
          const flip = a === 2 ? s < 0 : s > 0, W = nu + 1;
          for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
            const v00 = base + j * W + i, v10 = v00 + 1, v01 = v00 + W, v11 = v01 + 1;
            if (flip) G.i.push(v00, v11, v10, v00, v01, v11); else G.i.push(v00, v10, v11, v00, v11, v01);
          }
        }
      }
      const root = new THREE.Group(); let verts = 0;
      for (const n in groups) {
        const G = groups[n]; if (!G.i.length) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(G.p, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(G.n, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(G.u, 2));
        g.setAttribute('bake', new THREE.Float32BufferAttribute(G.b, 4));
        g.setAttribute('bamb', new THREE.Float32BufferAttribute(G.d, 4));
        g.setIndex(G.i); verts += G.p.length / 3;
        const mesh = new THREE.Mesh(g, matFor(n)); mesh.frustumCulled = false; mesh.userData.tex = n; root.add(mesh);
      }
      this.verts = verts;
      return root;
    }

    // an outline swept along x or z, with end caps
    prismMesh(b, grp) {
      const { axis, a0, a1, pts } = b.prism, ax = axis === 'x' ? 0 : 2, ux = ax === 0 ? 2 : 0, T = Assets.tex(b.tex), G = grp(b.tex), n = pts.length;
      let cu = 0, cy = 0; for (const q of pts) { cu += q[0] / n; cy += q[1] / n; }
      const put = (P, N, U, V) => { G.p.push(P[0], P[1], P[2]); G.n.push(N[0], N[1], N[2]); G.u.push(U, V); const L = b.glow ? b.glow : this.bake(P[0], P[1], P[2], N[0], N[1], N[2]); G.b.push(L[0], L[1], L[2], L[3] === undefined ? 1 : L[3]); if (L.length > 4) G.d.push(L[4], L[5], L[6], L[7]); else G.d.push(L[0], L[1], L[2], 1); };
      const nl = Math.max(1, Math.min(48, Math.ceil((a1 - a0) / CELL))); let per = 0;
      for (let i = 0; i < n; i++) {
        const p = pts[i], q = pts[(i + 1) % n], du = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(du, dy) || 1e-6;
        let nu = dy / len, ny = -du / len;
        if (nu * ((p[0] + q[0]) / 2 - cu) + ny * ((p[1] + q[1]) / 2 - cy) < 0) { nu = -nu; ny = -ny; }
        if (p[1] < 0.02 && q[1] < 0.02) { per += len; continue; }            // nobody sees the underside
        const N = [0, ny, 0]; N[ux] = nu; const base = G.p.length / 3, ne = Math.max(1, Math.min(12, Math.ceil(len / CELL))), W = ne + 1;
        for (let j = 0; j <= nl; j++) for (let e = 0; e <= ne; e++) {
          const P = [0, 0, 0], f = e / ne; P[ax] = a0 + (a1 - a0) * j / nl; P[ux] = p[0] + du * f; P[1] = p[1] + dy * f;
          put(P, N, P[ax] / T.tile[0], (per + len * f) / T.tile[1]);
        }
        for (let j = 0; j < nl; j++) for (let e = 0; e < ne; e++) { const v = base + j * W + e; G.i.push(v, v + 1, v + W + 1, v, v + W + 1, v + W, v, v + W + 1, v + 1, v, v + W, v + W + 1); }
        per += len;
      }
      for (const s of [-1, 1]) {
        const N = [0, 0, 0]; N[ax] = s; const c0 = G.p.length / 3, C = [0, cy, 0]; C[ax] = s < 0 ? a0 : a1; C[ux] = cu; put(C, N, cu / T.tile[0], cy / T.tile[1]);
        for (let i = 0; i <= n; i++) { const q = pts[i % n], P = [0, q[1], 0]; P[ax] = C[ax]; P[ux] = q[0]; put(P, N, q[0] / T.tile[0], q[1] / T.tile[1]); }
        for (let i = 0; i < n; i++) G.i.push(c0, c0 + 1 + i, c0 + 2 + i, c0, c0 + 2 + i, c0 + 1 + i);
      }
    }

    // a round prop drawn inside its collision box; axis is 'x', 'y' or 'z'
    cylinder(b, size, grp) {
      const a = 'xyz'.indexOf(b.cyl), p = (a + 1) % 3, q = (a + 2) % 3, n = size[p] < 0.3 ? 12 : 24;
      const cp = (b.min[p] + b.max[p]) / 2, cq = (b.min[q] + b.max[q]) / 2, rp = size[p] / 2, rq = size[q] / 2;
      const T = Assets.tex(b.tex), G = grp(b.tex), nl = Math.max(1, Math.min(48, Math.ceil(size[a] / CELL))), base = G.p.length / 3, circ = Math.PI * (rp + rq);
      const put = (P, N, U, V) => { G.p.push(P[0], P[1], P[2]); G.n.push(N[0], N[1], N[2]); G.u.push(U, V); const L = b.glow ? b.glow : this.bake(P[0], P[1], P[2], N[0], N[1], N[2]); G.b.push(L[0], L[1], L[2], L[3] === undefined ? 1 : L[3]); if (L.length > 4) G.d.push(L[4], L[5], L[6], L[7]); else G.d.push(L[0], L[1], L[2], 1); };
      for (let j = 0; j <= nl; j++) for (let i = 0; i <= n; i++) {
        const th = i / n * Math.PI * 2, P = [0, 0, 0], N = [0, 0, 0];
        P[a] = b.min[a] + size[a] * j / nl; P[p] = cp + rp * Math.cos(th); P[q] = cq + rq * Math.sin(th); N[p] = Math.cos(th); N[q] = Math.sin(th);
        put(P, N, i / n * circ / T.tile[0], P[a] / T.tile[1]);
      }
      for (let j = 0; j < nl; j++) for (let i = 0; i < n; i++) { const v = base + j * (n + 1) + i; G.i.push(v, v + 1, v + n + 2, v, v + n + 2, v + n + 1); }
      for (const s of [1, -1]) {
        if (s < 0 && (a === 1 ? b.min[1] < 0.3 : false)) continue;
        const c0 = G.p.length / 3, P = [0, 0, 0], N = [0, 0, 0]; N[a] = s; P[a] = s > 0 ? b.max[a] : b.min[a]; P[p] = cp; P[q] = cq;
        const tn = (b.top && s > 0) ? b.top : b.tex, TT = Assets.tex(tn);
        if (tn !== b.tex) continue;
        put(P, N, cp / TT.tile[0], cq / TT.tile[1]);
        for (let i = 0; i <= n; i++) { const th = i / n * Math.PI * 2, Q = P.slice(); Q[p] = cp + rp * Math.cos(th); Q[q] = cq + rq * Math.sin(th); put(Q, N, Q[p] / TT.tile[0], Q[q] / TT.tile[1]); }
        for (let i = 0; i < n; i++) { if (s > 0) G.i.push(c0, c0 + 1 + i, c0 + 2 + i); else G.i.push(c0, c0 + 2 + i, c0 + 1 + i); }
      }
    }

    /* ---- navigation grid for the bot (ground level only) ---- */
    buildNav() {
      const H = this.def.half, nx = this.nx = Math.ceil(H[0] * 2), nz = this.nz = Math.ceil(H[1] * 2);
      this.nav = new Uint8Array(nx * nz);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const x = -H[0] + i + 0.5, z = -H[1] + j + 0.5;
        this.nav[j * nx + i] = this.hit(x - 0.42, 0.6, z - 0.42, x + 0.42, 1.7, z + 0.42) ? 0 : 1;
      }
    }
    cell(x, z) {
      const H = this.def.half, i = Math.max(0, Math.min(this.nx - 1, Math.floor(x + H[0]))), j = Math.max(0, Math.min(this.nz - 1, Math.floor(z + H[1])));
      return j * this.nx + i;
    }
    nearFree(c) {
      if (this.nav[c]) return c; const nx = this.nx, ci = c % nx, cj = (c / nx) | 0;
      for (let r = 1; r < 5; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= nx || j >= this.nz) continue; if (this.nav[j * nx + i]) return j * nx + i;
      }
      return c;
    }
    // breadth first path, returns world points from start to goal
    path(sx, sz, gx, gz) {
      const nx = this.nx, nz = this.nz, nav = this.nav, s = this.nearFree(this.cell(sx, sz)), g = this.nearFree(this.cell(gx, gz));
      if (s === g) return [[gx, gz]];
      const prev = new Int32Array(nx * nz).fill(-1), q = [g]; prev[g] = g;
      for (let h = 0; h < q.length; h++) {
        const c = q[h]; if (c === s) break; const ci = c % nx, cj = (c / nx) | 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue; const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
          const n = j * nx + i; if (!nav[n] || prev[n] >= 0) continue;
          if (di && dj && (!nav[cj * nx + i] || !nav[j * nx + ci])) continue;
          prev[n] = c; q.push(n);
        }
      }
      if (prev[s] < 0) return [[gx, gz]];
      const H = this.def.half, out = []; let c = s;
      for (let k = 0; k < 200 && c !== g; k++) { c = prev[c]; out.push([-H[0] + (c % nx) + 0.5, -H[1] + ((c / nx) | 0) + 0.5]); }
      return out;
    }
  }

  return { LIST, World };
})();
