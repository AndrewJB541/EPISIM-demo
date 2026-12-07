import { P, psi, Front1D, Map2D, paperBarrier } from './model.js';

const NX = 160, NY = 96, DX = 0.25;
const W = NX * DX, H = NY * DX; // map size in model units: 40 x 24
const DT2 = 0.012;
const KM = 0.5;        // km per model unit, so the map is 20 km x 12 km
const V0 = 0.2197;     // flat-ground front speed at baseline density, model units per unit time

// land classes; how many hosts each holds depends on the disease
const SPARSE = 0, RURAL = 1, TOWN = 2, URBAN = 3;
const DISEASES = {
  rabies: {
    // Childs et al. 2000 (PNAS): fronts advanced 30-47 km/yr in the mid-Atlantic states
    speed: 40,
    host: [0.7, 1.0, 2.0, 1.5],
    note: 'Raccoon rabies. Raccoons are commonest in suburbs and towns, so built-up land carries the infection well. ' +
      'Time is scaled so that the front crosses flat farmland at 40 km a year, the middle of the 30–47 km a year ' +
      'reported for the eastern United States (for example, Childs et al., 2000). Wisconsin does not have raccoon rabies, so this is a ' +
      'what-if.',
  },
  cwd: {
    // Jennelle et al. 2009, cited by the National Academies (2025): about 1.1 km/yr in southern Wisconsin
    speed: 1.1,
    host: [1.5, 1.0, 0.5, 0.15],
    note: 'Chronic wasting disease of deer, found in Wisconsin in 2002 near Mount Horeb, 30 km west of Madison. ' +
      'Deer favour woods and farmland and are scarce in cities. Time is scaled to the roughly 1.1 km a year at which the ' +
      'disease has spread in southern Wisconsin (Jennelle et al., 2009, near the western edge of the affected area). Rivers matter here too: deer on the far side ' +
      'of the Wisconsin River had lower infection rates (Blanchong et al., 2008).',
  },
};

const map = new Map2D(NX, NY, DX);
const land = new Uint8Array(NX * NY).fill(RURAL);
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
  disease: 'rabies',
  run2d: false,
  run1d: false,
  transect: null,  // {x0, y0, x1, y1}
  exact: null,     // analytic landscape while the paper preset is untouched
  front: null,
  frozen1d: false,
  stopped2d: '',
  labels: [],
  attribution: false,
};

// ---------- units ----------
const yearsPerUnit = () => V0 * KM / DISEASES[S.disease].speed;
function fmtTime(t) {
  const y = t * yearsPerUnit();
  if (y < 1 / 6) return `${Math.round(y * 365)} days`;
  if (y < 2) return `${(y * 12).toFixed(1)} months`;
  return `${y.toFixed(1)} years`;
}
const km = u => `${(u * KM).toFixed(1)} km`;

// host density from land class, smoothed over 3 x 3 cells
function updateHosts() {
  const host = DISEASES[S.disease].host;
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      let s = 0, n = 0;
      for (let jj = Math.max(0, j - 1); jj <= Math.min(NY - 1, j + 1); jj++) {
        for (let ii = Math.max(0, i - 1); ii <= Math.min(NX - 1, i + 1); ii++) { s += host[land[jj * NX + ii]]; n++; }
      }
      map.rho[j * NX + i] = s / n;
    }
  }
  // land colours, averaged the same way so the land-use map reads as areas, not speckle
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let jj = Math.max(0, j - 1); jj <= Math.min(NY - 1, j + 1); jj++) {
        for (let ii = Math.max(0, i - 1); ii <= Math.min(NX - 1, i + 1); ii++) {
          const c = LAND_RGB[land[jj * NX + ii]];
          r += c[0]; g += c[1]; b += c[2]; n++;
        }
      }
      const o = 3 * (j * NX + i);
      landCol[o] = r / n; landCol[o + 1] = g / n; landCol[o + 2] = b / n;
    }
  }
}
const landCol = new Float32Array(NX * NY * 3);

// ---------- scenarios ----------
function clearMap() {
  map.elev.fill(0);
  map.water.fill(0);
  land.fill(RURAL);
  map.clearInfection();
  S.labels = [];
  S.attribution = false;
}

function forCells(fn) {
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) fn((i + 0.5) * DX, (j + 0.5) * DX, j * NX + i);
}

