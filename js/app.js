import { P, psi, Front1D, Map2D, paperBarrier } from './model.js';

const NX = 160, NY = 96, DX = 0.25;
const W = NX * DX, H = NY * DX; // map size in model units: 40 x 24
const DT2 = 0.012;

const map = new Map2D(NX, NY, DX);
const $ = id => document.getElementById(id);
const mapC = $('map'), mctx = mapC.getContext('2d');
const lineC = $('line'), lctx = lineC.getContext('2d');
const histC = $('hist'), hctx = histC.getContext('2d');
const off = document.createElement('canvas');
off.width = NX; off.height = NY;
const octx = off.getContext('2d');
const img = octx.createImageData(NX, NY);

const S = {
  tool: 'mountain',
  run2d: false,
  run1d: false,
  transect: null,  // {x0, y0, x1, y1}
  exact: null,     // analytic landscape while the paper preset is untouched
  front: null,
  frozen1d: false,
  stopped2d: '',
};

// ---------- scenarios ----------
function clearMap() {
  map.elev.fill(0);
  map.water.fill(0);
  map.rho.fill(1);
  map.clearInfection();
}

function forCells(fn) {
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) fn((i + 0.5) * DX, (j + 0.5) * DX, j * NX + i);
}

const PRESETS = {
  paper() {
    forCells((x, y, k) => { map.elev[k] = 3 * (1 + Math.tanh((x - 6) / 0.3)); });
    map.rebuild();
    map.seedStrip(2);
    S.transect = { x0: 0, y0: H / 2, x1: W, y1: H / 2 };
    S.exact = paperBarrier(6, 6, 0.3, W);
  },
  ridge() {
    forCells((x, y, k) => {
      const s = Math.min(1, Math.max(0, (Math.abs(y - 15) - 2.5) / 2.5));
      const gap = s * s * (3 - 2 * s);
      map.elev[k] = 6 * Math.exp(-((x - 17) ** 2) / 2) * gap +
                    3 * Math.exp(-((x - 30) ** 2 + (y - 6) ** 2) / 8);
    });
    map.rebuild();
    map.seed(6, 8, 4);
    S.transect = { x0: 6, y0: 8, x1: 38, y1: 8 };
  },
  river() {
    forCells((x, y, k) => {
      const cx = 20 + 3 * Math.sin(y / 3.5);
      if (Math.abs(x - cx) < 0.9) map.water[k] = 1;
      const town = (tx, ty, s) => Math.exp(-((x - tx) ** 2 + (y - ty) ** 2) / (2 * s * s));
      map.rho[k] = 0.75 + 1.2 * (town(8, 7, 3) + town(9, 18, 2.5) + town(30, 9, 3) + town(31, 19, 2.5));
    });
    map.rebuild();
    map.seed(7, 7, 4);
    S.transect = { x0: 8, y0: 7, x1: 38, y1: 7 };
  },
  blank() {
    map.rebuild();
    map.seed(W / 2, H / 2, 4);
    S.transect = { x0: W / 2, y0: H / 2, x1: W - 1, y1: H / 2 };
  },
};

function loadPreset(name) {
  S.run2d = false;
  S.exact = null;
  S.stopped2d = '';
  S.lastArea = -1;
  S.lastChange = 0;
  clearMap();
  PRESETS[name]();
  S.seedState = { inside: map.inside.slice(), I: map.I.slice() };
  reset1d();
  syncButtons();
}

// ---------- drawing ----------
function toModel(ev) {
  const r = mapC.getBoundingClientRect();
  return [(ev.clientX - r.left) / r.width * W, (ev.clientY - r.top) / r.height * H];
}

function paint(x, y) {
  const R = +$('brush').value, hgt = +$('height').value;
  const i0 = Math.max(0, Math.floor((x - 2 * R) / DX)), i1 = Math.min(NX - 1, Math.ceil((x + 2 * R) / DX));
  const j0 = Math.max(0, Math.floor((y - 2 * R) / DX)), j1 = Math.min(NY - 1, Math.ceil((y + 2 * R) / DX));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * NX + i;
      const d2 = (((i + 0.5) * DX - x) ** 2 + ((j + 0.5) * DX - y) ** 2) / (R * R);
      const g = Math.exp(-2 * d2);
      switch (S.tool) {
        case 'mountain': map.elev[k] = Math.min(12, map.elev[k] + 0.12 * hgt * g); break;
        case 'water': if (d2 < 1) map.water[k] = 1; break;
        case 'popUp': map.rho[k] = Math.min(2.5, map.rho[k] + 0.15 * g); break;
        case 'popDown': map.rho[k] = Math.max(0, map.rho[k] - 0.15 * g); break;
        case 'erase':
          map.elev[k] *= 1 - 0.5 * g;
          if (d2 < 1) map.water[k] = 0;
          map.rho[k] += (1 - map.rho[k]) * 0.5 * g;
          break;
      }
    }
  }
  map.rebuild();
  S.exact = null;
}

