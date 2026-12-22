'use strict';
/* Procedural textures and synthesized audio. Everything is generated at load, no external assets. */
THREE.ColorManagement.enabled = false;

const Assets = (() => {
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (r, a) => a[(r() * a.length) | 0];

  function fill(g, w, h, c) { g.fillStyle = c; g.fillRect(0, 0, w, h); }
  function speck(g, w, h, r, n, cols, a) {
    for (let i = 0; i < n; i++) {
      g.globalAlpha = a * (0.3 + 0.7 * r());
      g.fillStyle = pick(r, cols);
      g.fillRect(r() * w, r() * h, r() < 0.25 ? 1 : 0.5, 0.5);
    }
    g.globalAlpha = 1;
  }
  // per pixel grain plus soft low frequency blotches, applied after the structure is drawn
  function grain(g, W, H, r, amt) {
    const im = g.getImageData(0, 0, W, H), a = im.data, gs = 24, gw = Math.ceil(W / gs) + 2, gh = Math.ceil(H / gs) + 2, grid = new Float32Array(gw * gh);
    for (let i = 0; i < grid.length; i++) grid[i] = r();
    for (let y = 0; y < H; y++) {
      const fy = y / gs, y0 = fy | 0, ty = fy - y0;
      for (let x = 0; x < W; x++) {
        const fx = x / gs, x0 = fx | 0, tx = fx - x0;
        const b = (grid[y0 * gw + x0] * (1 - tx) + grid[y0 * gw + x0 + 1] * tx) * (1 - ty) + (grid[(y0 + 1) * gw + x0] * (1 - tx) + grid[(y0 + 1) * gw + x0 + 1] * tx) * ty;
        const n = ((r() - 0.5) * 20 + (b - 0.5) * 30) * amt, i = (y * W + x) * 4;
        a[i] += n; a[i + 1] += n; a[i + 2] += n;
      }
    }
    g.putImageData(im, 0, 0);
  }
  function stains(g, w, h, r, n, col, a) {
    for (let i = 0; i < n; i++) {
      const x = r() * w, y = r() * h * 0.7, l = 4 + r() * h * 0.5;
      const gr = g.createLinearGradient(0, y, 0, y + l);
      gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = a * (0.4 + 0.6 * r()); g.fillStyle = gr; g.fillRect(x, y, 1 + r() * 3, l);
    }
    g.globalAlpha = 1;
  }
  function cracks(g, w, h, r, n, col) {
    g.strokeStyle = col; g.lineWidth = 1; g.globalAlpha = 0.55;
    for (let i = 0; i < n; i++) {
      let x = r() * w, y = r() * h; g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 6; k++) { x += (r() - 0.5) * 12; y += (r() - 0.3) * 9; g.lineTo(x, y); }
      g.stroke();
    }
    g.globalAlpha = 1;
  }
  function text(g, s, x, y, px, col, align) {
    g.font = 'bold ' + px + 'px "Arial Narrow", Arial, "DejaVu Sans", sans-serif';
    g.textAlign = align || 'center'; g.textBaseline = 'middle'; g.fillStyle = col; g.fillText(s, x, y);
  }
  function ribs(g, w, h, r, step, base, dark, light) {
    fill(g, w, h, base);
    for (let x = 0; x < w; x += step) {
      g.fillStyle = dark; g.fillRect(x, 0, 1, h);
      g.fillStyle = light; g.fillRect(x + 1, 0, 1, h);
    }
  }
  function bricks(g, w, h, r, bw, bh, mortar, base) {
    fill(g, w, h, mortar);
    for (let y = 0, row = 0; y < h; y += bh, row++) {
      for (let x = (row & 1) ? -bw / 2 : 0; x < w; x += bw) {
        const v = (r() - 0.5) * 30;
        g.fillStyle = 'rgb(' + ((base[0] + v) | 0) + ',' + ((base[1] + v * 0.6) | 0) + ',' + ((base[2] + v * 0.5) | 0) + ')';
        g.fillRect(x, y, bw - 1, bh - 1);
      }
    }
  }

  // s: canvas size, tile: metres per repeat [u,v], emis: 0 lit, 1 bright texels glow, 2 fullbright, 3 colour from vertex
  const D = {
    white: { s: [4, 4], tile: [1, 1], emis: 3, d(g, w, h) { fill(g, w, h, '#fff'); } },
    grit: { s: [64, 64], tile: [1, 1], d(g, w, h, r) { fill(g, w, h, '#dcdcdc'); speck(g, w, h, r, 1500, ['#b4b4b4', '#f4f4f4', '#a0a0a0'], 0.5); } },
    concrete: { s: [64, 64], tile: [3, 3], d(g, w, h, r) {
      fill(g, w, h, '#62615c'); speck(g, w, h, r, 1000, ['#4b4a46', '#7a7872', '#55534e'], 0.55);
      g.globalAlpha = 0.3; g.fillStyle = '#2e2d2a'; g.fillRect(0, 21, w, 1); g.fillRect(0, 43, w, 1); g.globalAlpha = 1;
      stains(g, w, h, r, 7, '#2a2824', 0.5); cracks(g, w, h, r, 2, '#2c2b28');
    } },
    panel: { s: [256, 128], tile: [12, 6], emis: 1, d(g, w, h, r) {
      fill(g, w, h, '#69685f'); speck(g, w, h, r, 6000, ['#57564f', '#75746b', '#5f5e56'], 0.45);
      for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 4; cx++) {
        const x = cx * 64, y = cy * 64;
        g.fillStyle = '#35342f'; g.fillRect(x, y, 64, 1); g.fillRect(x, y, 1, 64);
        g.fillStyle = '#74736a'; g.fillRect(x + 1, y + 1, 63, 1);
        const wx = x + 15, wy = y + 15, ww = 34, wh = 30;
        g.fillStyle = '#72716a'; g.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        const lit = r() < 0.34;
        g.fillStyle = lit ? pick(r, ['#f2c56a', '#e9b04f', '#f7d58a', '#f0c878', '#8fb6e8']) : pick(r, ['#0c1016', '#10141b', '#0a0d12']);
        g.fillRect(wx, wy, ww, wh);
        if (lit) {
          g.globalAlpha = 0.45; g.fillStyle = '#7a4a10';
          g.fillRect(wx, wy, 5 + r() * 6, wh); g.fillRect(wx + ww - 4 - r() * 6, wy, 10, wh); g.globalAlpha = 1;
        } else { g.globalAlpha = 0.25; g.fillStyle = '#3b4656'; g.fillRect(wx + 2, wy + 2, 8, wh - 4); g.globalAlpha = 1; }
        g.fillStyle = '#55544e'; g.fillRect(wx + 20, wy, 2, wh); g.fillRect(wx, wy + 9, ww, 1);
        g.fillStyle = '#74736b'; g.fillRect(wx - 3, wy + wh + 2, ww + 6, 2);
        const gr = g.createLinearGradient(0, wy + wh + 4, 0, wy + wh + 18);
        gr.addColorStop(0, 'rgba(30,28,24,.55)'); gr.addColorStop(1, 'rgba(30,28,24,0)');
        g.fillStyle = gr; g.fillRect(wx + r() * 10, wy + wh + 4, 3 + r() * 8, 14);
      }
    } },
    brick: { s: [64, 64], tile: [2, 2], d(g, w, h, r) { bricks(g, w, h, r, 16, 8, '#3f3b36', [112, 60, 44]); speck(g, w, h, r, 500, ['#2a2622', '#1e1b18'], 0.4); stains(g, w, h, r, 4, '#1a1815', 0.45); } },
    fbrick: { s: [128, 128], tile: [8, 8], emis: 1, d(g, w, h, r) {
      bricks(g, w, h, r, 8, 4, '#38342f', [98, 54, 40]); speck(g, w, h, r, 1500, ['#231f1b', '#1b1815'], 0.4);
      g.fillStyle = '#56554f'; g.fillRect(20, 22, 88, 6); g.fillRect(20, 92, 88, 4);
      for (let y = 28; y < 92; y += 8) for (let x = 24; x < 104; x += 8) {
        const q = r();
        g.fillStyle = q < 0.1 ? '#b9d89a' : q < 0.22 ? '#4f7558' : q < 0.3 ? '#0a0d0c' : pick(r, ['#16221f', '#1a2823', '#131d1a']);
        g.fillRect(x, y, 7, 7);
      }
      g.fillStyle = '#2b2a27'; g.fillRect(63, 28, 2, 64); g.fillRect(24, 59, 80, 2);
      stains(g, w, h, r, 10, '#15130f', 0.5);
    } },
    asphalt: { s: [64, 64], tile: [4, 4], d(g, w, h, r) {
      fill(g, w, h, '#2a2a2c'); speck(g, w, h, r, 1600, ['#1d1d1f', '#3a3a3d', '#333336', '#242426'], 0.6);
      g.globalAlpha = 0.35; g.fillStyle = '#1b1b1c'; g.fillRect(8, 30, 26, 18); g.globalAlpha = 1; cracks(g, w, h, r, 4, '#121213');
    } },
    snow: { s: [64, 64], tile: [5, 5], d(g, w, h, r) {
      fill(g, w, h, '#8a94a3'); speck(g, w, h, r, 1400, ['#9ca6b5', '#768090', '#aab3c1'], 0.5);
      for (let i = 0; i < 9; i++) {
        const x = r() * w, y = r() * h, rad = 3 + r() * 8, gr = g.createRadialGradient(x, y, 0, x, y, rad);
        gr.addColorStop(0, 'rgba(70,62,50,.55)'); gr.addColorStop(1, 'rgba(70,62,50,0)'); g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
      }
      speck(g, w, h, r, 120, ['#4f4a41'], 0.6);
    } },
    slab: { s: [64, 64], tile: [3, 3], d(g, w, h, r) {
      fill(g, w, h, '#595853'); speck(g, w, h, r, 1200, ['#484743', '#6b6a64', '#504f4a'], 0.5);
      g.fillStyle = '#2b2a27'; g.fillRect(0, 0, w, 1); g.fillRect(0, 0, 1, h);
      g.fillStyle = '#6a6963'; g.fillRect(1, 1, w, 1);
      const gr = g.createRadialGradient(40, 36, 0, 40, 36, 16); gr.addColorStop(0, 'rgba(20,18,16,.6)'); gr.addColorStop(1, 'rgba(20,18,16,0)');
      g.fillStyle = gr; g.fillRect(20, 16, 40, 40); cracks(g, w, h, r, 3, '#252421');
    } },
    metal_g: { s: [64, 64], tile: [2, 2.6], d(g, w, h, r) {
      ribs(g, w, h, r, 8, '#3d5646', '#2a3d31', '#4a6855'); speck(g, w, h, r, 500, ['#5a3a22', '#2a2a22'], 0.5);
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(84,48,24,.75)'); gr.addColorStop(0.3, 'rgba(84,48,24,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#26352b'; g.fillRect(0, 31, w, 1);
    } },
    metal_r: { s: [64, 64], tile: [2, 2.6], d(g, w, h, r) {
      ribs(g, w, h, r, 8, '#5d4333', '#3f2c21', '#6f5140'); speck(g, w, h, r, 700, ['#7a4322', '#33241b', '#8a5a34'], 0.5);
      stains(g, w, h, r, 8, '#2a1c14', 0.5); g.fillStyle = '#35251c'; g.fillRect(0, 31, w, 1);
    } },
    container: { s: [64, 64], tile: [2.4, 2.6], d(g, w, h, r) {
      ribs(g, w, h, r, 6, '#2c4666', '#1e3149', '#375578'); speck(g, w, h, r, 500, ['#6b4022', '#1a2633'], 0.5);
      stains(g, w, h, r, 9, '#3a2414', 0.6); g.fillStyle = '#1c2c40'; g.fillRect(0, 0, w, 3); g.fillRect(0, h - 3, w, 3);
    } },
    gdoor: { s: [64, 64], d(g, w, h, r) {
      ribs(g, w, h, r, 4, '#4a4f3c', '#353a2b', '#575d47'); g.fillStyle = '#23261d'; g.fillRect(0, 0, w, 3); g.fillRect(0, 0, 3, h); g.fillRect(w - 3, 0, 3, h);
      g.fillRect(31, 0, 2, h); stains(g, w, h, r, 8, '#3a2414', 0.6); speck(g, w, h, r, 300, ['#6b4022'], 0.6);
      text(g, '№' + (10 + ((r() * 80) | 0)), 17, 20, 11, '#c9c7b8'); g.fillStyle = '#8a8d90'; g.fillRect(29, 34, 6, 7); g.fillStyle = '#1a1a1a'; g.fillRect(31, 37, 2, 3);
    } },
    crate: { s: [64, 64], d(g, w, h, r) {
      fill(g, w, h, '#6a5132'); for (let x = 0; x < w; x += 8) { g.fillStyle = '#4c3920'; g.fillRect(x, 0, 1, h); }
      speck(g, w, h, r, 700, ['#7b6040', '#54401f', '#5e4829'], 0.5);
      g.fillStyle = '#4a3820'; g.fillRect(0, 0, w, 6); g.fillRect(0, h - 6, w, 6); g.fillRect(0, 0, 6, h); g.fillRect(w - 6, 0, 6, h);
      g.strokeStyle = '#4a3820'; g.lineWidth = 5; g.beginPath(); g.moveTo(4, 4); g.lineTo(60, 60); g.stroke();
      g.globalAlpha = 0.7; text(g, 'ГОСТ', 40, 20, 10, '#15120c'); g.globalAlpha = 1;
    } },
    tile: { s: [64, 64], tile: [1.6, 1.6], d(g, w, h, r) {
      fill(g, w, h, '#48463e');
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const teal = y === 4, miss = r() < 0.04, v = (r() - 0.5) * 16;
        g.fillStyle = miss ? '#3a3935' : teal ? 'rgb(' + ((58 + v) | 0) + ',' + ((104 + v) | 0) + ',' + ((99 + v) | 0) + ')' : 'rgb(' + ((143 + v) | 0) + ',' + ((139 + v) | 0) + ',' + ((120 + v) | 0) + ')';
        g.fillRect(x * 8, y * 8, 7, 7);
      }
      speck(g, w, h, r, 400, ['#2e2c26'], 0.45); stains(g, w, h, r, 5, '#2a271f', 0.4);
    } },
    floor_tile: { s: [64, 64], tile: [2, 2], d(g, w, h, r) {
      for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) { const v = (r() - 0.5) * 14; g.fillStyle = 'rgb(' + ((78 + v) | 0) + ',' + ((77 + v) | 0) + ',' + ((74 + v) | 0) + ')'; g.fillRect(x * 32, y * 32, 32, 32); }
      speck(g, w, h, r, 1500, ['#3d3c3a', '#5e5d59', '#2f2e2c'], 0.5); g.fillStyle = '#262523'; g.fillRect(0, 0, w, 1); g.fillRect(0, 32, w, 1); g.fillRect(0, 0, 1, h); g.fillRect(32, 0, 1, h);
    } },
    ceiling: { s: [64, 64], tile: [2, 2], d(g, w, h, r) {
      fill(g, w, h, '#55564f'); speck(g, w, h, r, 900, ['#484942', '#5f6058'], 0.5); g.fillStyle = '#34352f'; g.fillRect(0, 0, w, 1); g.fillRect(0, 0, 1, h);
      for (let i = 0; i < 4; i++) { const x = r() * w, y = r() * h, rad = 5 + r() * 9, gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, 'rgba(48,40,24,.6)'); gr.addColorStop(1, 'rgba(48,40,24,0)'); g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
    } },
    metal_dark: { s: [32, 32], tile: [1, 1], d(g, w, h, r) {
      fill(g, w, h, '#2a2c2e'); speck(g, w, h, r, 300, ['#1c1d1f', '#3a3d40', '#5a3a22'], 0.5);
      g.fillStyle = '#3d4043'; for (let y = 2; y < h; y += 8) for (let x = (y % 16 ? 2 : 6); x < w; x += 8) { g.fillRect(x, y, 3, 1); g.fillRect(x + 1, y - 1, 1, 3); }
    } },
    pipe_y: { s: [32, 32], tile: [1.5, 1], d(g, w, h, r) {
      fill(g, w, h, '#5c5019'); speck(g, w, h, r, 300, ['#4a3416', '#6e5f20', '#3d2a14'], 0.6);
      g.fillStyle = '#4a3f14'; g.fillRect(0, 0, w, 4); g.fillStyle = '#6f6122'; g.fillRect(0, 22, w, 3); g.fillStyle = '#2a2a22'; g.fillRect(0, 0, 2, h);
    } },
    wood: { s: [32, 32], tile: [1, 1], d(g, w, h, r) { fill(g, w, h, '#5a4630'); for (let y = 0; y < h; y += 8) { g.fillStyle = '#3a2c1c'; g.fillRect(0, y, w, 1); } speck(g, w, h, r, 300, ['#6b543a', '#46351f'], 0.5); } },
    car: { s: [32, 32], tile: [1.2, 1.2], d(g, w, h, r) { fill(g, w, h, '#6a211d'); speck(g, w, h, r, 260, ['#4a1613', '#7c2a25', '#3a2a22'], 0.5); g.fillStyle = '#3d1210'; g.fillRect(0, 0, w, 2); g.fillStyle = '#8a8d90'; g.fillRect(0, 26, w, 2); } },
    glass: { s: [16, 16], tile: [1, 1], d(g, w, h, r) { fill(g, w, h, '#0d1218'); g.fillStyle = '#1b2633'; g.fillRect(2, 0, 3, h); g.fillStyle = '#05070a'; g.fillRect(0, 0, w, 1); g.fillRect(0, 0, 1, h); } },
    door: { s: [48, 96], d(g, w, h, r) {
      fill(g, w, h, '#45382d'); speck(g, w, h, r, 500, ['#33291f', '#52443a', '#5a3a22'], 0.5);
      g.strokeStyle = '#2a211a'; g.lineWidth = 1; g.strokeRect(1.5, 1.5, w - 3, h - 3); g.strokeRect(6.5, 8.5, w - 13, 34); g.strokeRect(6.5, 50.5, w - 13, 38);
      g.fillStyle = '#8a8d90'; g.fillRect(38, 46, 4, 9); g.fillStyle = '#1a1a1a'; g.fillRect(36, 36, 8, 8); g.fillStyle = '#b04a3a'; g.fillRect(38, 38, 1, 1);
      g.fillStyle = '#c9c7b8'; g.fillRect(10, 14, 12, 9); g.fillRect(24, 18, 9, 12); g.fillStyle = '#55504a'; for (let y = 16; y < 22; y += 2) g.fillRect(11, y, 10, 1);
    } },
    warn: { s: [64, 64], d(g, w, h, r) {
      fill(g, w, h, '#cbc7b5'); g.strokeStyle = '#1a1a1a'; g.lineWidth = 2; g.strokeRect(2, 2, w - 4, h - 4);
      g.fillStyle = '#b3261e'; g.beginPath(); g.moveTo(36, 6); g.lineTo(24, 26); g.lineTo(32, 26); g.lineTo(26, 42); g.lineTo(42, 20); g.lineTo(34, 20); g.closePath(); g.fill();
      text(g, 'НЕ ВЛЕЗАЙ', 32, 48, 9, '#1a1a1a'); text(g, 'УБЬЁТ', 32, 57, 9, '#b3261e'); speck(g, w, h, r, 200, ['#6b4a2a', '#8a8676'], 0.5);
    } },
    kiosk: { s: [128, 80], emis: 1, d(g, w, h, r) {
      fill(g, w, h, '#28332e'); g.fillStyle = '#6e1712'; g.fillRect(0, 0, w, 20); text(g, 'ПРОДУКТЫ  24', 64, 11, 14, '#ffe9a8');
      g.fillStyle = '#f1d79c'; g.fillRect(8, 26, 112, 44);
      for (let row = 0; row < 3; row++) {
        g.fillStyle = '#4a3a22'; g.fillRect(8, 38 + row * 14, 112, 2);
        for (let x = 11; x < 116; x += 5 + ((r() * 4) | 0)) { g.fillStyle = pick(r, ['#7a2a22', '#2a4a7a', '#3a6a3a', '#c9a23a', '#5a3a5a', '#d9d2c0']); const bh = 5 + ((r() * 5) | 0); g.fillRect(x, 38 + row * 14 - bh, 3, bh); }
      }
      g.fillStyle = '#1a211e'; g.fillRect(62, 26, 3, 44); g.fillRect(8, 70, 112, 3); speck(g, w, h, r, 300, ['#141a17'], 0.4);
    } },
    shutter: { s: [64, 64], d(g, w, h, r) {
      fill(g, w, h, '#3b3f42'); for (let y = 0; y < h; y += 4) { g.fillStyle = '#25282a'; g.fillRect(0, y, w, 1); g.fillStyle = '#4a4f53'; g.fillRect(0, y + 1, w, 1); }
      stains(g, w, h, r, 6, '#3a2414', 0.5); g.globalAlpha = 0.8; text(g, 'ЗАКРЫТО', 32, 30, 11, '#b3b0a0'); g.globalAlpha = 1;
    } },
    sign_exit: { s: [128, 32], emis: 2, d(g, w, h) { fill(g, w, h, '#1b3a86'); g.strokeStyle = '#dfe6f5'; g.lineWidth = 2; g.strokeRect(2, 2, w - 4, h - 4); text(g, 'ВЫХОД В ГОРОД  ↑', 64, 17, 14, '#eef2fb'); } },
    sign_apt: { s: [64, 64], emis: 2, d(g, w, h) { fill(g, w, h, '#06140a'); g.fillStyle = '#36e06a'; g.fillRect(24, 8, 16, 36); g.fillRect(14, 18, 36, 16); text(g, 'АПТЕКА', 32, 54, 11, '#8af7ac'); } },
    graf1: { s: [128, 48], alpha: 1, d(g, w, h) { g.clearRect(0, 0, w, h); text(g, 'МИР ТРУД МАЙ', 64, 26, 19, '#b8b4a6'); } },
    graf2: { s: [128, 48], alpha: 1, d(g, w, h) { g.clearRect(0, 0, w, h); g.save(); g.translate(64, 24); g.rotate(-0.07); text(g, 'ЗДЕСЬ БЫЛ ВАСЯ', 0, 0, 15, '#9c2a22'); g.restore(); } },
    graf3: { s: [128, 48], alpha: 1, d(g, w, h) { g.clearRect(0, 0, w, h); g.save(); g.translate(64, 24); g.rotate(0.05); text(g, 'ДВОР НАШ', 0, 0, 22, '#16161a'); g.restore(); } }
  };

  const TEX = {}, K = 4; // textures are drawn at four times their logical size
  function build() {
    let seed = 1337;
    for (const name in D) {
      const d = D[name], c = document.createElement('canvas'), k = name === 'white' ? 1 : K;
      c.width = d.s[0] * k; c.height = d.s[1] * k;
      const g = c.getContext('2d'); g.scale(k, k);
      const r = rng(seed++);
      d.d(g, d.s[0], d.s[1], r);
      if (d.alpha) { // harden antialiased edges so the alpha test is clean
        const im = g.getImageData(0, 0, c.width, c.height), a = im.data;
        for (let i = 3; i < a.length; i += 4) a[i] = a[i] > 110 ? 255 : 0;
        g.putImageData(im, 0, 0);
      } else if (d.emis !== 2 && d.emis !== 3) grain(g, c.width, c.height, r, name === 'glass' ? 0.3 : 1);
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
      t.minFilter = d.alpha ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter; t.generateMipmaps = !d.alpha;
      t.premultiplyAlpha = false;
      TEX[name] = { tex: t, tile: d.tile || [1, 1], emis: d.emis || 0, fit: !d.tile };
    }
  }

  function radial(size, stops) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const g = c.getContext('2d'), gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const s of stops) gr.addColorStop(s[0], s[1]);
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
    const t = new THREE.CanvasTexture(c); return t;
  }
  function flashTex() {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.scale(4, 4);
    g.fillStyle = '#000'; g.fillRect(0, 0, 32, 32); g.translate(16, 16);
    for (let i = 0; i < 5; i++) {
      g.rotate(Math.PI * 2 / 5 + 0.2); const gr = g.createLinearGradient(0, 0, 15, 0);
      gr.addColorStop(0, '#fff6c8'); gr.addColorStop(0.4, '#ffb23a'); gr.addColorStop(1, '#000');
      g.fillStyle = gr; g.beginPath(); g.moveTo(0, -3); g.lineTo(15, 0); g.lineTo(0, 3); g.fill();
    }
    const t = new THREE.CanvasTexture(c); return t;
  }

  /* ---------------- audio ---------------- */
  const Snd = {
    ctx: null, out: null, vol: 0.7, nbuf: null, amb: null,
    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      try {
        const c = this.ctx = new AC();
        const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6;
        this.out = c.createGain(); this.out.gain.value = this.vol; this.out.connect(comp); comp.connect(c.destination);
        const n = c.sampleRate * 2, b = this.nbuf = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        const bb = this.bbuf = c.createBuffer(1, n, c.sampleRate), e = bb.getChannelData(0); let last = 0;
        for (let i = 0; i < n; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; e[i] = last * 3.5; }
      } catch (err) { this.ctx = null; }
    },
    setVol(v) { this.vol = v; if (this.out) this.out.gain.value = v; },
    _dest(pan) {
      const c = this.ctx; if (!pan || !c.createStereoPanner) return this.out;
      const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(this.out); return p;
    },
    noise(dur, type, f0, f1, q, gain, pan, at) {
      const c = this.ctx; if (!c) return; const t = c.currentTime + (at || 0);
      const s = c.createBufferSource(); s.buffer = this.nbuf; s.loop = true;
      const f = c.createBiquadFilter(); f.type = type; f.Q.value = q || 0.7;
      f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
      const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      s.connect(f); f.connect(g); g.connect(this._dest(pan)); s.start(t, Math.random()); s.stop(t + dur + 0.02);
    },
    tone(f0, f1, dur, wave, gain, pan, at) {
      const c = this.ctx; if (!c) return; const t = c.currentTime + (at || 0);
      const o = c.createOscillator(); o.type = wave || 'sine';
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(this._dest(pan)); o.start(t); o.stop(t + dur + 0.02);
    },
    // dist in metres, pan -1..1. dist 0 is the local player.
    shot(id, dist, pan) {
      if (!this.ctx) return; const k = 1 / (1 + (dist || 0) * 0.09), far = dist > 12 ? 0.6 : 1;
      if (id === 'ak') { this.noise(0.22, 'bandpass', 1000 * far, 280, 0.7, 1.0 * k, pan); this.noise(0.05, 'highpass', 3200, 2500, 0.7, 0.5 * k * far, pan); this.tone(150, 45, 0.13, 'triangle', 0.9 * k, pan); }
      else if (id === 'uzi') { this.noise(0.11, 'bandpass', 1500 * far, 480, 0.8, 0.8 * k, pan); this.noise(0.03, 'highpass', 3800, 3000, 0.7, 0.4 * k * far, pan); this.tone(200, 70, 0.07, 'triangle', 0.6 * k, pan); }
      else if (id === 'kar') { this.noise(0.55, 'lowpass', 1300 * far, 180, 0.7, 1.3 * k, pan); this.noise(0.07, 'highpass', 2600, 2000, 0.7, 0.8 * k * far, pan); this.tone(115, 34, 0.26, 'triangle', 1.1 * k, pan); this.noise(0.9, 'lowpass', 520, 150, 0.7, 0.28 * k, pan, 0.09); }
      else if (id === 'm4') { this.noise(0.38, 'lowpass', 1600 * far, 230, 0.7, 1.3 * k, pan); this.noise(0.05, 'highpass', 3000, 2400, 0.7, 0.5 * k * far, pan); this.tone(125, 40, 0.18, 'triangle', 1.0 * k, pan); }
      else if (id === 'knife') { this.noise(0.17, 'bandpass', 2600, 700, 2, 0.35 * k, pan); }
    },
    click(f, gain, at) { this.noise(0.045, 'bandpass', f, f * 0.8, 5, gain || 0.5, 0, at); this.tone(f * 0.45, f * 0.4, 0.03, 'square', (gain || 0.5) * 0.25, 0, at); },
    step(dist, pan) { const k = 1 / (1 + (dist || 0) * 0.25); this.noise(0.07, 'lowpass', 340 + Math.random() * 160, 120, 0.7, 0.3 * k, pan); },
    land() { this.noise(0.1, 'lowpass', 260, 90, 0.7, 0.5); },
    slide() { this.noise(0.55, 'bandpass', 620, 240, 0.9, 0.32); },
    // body hit is a dull thud, a headshot is a short crunch
    hit(head) {
      if (head) {
        this.noise(0.035, 'highpass', 2600, 2000, 0.7, 0.55); this.noise(0.11, 'bandpass', 1500, 380, 1.2, 0.85);
        this.noise(0.06, 'bandpass', 900, 480, 3, 0.6, 0, 0.03); this.tone(170, 55, 0.11, 'triangle', 0.7); this.tone(2100, 900, 0.05, 'square', 0.07);
      } else { this.noise(0.07, 'lowpass', 650, 180, 0.8, 0.6); this.tone(150, 70, 0.08, 'sine', 0.75); }
    },
    streak(n) { const b = 392 + Math.min(n, 7) * 44; [1, 1.26, 1.5, 2].forEach((m, i) => this.tone(b * m, b * m, 0.13, 'square', 0.11, 0, 0.12 + i * 0.075)); },
    kill() { this.tone(660, 660, 0.09, 'square', 0.14); this.tone(990, 990, 0.16, 'square', 0.14, 0, 0.09); },
    hurt() { this.tone(95, 48, 0.16, 'sine', 0.8); this.noise(0.12, 'lowpass', 500, 150, 0.7, 0.5); },
    stab() { this.noise(0.09, 'lowpass', 900, 200, 0.7, 0.6); this.tone(140, 60, 0.08, 'sine', 0.5); },
    ui() { this.click(900, 0.25); },
    ambient(indoor) {
      const c = this.ctx; if (!c) return;
      if (this.amb) { try { this.amb.g.gain.linearRampToValueAtTime(0, c.currentTime + 0.3); const old = this.amb; setTimeout(() => old.n.forEach(x => { try { x.stop(); } catch (e) {} }), 400); } catch (e) {} this.amb = null; }
      const g = c.createGain(); g.gain.value = 0; g.gain.linearRampToValueAtTime(1, c.currentTime + 1.5); g.connect(this.out);
      const s = c.createBufferSource(); s.buffer = this.bbuf; s.loop = true;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = indoor ? 180 : 420;
      const wg = c.createGain(); wg.gain.value = indoor ? 0.1 : 0.16;
      const lfo = c.createOscillator(); lfo.frequency.value = 0.13; const lg = c.createGain(); lg.gain.value = 0.07; lfo.connect(lg); lg.connect(wg.gain);
      s.connect(f); f.connect(wg); wg.connect(g);
      const h = c.createOscillator(); h.type = 'sawtooth'; h.frequency.value = indoor ? 100 : 50;
      const hf = c.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = indoor ? 900 : 220; const hg = c.createGain(); hg.gain.value = indoor ? 0.012 : 0.01;
      h.connect(hf); hf.connect(hg); hg.connect(g);
      s.start(); lfo.start(); h.start(); this.amb = { g, n: [s, lfo, h] };
    }
  };

  return {
    rng, build, Snd,
    tex: (n) => TEX[n] || TEX.concrete,
    setAniso(n) { for (const k in TEX) { TEX[k].tex.anisotropy = n; TEX[k].tex.needsUpdate = true; } },
    halo: () => radial(64, [[0, 'rgba(255,255,255,1)'], [0.15, 'rgba(255,255,255,.5)'], [0.45, 'rgba(255,255,255,.12)'], [1, 'rgba(255,255,255,0)']]),
    hole: () => radial(16, [[0, '#0a0a0a'], [0.35, '#3a3a3a'], [0.7, '#bdbdbd'], [1, '#ffffff']]),
    flash: flashTex
  };
})();