// city data: OpenStreetMap water and land use rasterised onto the grid (see data/README.md)
const CITIES = {
  // rabies starts in the west-side suburbs; CWD in the open land south of the city, where the deer are.
  // transect: west side, along the isthmus between Mendota and Monona, across the Yahara
  madison: { file: 'data/madison.json', seed: { rabies: [4, 18, 4], cwd: [26, 21.5, 4] },
             transect: { x0: 4, y0: 18, x1: 38, y1: 3.5 } },
  // Wauwatosa; CWD in the Menomonee parkway, the largest green corridor. transect crosses the Menomonee valley
  milwaukee: { file: 'data/milwaukee.json', seed: { rabies: [4, 12, 4], cwd: [2.5, 10, 4] },
               transect: { x0: 2, y0: 3, x1: 20, y1: 22 } },
};
const cityCache = {};

async function loadCity(name) {
  const c = CITIES[name];
  cityCache[name] ??= await (await fetch(c.file)).json();
  const d = cityCache[name];
  for (let k = 0; k < NX * NY; k++) {
    const ch = d.cells[k];
    if (ch === 'w') map.water[k] = 1;
    else land[k] = +ch;
  }
  S.labels = d.labels;
  S.attribution = true;
  updateHosts();
  map.rebuild();
  map.seed(...c.seed[S.disease]);
  S.transect = { ...c.transect };
}

const PRESETS = {
  paper() {
    forCells((x, y, k) => { map.elev[k] = 3 * (1 + Math.tanh((x - 6) / 0.3)); });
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
    map.seed(6, 8, 4);
    S.transect = { x0: 6, y0: 8, x1: 38, y1: 8 };
  },
  river() {
    forCells((x, y, k) => {
      const cx = 20 + 3 * Math.sin(y / 3.5);
      if (Math.abs(x - cx) < 0.9) map.water[k] = 1;
      const d = (tx, ty) => Math.hypot(x - tx, y - ty);
      if (d(8, 7) < 1.6 || d(30, 9) < 1.6) land[k] = URBAN;
      else if (d(8, 7) < 3.2 || d(9, 18) < 2.6 || d(30, 9) < 3.2 || d(31, 19) < 2.6) land[k] = TOWN;
      if (d(37, 20) < 3.5) land[k] = SPARSE;
    });
    map.seed(7, 7, 4);
    S.transect = { x0: 7, y0: 7, x1: 38, y1: 7 };
  },
  blank() {
    map.seed(W / 2, H / 2, 4);
    S.transect = { x0: W / 2, y0: H / 2, x1: W - 1, y1: H / 2 };
  },
};

async function loadPreset(name) {
  S.run2d = false;
  S.exact = null;
  S.stopped2d = '';
  S.lastArea = -1;
  S.lastChange = 0;
  clearMap();
  S.city = CITIES[name] ? name : null;
  if (CITIES[name]) {
    setChip('status2d', '', 'Loading map…');
    try {
      await loadCity(name);
    } catch (err) {
      setChip('status2d', 'dead', `Could not load the map data (${err.message}).`);
      return;
    }
  } else {
    PRESETS[name]();
    updateHosts();
    map.rebuild();
  }
  S.seedState = { inside: map.inside.slice(), I: map.I.slice() };
  setChip('status2d', '', 'Ready.');
  $('attrib').hidden = !S.attribution;
  reset1d();
  syncButtons();
}

// ---------- drawing ----------
function toModel(ev) {
  const r = mapC.getBoundingClientRect();
  return [(ev.clientX - r.left) / r.width * W, (ev.clientY - r.top) / r.height * H];
}

const LAND_TOOL = { urban: URBAN, town: TOWN, rural: RURAL, sparse: SPARSE };