let drag = null;
mapC.addEventListener('pointerdown', ev => {
  mapC.setPointerCapture(ev.pointerId);
  const [x, y] = toModel(ev);
  if (S.tool === 'seed') {
    map.seed(x, y, 3.5);
    S.stopped2d = '';
    S.seedState = { inside: map.inside.slice(), I: map.I.slice() };
    return;
  }
  if (S.tool === 'transect') {
    drag = { x0: x, y0: y };
    S.transect = { x0: x, y0: y, x1: x, y1: y };
    S.exact = null;
    return;
  }
  drag = {};
  paint(x, y);
  reset1d();
});
mapC.addEventListener('pointermove', ev => {
  if (!drag) return;
  const [x, y] = toModel(ev);
  if (S.tool === 'transect') {
    S.transect.x1 = Math.min(Math.max(x, 0.01), W - 0.01);
    S.transect.y1 = Math.min(Math.max(y, 0.01), H - 0.01);
  } else {
    paint(x, y);
  }
});
mapC.addEventListener('pointerup', () => {
  if (drag && S.tool === 'transect') {
    const t = S.transect;
    if (Math.hypot(t.x1 - t.x0, t.y1 - t.y0) < 4) t.x1 = Math.min(W - 0.01, t.x0 + 12);
  }
  if (drag) reset1d();
  drag = null;
  S.stopped2d = '';
});

// ---------- controls ----------
for (const b of document.querySelectorAll('#tools button')) {
  b.addEventListener('click', () => {
    S.tool = b.dataset.tool;
    for (const o of document.querySelectorAll('#tools button')) o.classList.toggle('on', o === b);
  });
}
$('preset').addEventListener('change', e => loadPreset(e.target.value));
$('chi').addEventListener('input', e => {
  map.p.chi = +e.target.value;
  $('chiOut').textContent = (+e.target.value).toFixed(2);
  S.stopped2d = '';
  reset1d();
});
$('aa').addEventListener('input', e => {
  map.p.a = +e.target.value;
  $('aOut').textContent = e.target.value;
  map.rebuild();
  S.stopped2d = '';
  reset1d();
});
$('law').addEventListener('change', e => { map.law = e.target.value; S.stopped2d = ''; });
$('run2d').addEventListener('click', () => {
  if (S.stopped2d) resetInfection();
  S.run2d = !S.run2d;
  syncButtons();
});
$('reset2d').addEventListener('click', () => { resetInfection(); syncButtons(); });
$('run1d').addEventListener('click', () => {
  if (S.frozen1d || !S.front) reset1d();
  S.run1d = !S.run1d;
  syncButtons();
});

function resetInfection() {
  map.clearInfection();
  S.lastArea = -1;
  S.lastChange = 0;
  if (S.seedState) { map.inside.set(S.seedState.inside); map.I.set(S.seedState.I); }
  S.stopped2d = '';
  S.run2d = false;
}

function syncButtons() {
  $('run2d').textContent = S.run2d ? '❚❚ Pause map' : '▶ Run map';
  $('run1d').textContent = S.run1d ? '❚❚ Pause transect' : '▶ Run transect';
}

// ---------- 1D ----------
function reset1d() {
  S.run1d = false;
  S.frozen1d = false;
  const t = S.transect;
  if (!t) { S.front = null; syncButtons(); return; }
  const line = S.exact || map.transect(t.x0, t.y0, t.x1, t.y1);
  const p = { ...P, chi: map.p.chi, a: map.p.a };
  S.line = line;
  S.front = new Front1D(line, p, 160);
  setChip('status1d', '', 'ready: press run');
  syncButtons();
}

function setChip(id, cls, text) {
  const c = $(id);
  c.className = 'chip' + (cls ? ' ' + cls : '');
  c.textContent = text;
}

function tick1d() {
  const f = S.front;
  if (!f || !S.run1d) return;
  const budget = 0.6 * +$('speed').value; // model time per frame
  const t0 = f.t;
  while (f.t - t0 < budget) {
    f.step(0.02);
    if (f.mass() < 1e-7) { finish1d('dead', 'infection died out'); return; }
    if (f.h >= f.line.length - 0.3) { finish1d('go', `spread to the end of the transect (t = ${f.t.toFixed(0)})`); return; }
    if (f.t > 10 && Math.abs(f.hdot) < 1e-7) {
      finish1d('stop', `front arrested at h = ${f.h.toFixed(3)}, infection persists`);
      return;
    }
    if (f.t > 3000) { finish1d('', `still moving at t = 3000, h = ${f.h.toFixed(2)}`); return; }
  }
  if (Math.abs(f.hdot) < 0.02 && f.t > 5) setChip('status1d', '', `front slowing at h = ${f.h.toFixed(2)}…`);
  else setChip('status1d', 'go', `front advancing: h = ${f.h.toFixed(2)}`);
}

function finish1d(cls, text) {
  S.run1d = false;
  S.frozen1d = true;
  setChip('status1d', cls, text);
  syncButtons();
}

// ---------- 2D ----------
function tick2d() {
  if (!S.run2d) return;
  const n = 4 * +$('speed').value;
  for (let s = 0; s < n; s++) map.step(DT2, 4);
  const area = map.infectedArea();
  if (map.mass() < 1e-5) {
    S.run2d = false; S.stopped2d = 'dead';
    setChip('status2d', 'dead', 'infection died out');
    syncButtons();
    return;
  }
  let vmax = -Infinity, nfront = 0;
  for (let k = 0; k < map.V.length; k++) {
    if (!map.inside[k] && map.V[k] !== 0) { nfront++; if (map.V[k] > vmax) vmax = map.V[k]; }
  }
  // the cell-by-cell front cannot rest between cells, so its last cell may creep;
  // call it arrested once the region has not changed for 15 time units
  // lastChange: last time any part of the front moved at a real speed
  if (vmax > 0.005 || area > S.lastArea + 1) { S.lastArea = area; S.lastChange = map.t; }
  const stalled = map.t - (S.lastChange ?? 0) > 20;
  if (map.t > 8 && nfront > 0 && (vmax <= 0 || stalled) && map.law === 'paper') {
    S.run2d = false; S.stopped2d = 'stop';
    setChip('status2d', 'stop', `front arrested everywhere (t = ${map.t.toFixed(0)}, area ${area.toFixed(0)})`);
    syncButtons();
    return;
  }
  if ((nfront === 0 || area > 0.98 * W * H) && map.t > 1) {
    S.run2d = false; S.stopped2d = 'go';
    setChip('status2d', 'go', `infection fills the map (t = ${map.t.toFixed(0)})`);
    syncButtons();
    return;
  }
  setChip('status2d', 'go', `t = ${map.t.toFixed(1)}, infected area ${area.toFixed(0)} of ${(W * H).toFixed(0)}`);
}

// ---------- rendering ----------
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const SAND = [221, 211, 178], GRASS = [156, 194, 138], FOREST = [95, 154, 90];
const ROCK = [138, 115, 87], SNOW = [244, 244, 240], WATER = [74, 140, 196], DEEP = [52, 108, 168];
const RED = [215, 38, 61];