function paint(x, y) {
  const R = +$('brush').value, hgt = +$('height').value;
  const i0 = Math.max(0, Math.floor((x - 2 * R) / DX)), i1 = Math.min(NX - 1, Math.ceil((x + 2 * R) / DX));
  const j0 = Math.max(0, Math.floor((y - 2 * R) / DX)), j1 = Math.min(NY - 1, Math.ceil((y + 2 * R) / DX));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * NX + i;
      const d2 = (((i + 0.5) * DX - x) ** 2 + ((j + 0.5) * DX - y) ** 2) / (R * R);
      const g = Math.exp(-2 * d2);
      if (S.tool === 'mountain') map.elev[k] = Math.min(12, map.elev[k] + 0.12 * hgt * g);
      else if (d2 >= 1) continue;
      else if (S.tool === 'water') map.water[k] = 1;
      else if (S.tool in LAND_TOOL) { land[k] = LAND_TOOL[S.tool]; map.water[k] = 0; }
      else if (S.tool === 'erase') { map.elev[k] = 0; map.water[k] = 0; land[k] = RURAL; }
    }
  }
  updateHosts();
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
$('disease').addEventListener('change', e => {
  S.disease = e.target.value;
  $('diseaseNote').textContent = DISEASES[S.disease].note;
  updateHosts();
  if (S.city) {
    map.clearInfection();
    map.seed(...CITIES[S.city].seed[S.disease]);
    S.seedState = { inside: map.inside.slice(), I: map.I.slice() };
    resetInfection();
  }
  S.stopped2d = '';
  reset1d();
});
$('chi').addEventListener('input', e => {
  map.p.chi = +e.target.value;
  $('chiOut').textContent = (+e.target.value).toFixed(2);
  S.stopped2d = '';
  reset1d();
});
$('aa').addEventListener('input', e => {
  map.p.a = +e.target.value;
  $('aOut').textContent = (+e.target.value).toFixed(1);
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
  setChip('status2d', '', 'Ready.');
}

function syncButtons() {
  $('run2d').textContent = S.run2d ? 'Pause' : 'Run';
  $('run1d').textContent = S.run1d ? 'Pause transect' : 'Run transect';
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
  setChip('status1d', '', 'Ready.');
  syncButtons();
}

function setChip(id, cls, text) {
  const c = $(id);
  c.className = 'status' + (cls ? ' ' + cls : '');
  c.textContent = text;
}

function tick1d() {
  const f = S.front;
  if (!f || !S.run1d) return;
  const budget = 0.6 * +$('speed').value; // model time per frame
  const t0 = f.t;
  while (f.t - t0 < budget) {
    f.step(0.02);
    if (f.mass() < 1e-7) { finish1d('dead', `The infection died out after ${fmtTime(f.t)}.`); return; }
    if (f.h >= f.line.length - 0.3) { finish1d('go', `Reached the end of the transect, ${km(f.h)} away, in ${fmtTime(f.t)}.`); return; }
    if (f.t > 10 && Math.abs(f.hdot) < 1e-7) {
      finish1d('stop', `Stopped ${km(f.h)} from the start (h = ${f.h.toFixed(3)}); the infection persists behind it.`);
      return;
    }
    if (f.t > 3000) { finish1d('', `Still moving after ${fmtTime(f.t)} (${km(f.h)}).`); return; }
  }
  if (Math.abs(f.hdot) < 0.02 && f.t > 5) setChip('status1d', '', `Slowing ${km(f.h)} from the start…`);
  else setChip('status1d', 'go', `Advancing: ${km(f.h)} after ${fmtTime(f.t)}`);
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
  const km2 = `${(area * KM * KM).toFixed(0)} km²`;
  if (map.mass() < 1e-5) {
    S.run2d = false; S.stopped2d = 'dead';
    setChip('status2d', 'dead', `The infection died out after ${fmtTime(map.t)}.`);
    syncButtons();
    return;
  }
  let vmax = -Infinity, nfront = 0;
  for (let k = 0; k < map.V.length; k++) {
    if (!map.inside[k] && map.V[k] !== 0) { nfront++; if (map.V[k] > vmax) vmax = map.V[k]; }
  }
  // the cell-by-cell front cannot rest between cells, so its last cell may creep;
  // lastChange is the last time any part of the front moved at a real speed
  if (vmax > 0.005 || area > S.lastArea + 1) { S.lastArea = area; S.lastChange = map.t; }
  const stalled = map.t - (S.lastChange ?? 0) > 20;
  if (map.t > 8 && nfront > 0 && (vmax <= 0 || stalled) && map.law === 'paper') {
    S.run2d = false; S.stopped2d = 'stop';
    setChip('status2d', 'stop', `Stopped everywhere after ${fmtTime(S.lastChange)}, with ${km2} infected.`);
    syncButtons();
    return;
  }
  let landArea = 0;
  for (let k = 0; k < NX * NY; k++) landArea += !map.water[k];
  if ((nfront === 0 || area > 0.98 * landArea * DX * DX) && map.t > 1) {
    S.run2d = false; S.stopped2d = 'go';
    setChip('status2d', 'go', `The infection reached the whole map in ${fmtTime(map.t)}.`);
    syncButtons();
    return;
  }
  setChip('status2d', 'go', `${fmtTime(map.t)}: ${km2} infected`);
}

// ---------- rendering ----------
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const LAND_RGB = [[134, 160, 116], [176, 199, 156], [205, 196, 172], [158, 154, 147]]; // sparse, rural, town, urban
const ROCK = [138, 115, 87], SNOW = [240, 238, 232], WATER = [104, 150, 190], DEEP = [70, 112, 156];
const RED = [184, 40, 58];
const SANS = '"Segoe UI", Arial, sans-serif';

function drawMap() {
  const d = img.data;
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      const k = j * NX + i;
      let c = [landCol[3 * k], landCol[3 * k + 1], landCol[3 * k + 2]];
      const e = map.elev[k];
      if (e > 0.05) {
        c = mix(c, ROCK, Math.min(1, e / 3.5));
        if (e > 4.5) c = mix(c, SNOW, Math.min(1, (e - 4.5) / 3));
      }
      const il = Math.max(0, i - 1), ir = Math.min(NX - 1, i + 1), jd = Math.max(0, j - 1), ju = Math.min(NY - 1, j + 1);
      // water fraction over the 3x3 neighbourhood, so shorelines are drawn smooth
      let wf = 0;
      for (let jj = jd; jj <= ju; jj++) for (let ii = il; ii <= ir; ii++) wf += map.water[jj * NX + ii];
      wf /= (ir - il + 1) * (ju - jd + 1);
      if (wf > 0) c = mix(c, mix(WATER, DEEP, Math.min(1, e / 6)), Math.min(1, 1.6 * wf));
      // Lambert hillshade of the terrain only, light from the north-west, y pointing south
      const gx = map.elev[j * NX + ir] - map.elev[j * NX + il], gy = map.elev[ju * NX + i] - map.elev[jd * NX + i];
      const sx = 0.22 * gx / ((ir - il) * DX), sy = 0.22 * gy / ((ju - jd) * DX);
      const lam = (sx + sy + 1.2) / (Math.hypot(sx, sy, 1) * Math.hypot(1, 1, 1.2));
      const shade = Math.min(1.15, Math.max(0.68, lam / (1.2 / Math.hypot(1, 1, 1.2))));
      c = [c[0] * shade, c[1] * shade, c[2] * shade];
      if (map.inside[k]) c = mix(c, RED, Math.min(0.88, 0.18 + map.I[k] / 0.55 * 0.7));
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

  mctx.save();
  // place names
  mctx.textAlign = 'center';
  for (const lb of S.labels) {
    mctx.font = `italic ${lb.river ? 12 : 15}px Charter, Georgia, serif`;
    mctx.lineWidth = 3;
    mctx.strokeStyle = 'rgba(255,255,255,0.7)';
    mctx.strokeText(lb.name, lb.x * sx, lb.y * sy);
    mctx.fillStyle = '#23466b';
    mctx.fillText(lb.name, lb.x * sx, lb.y * sy);
  }
  // scale bar and north arrow
  const bx = 18, by = ch - 18, bl = (5 / KM) * sx;
  mctx.fillStyle = 'rgba(255,255,255,0.75)';
  mctx.fillRect(bx - 8, by - 24, bl + 56, 32);
  mctx.fillStyle = '#1c1d1f';
  mctx.fillRect(bx, by - 4, bl / 2, 4);
  mctx.strokeStyle = '#1c1d1f'; mctx.lineWidth = 1;
  mctx.strokeRect(bx, by - 4, bl, 4);
  mctx.font = `12px ${SANS}`;
  mctx.textAlign = 'left';
  mctx.fillText('0', bx - 3, by - 8);
  mctx.fillText('5 km', bx + bl - 8, by - 8);
  mctx.textAlign = 'center';
  mctx.font = `600 13px ${SANS}`;
  mctx.fillText('N', cw - 22, 26);
  mctx.beginPath(); mctx.moveTo(cw - 22, 30); mctx.lineTo(cw - 27, 44); mctx.lineTo(cw - 17, 44); mctx.closePath(); mctx.fill();
  mctx.restore();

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
      mctx.strokeStyle = '#b8283a';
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
    lctx.font = `15px ${SANS}`;
    lctx.fillText('Choose Transect and drag a line across the map, starting where the infection starts.', 20, ch / 2);
    return;
  }
  const L = line.length, padL = 44, padR = 14, top = 14, base = ch - 30;
  const X = x => padL + x / L * (cw - padL - padR);
  let rmax = 1;
  for (let q = 0; q <= 400; q++) rmax = Math.max(rmax, line.r(q / 400 * L));
  const yT = r => base - r / rmax * (base - top) * 0.55;
  lctx.beginPath();
  lctx.moveTo(X(0), base);
  for (let q = 0; q <= 600; q++) { const x = q / 600 * L; lctx.lineTo(X(x), yT(line.r(x))); }
  lctx.lineTo(X(L), base);
  lctx.closePath();
  const g = lctx.createLinearGradient(0, top, 0, base);
  g.addColorStop(0, '#b9a689'); g.addColorStop(1, '#e8e0cf');
  lctx.fillStyle = g;
  lctx.fill();
  lctx.fillStyle = 'rgba(104,150,190,0.55)';
  for (let q = 0; q < 600; q++) {
    const x = q / 600 * L;
    if (line.wet(x)) lctx.fillRect(X(x), top, X(L / 600) - X(0) + 1, base - top);
  }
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
  const prof = f.profile();
  lctx.beginPath();
  lctx.moveTo(X(0), base);
  for (const [x, u] of prof) lctx.lineTo(X(Math.min(x, L)), base - u / 1.0 * (base - top) * 0.9);
  lctx.lineTo(X(Math.min(f.h, L)), base);
  lctx.closePath();
  lctx.fillStyle = 'rgba(184,40,58,0.45)';
  lctx.fill();
  lctx.strokeStyle = '#b8283a';
  lctx.lineWidth = 2;
  lctx.stroke();
  const hx = X(Math.min(f.h, L));
  lctx.beginPath(); lctx.moveTo(hx, top); lctx.lineTo(hx, base); lctx.stroke();
  lctx.fillStyle = '#8e1f2f';
  lctx.font = `600 13px ${SANS}`;
  lctx.fillText(`front ${km(f.h)}`, Math.min(hx + 6, cw - 110), top + 14);
  lctx.strokeStyle = '#999'; lctx.lineWidth = 1;
  lctx.beginPath(); lctx.moveTo(padL, base); lctx.lineTo(cw - padR, base); lctx.stroke();
  lctx.fillStyle = '#5b6168'; lctx.font = `12px ${SANS}`;
  for (let x = 0; x <= L; x += 4) { lctx.fillText(String(x * KM), X(x) - 4, base + 16); }
  lctx.fillText('distance along transect (km)', cw / 2 - 80, ch - 2);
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
    hctx.strokeStyle = '#2f6b3e';
    hctx.setLineDash([5, 4]);
    hctx.beginPath(); hctx.moveTo(padL, Y(5.4901)); hctx.lineTo(cw - padR, Y(5.4901)); hctx.stroke();
    hctx.setLineDash([]);
    hctx.fillStyle = '#2f6b3e'; hctx.font = `12px ${SANS}`;
    hctx.fillText('paper, Table 4: h = 5.490', cw - 150, Y(5.4901) - 5);
  }
  hctx.strokeStyle = '#b8283a';
  hctx.lineWidth = 2;
  hctx.beginPath();
  hs.forEach(([t, h], q) => (q ? hctx.lineTo(X(t), Y(h)) : hctx.moveTo(X(t), Y(h))));
  hctx.stroke();
  hctx.fillStyle = '#5b6168'; hctx.font = `12px ${SANS}`;
  hctx.fillText('front position (km)', padL + 6, padT + 12);
  hctx.fillText('0', padL - 12, ch - padB + 4);
  hctx.fillText(fmtTime(tmax), cw - padR - 70, ch - 6);
  hctx.fillText((hmax * KM).toFixed(1), 4, padT + 10);
}

function drawReadout() {
  const f = S.front;
  if (!f) { $('readout').innerHTML = ''; return; }
  const src = S.exact ? 'Paper barrier, r(x) = 3(1 + tanh((x − 6)/0.3)), exact' : 'Sampled from the map';
  $('readout').innerHTML = `<table>
    <tr><td>Elapsed</td><td>${fmtTime(f.t)} (t = ${f.t.toFixed(1)})</td></tr>
    <tr><td>Front position</td><td>${km(f.h)} (h = ${f.h.toFixed(3)})</td></tr>
    <tr><td>Push from the infection</td><td>${f.pushNow.toFixed(4)}</td></tr>
    <tr><td>Terrain drag at the front</td><td>${f.dragNow.toFixed(4)}</td></tr>
    <tr><td>Front speed h′ = push − drag</td><td>${f.hdot.toExponential(2)}</td></tr>
    <tr><td>Landscape</td><td>${src}</td></tr>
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

$('diseaseNote').textContent = DISEASES[S.disease].note;
loadPreset($('preset').value);
requestAnimationFrame(frame);
window.EPISIM = { map, land, S, Front1D, paperBarrier, P, loadPreset };