function drawMap() {
  const d = img.data;
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      const k = j * NX + i;
      let c;
      if (map.water[k]) {
        c = mix(WATER, DEEP, Math.min(1, map.elev[k] / 6));
      } else {
        const rho = map.rho[k];
        c = rho < 1 ? mix(SAND, GRASS, rho) : mix(GRASS, FOREST, Math.min(1, (rho - 1) / 1.2));
        const e = map.elev[k];
        if (e > 0.05) {
          c = mix(c, ROCK, Math.min(1, e / 3.5));
          if (e > 4.5) c = mix(c, SNOW, Math.min(1, (e - 4.5) / 3));
        }
      }
      // hillshade, light from the north-west
      const il = Math.max(0, i - 1), ir = Math.min(NX - 1, i + 1), jd = Math.max(0, j - 1), ju = Math.min(NY - 1, j + 1);
      const gx = map.r[j * NX + ir] - map.r[j * NX + il], gy = map.r[ju * NX + i] - map.r[jd * NX + i];
      const shade = Math.min(1.25, Math.max(0.6, 1 - 0.35 * (gx + gy) / (2 * DX) * 0.25));
      c = [c[0] * shade, c[1] * shade, c[2] * shade];
      if (map.inside[k]) {
        const a = Math.min(0.88, 0.18 + map.I[k] / 0.55 * 0.7);
        c = mix(c, RED, a);
      }
      const o = 4 * k;
      d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  const cw = mapC.width, ch = mapC.height;
  mctx.imageSmoothingEnabled = true;
  mctx.imageSmoothingQuality = 'high';
  mctx.drawImage(off, 0, 0, cw, ch);
  const sx = cw / W, sy = ch / H;

  const t = S.transect;
  if (t) {
    mctx.save();
    mctx.strokeStyle = '#23395d';
    mctx.lineWidth = 2.5;
    mctx.setLineDash([9, 6]);
    mctx.beginPath();
    mctx.moveTo(t.x0 * sx, t.y0 * sy);
    mctx.lineTo(t.x1 * sx, t.y1 * sy);
    mctx.stroke();
    mctx.setLineDash([]);
    mctx.fillStyle = '#23395d';
    mctx.beginPath(); mctx.arc(t.x0 * sx, t.y0 * sy, 5, 0, 2 * Math.PI); mctx.fill();
    const f = S.front;
    if (f && (S.run1d || S.frozen1d || f.t > 0)) {
      const L = Math.hypot(t.x1 - t.x0, t.y1 - t.y0) || 1;
      const hx = t.x0 + (t.x1 - t.x0) * Math.min(f.h, L) / L, hy = t.y0 + (t.y1 - t.y0) * Math.min(f.h, L) / L;
      mctx.fillStyle = '#fff';
      mctx.strokeStyle = '#c2283d';
      mctx.lineWidth = 3;
      mctx.beginPath(); mctx.arc(hx * sx, hy * sy, 7, 0, 2 * Math.PI); mctx.fill(); mctx.stroke();
    }
    mctx.restore();
  }
}

function drawLine() {
  const cw = lineC.width, ch = lineC.height;
  lctx.clearRect(0, 0, cw, ch);
  lctx.fillStyle = '#fbfaf7';
  lctx.fillRect(0, 0, cw, ch);
  const f = S.front, line = S.line;
  if (!f || !line) {
    lctx.fillStyle = '#5b6168';
    lctx.font = '15px system-ui';
    lctx.fillText('Pick the Transect tool and drag a line across the map. It starts where the infection starts.', 20, ch / 2);
    return;
  }
  const L = line.length, padL = 44, padR = 14, top = 14, base = ch - 30;
  const X = x => padL + x / L * (cw - padL - padR);
  let rmax = 1;
  for (let q = 0; q <= 400; q++) rmax = Math.max(rmax, line.r(q / 400 * L));
  const yT = r => base - r / rmax * (base - top) * 0.55;
  // terrain
  lctx.beginPath();
  lctx.moveTo(X(0), base);
  for (let q = 0; q <= 600; q++) { const x = q / 600 * L; lctx.lineTo(X(x), yT(line.r(x))); }
  lctx.lineTo(X(L), base);
  lctx.closePath();
  const g = lctx.createLinearGradient(0, top, 0, base);
  g.addColorStop(0, '#b9a689'); g.addColorStop(1, '#e8e0cf');
  lctx.fillStyle = g;
  lctx.fill();
  // water
  lctx.fillStyle = 'rgba(74,140,196,0.55)';
  for (let q = 0; q < 600; q++) {
    const x = q / 600 * L;
    if (line.wet(x)) lctx.fillRect(X(x), top, X(L / 600) - X(0) + 1, base - top);
  }
  // drag felt by the front at each position
  lctx.strokeStyle = '#23395d';
  lctx.lineWidth = 1.2;
  lctx.setLineDash([4, 4]);
  lctx.beginPath();
  for (let q = 0; q <= 600; q++) {
    const x = q / 600 * L, v = f.p.chi * psi(Math.abs(line.rp(x)));
    const y = base - v / 1.2 * (base - top);
    q ? lctx.lineTo(X(x), y) : lctx.moveTo(X(x), y);
  }
  lctx.stroke();
  lctx.setLineDash([]);
  // infection
  const prof = f.profile();
  lctx.beginPath();
  lctx.moveTo(X(0), base);
  for (const [x, u] of prof) lctx.lineTo(X(Math.min(x, L)), base - u / 1.0 * (base - top) * 0.9);
  lctx.lineTo(X(Math.min(f.h, L)), base);
  lctx.closePath();
  lctx.fillStyle = 'rgba(215,38,61,0.55)';
  lctx.fill();
  lctx.strokeStyle = '#c2283d';
  lctx.lineWidth = 2;
  lctx.stroke();
  // front
  const hx = X(Math.min(f.h, L));
  lctx.strokeStyle = '#c2283d';
  lctx.lineWidth = 2;
  lctx.beginPath(); lctx.moveTo(hx, top); lctx.lineTo(hx, base); lctx.stroke();
  lctx.fillStyle = '#9b1c2e';
  lctx.font = '600 13px system-ui';
  lctx.fillText(`front h = ${f.h.toFixed(2)}`, Math.min(hx + 6, cw - 120), top + 14);
  // axis
  lctx.strokeStyle = '#999'; lctx.lineWidth = 1;
  lctx.beginPath(); lctx.moveTo(padL, base); lctx.lineTo(cw - padR, base); lctx.stroke();
  lctx.fillStyle = '#5b6168'; lctx.font = '12px system-ui';
  for (let x = 0; x <= L; x += 5) { lctx.fillText(String(x), X(x) - 4, base + 16); }
  lctx.fillText('distance along transect', cw / 2 - 60, ch - 2);
  lctx.save();
  lctx.translate(14, base); lctx.rotate(-Math.PI / 2);
  lctx.fillText('infection I', 0, 0);
  lctx.restore();
  lctx.fillStyle = '#23395d';
  lctx.fillText('- - - drag χΨ(|r′|) the front would feel here', cw - 300, top + 12);
}

function drawHist() {
  const cw = histC.width, ch = histC.height;
  hctx.clearRect(0, 0, cw, ch);
  hctx.fillStyle = '#fbfaf7';
  hctx.fillRect(0, 0, cw, ch);
  const f = S.front;
  if (!f) return;
  const hs = f.history.concat([[f.t, f.h]]);
  const tmax = Math.max(20, f.t), hmax = Math.max(8, ...hs.map(p => p[1])) * 1.05;
  const padL = 36, padB = 24, padT = 10, padR = 10;
  const X = t => padL + t / tmax * (cw - padL - padR), Y = h => ch - padB - h / hmax * (ch - padB - padT);
  hctx.strokeStyle = '#ccc';
  hctx.beginPath(); hctx.moveTo(padL, padT); hctx.lineTo(padL, ch - padB); hctx.lineTo(cw - padR, ch - padB); hctx.stroke();
  if (S.exact) {
    hctx.strokeStyle = '#1d6b34';
    hctx.setLineDash([5, 4]);
    hctx.beginPath(); hctx.moveTo(padL, Y(5.4901)); hctx.lineTo(cw - padR, Y(5.4901)); hctx.stroke();
    hctx.setLineDash([]);
    hctx.fillStyle = '#1d6b34'; hctx.font = '12px system-ui';
    hctx.fillText('paper, Table 4: 5.490', cw - 140, Y(5.4901) - 5);
  }
  hctx.strokeStyle = '#c2283d';
  hctx.lineWidth = 2;
  hctx.beginPath();
  hs.forEach(([t, h], q) => (q ? hctx.lineTo(X(t), Y(h)) : hctx.moveTo(X(t), Y(h))));
  hctx.stroke();
  hctx.fillStyle = '#5b6168'; hctx.font = '12px system-ui';
  hctx.fillText('front position h(t)', padL + 6, padT + 12);
  hctx.fillText('0', padL - 12, ch - padB + 4);
  hctx.fillText(`t = ${tmax.toFixed(0)}`, cw - padR - 48, ch - 6);
  hctx.fillText(hmax.toFixed(0), 6, padT + 10);
}

function drawReadout() {
  const f = S.front;
  if (!f) { $('readout').innerHTML = ''; return; }
  const src = S.exact ? 'exact paper barrier, r(x) = 3(1 + tanh((x − 6)/0.3))' : 'terrain sampled from the map';
  $('readout').innerHTML = `<table>
    <tr><td>time</td><td><b>${f.t.toFixed(1)}</b></td></tr>
    <tr><td>front position h</td><td><b>${f.h.toFixed(3)}</b></td></tr>
    <tr><td>push from the infection</td><td><b>${f.pushNow.toFixed(4)}</b></td></tr>
    <tr><td>terrain drag at the front</td><td><b>${f.dragNow.toFixed(4)}</b></td></tr>
    <tr><td>front speed h′ = push − drag</td><td><b>${f.hdot.toExponential(2)}</b></td></tr>
    <tr><td>infected mass</td><td><b>${f.mass().toFixed(3)}</b></td></tr>
    <tr><td>landscape</td><td>${src}</td></tr>
  </table>`;
}

function frame() {
  tick2d();
  tick1d();
  drawMap();
  drawLine();
  drawHist();
  drawReadout();
  requestAnimationFrame(frame);
}

loadPreset($('preset').value);
requestAnimationFrame(frame);
window.EPISIM = { map, S, Front1D, paperBarrier, P };
