// The paper's model and a 2D extension of it. Parameters are the paper's baseline
// (EPISIM src/episimpp/experiments/ablations.py), nondimensional units.
export const P = { D0: 1, a: 4, beta: 1, gamma: 0.3, K: 1, mu: 1, chi: 0.52, L: 1, h0: 2 };

// rational saturation, as in the paper: Psi(s) = s^2 / (1 + s^2)
export const psi = s => { const z = s * s; return z / (1 + z); };

// tridiagonal solve; b and d are overwritten
function thomas(a, b, c, d, n) {
  for (let i = 1; i < n; i++) {
    const m = a[i] / b[i - 1];
    b[i] -= m * c[i - 1];
    d[i] -= m * d[i - 1];
  }
  d[n - 1] /= b[n - 1];
  for (let i = n - 2; i >= 0; i--) d[i] = (d[i] - c[i] * d[i + 1]) / b[i];
}

// 1D free-boundary model of the paper, front-fixed on xi = x/h in [0, 1]:
//   I_t = (D(x) I_x)_x + beta rho(x) I (1 - I/K) - gamma I,  I_x(0) = 0, I(h) = 0
//   h'  = mu int_0^h W(h - x) I dx - chi Psi(|r'(h)|),  W(s) = e^{-s/L} / L
// Same finite-volume operator as the paper (harmonic faces, half-cell Dirichlet face,
// quadratic last-cell closure). Time stepping is backward Euler for diffusion and
// explicit for the rest: first order, but its steady states are exactly the
// discrete steady states, so arrest positions do not depend on dt.
export class Front1D {
  constructor(line, p = P, n = 160) {
    this.line = line; // { rp(x), rho(x), length }
    this.p = { ...p };
    this.n = n;
    this.dxi = 1 / n;
    this.u = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const c = Math.cos(0.5 * Math.PI * (i + 0.5) / n);
      this.u[i] = 0.3 * c * c;
    }
    this.h = p.h0;
    this.t = 0;
    this.hdot = 0;
    this.pushNow = 0;
    this.dragNow = 0;
    this.sub = new Float64Array(n);
    this.diag = new Float64Array(n);
    this.sup = new Float64Array(n);
    this.rhs = new Float64Array(n);
    this.Dc = new Float64Array(n);
    this.history = [[0, this.h]];
  }

  D(x) {
    return this.p.D0 / (1 + this.p.a * psi(Math.abs(this.line.rp(x))));
  }

  push() {
    const { n, dxi, u, h, p } = this;
    let s = 0;
    for (let i = 0; i < n; i++) s += Math.exp(-(h - (i + 0.5) * dxi * h) / p.L) * u[i];
    return p.mu * s * h * dxi / p.L;
  }

  drag() {
    return this.p.chi * psi(Math.abs(this.line.rp(this.h)));
  }

  mass() {
    let s = 0;
    for (let i = 0; i < this.n; i++) s += this.u[i];
    return s * this.h * this.dxi;
  }

  step(dtMax = 0.02) {
    const { n, dxi, u, p, rhs, sub, diag, sup, Dc } = this;
    const h = this.h;
    this.pushNow = this.push();
    this.dragNow = this.drag();
    const hd = this.pushNow - this.dragNow;
    // central grid-motion term: keep its Courant number below 1/2
    const dt = Math.min(dtMax, 0.4 * dxi * h / Math.max(Math.abs(hd), 1e-12));
    for (let i = 0; i < n; i++) {
      const xi = (i + 0.5) * dxi;
      const x = xi * h;
      let ux;
      if (i === 0) ux = (u[1] - u[0]) / (2 * dxi);
      else if (i === n - 1) ux = -(3 * u[n - 1] + u[n - 2]) / (3 * dxi);
      else ux = (u[i + 1] - u[i - 1]) / (2 * dxi);
      const f = p.beta * this.line.rho(x) * u[i] * (1 - u[i] / p.K) - p.gamma * u[i];
      rhs[i] = u[i] + dt * (xi * hd / h * ux + f);
    }
    const hn = Math.max(0.05, h + dt * hd);
    for (let i = 0; i < n; i++) Dc[i] = this.D((i + 0.5) * dxi * hn);
    const k = dt / (hn * hn * dxi * dxi);
    for (let i = 0; i < n; i++) {
      let d = 1;
      sub[i] = 0;
      sup[i] = 0;
      if (i > 0) {
        const w = k * 2 * Dc[i - 1] * Dc[i] / (Dc[i - 1] + Dc[i]);
        d += w;
        sub[i] = -w;
      }
      if (i < n - 1) {
        const w = k * 2 * Dc[i] * Dc[i + 1] / (Dc[i] + Dc[i + 1]);
        d += w;
        sup[i] = -w;
      } else {
        d += k * 2 * this.D(hn); // face at xi = 1 is half a cell away
      }
      diag[i] = d;
    }
    thomas(sub, diag, sup, rhs, n);
    for (let i = 0; i < n; i++) u[i] = rhs[i] > 0 ? rhs[i] : 0;
    this.h = hn;
    this.t += dt;
    this.hdot = hd;
    const last = this.history[this.history.length - 1];
    if (this.t - last[0] >= 0.1) this.history.push([this.t, this.h]);
    return dt;
  }

  profile() {
    const out = [];
    for (let i = 0; i < this.n; i++) out.push([(i + 0.5) * this.dxi * this.h, this.u[i]]);
    out.push([this.h, 0]);
    return out;
  }
}

// Stopping function of the paper: a front held at h needs push*(h) = chi Psi(|r'(h)|), where
// push* is the push of the steady profile on (0, h). So stopped fronts are the roots of
// phi(h) = push*(h) / Psi(|r'(h)|) = chi, stable where phi decreases. The steady profile solves
// the same discrete system as Front1D with h held fixed (Newton), so the roots are exactly
// where Front1D arrests. Sweeps h downwards to stay on the nontrivial branch; below the
// persistence threshold the profile collapses to 0.
export function phiCurve(line, p = P, hs, n = 160) {
  const dxi = 1 / n;
  const u = new Float64Array(n), Dc = new Float64Array(n), rho = new Float64Array(n);
  const sub = new Float64Array(n), diag = new Float64Array(n), sup = new Float64Array(n), F = new Float64Array(n);
  for (let i = 0; i < n; i++) { const c = Math.cos(0.5 * Math.PI * (i + 0.5) / n); u[i] = 0.9 * c * c; }
  const D = x => p.D0 / (1 + p.a * psi(Math.abs(line.rp(x))));
  const out = [];
  for (const h of [...hs].sort((a, b) => b - a)) {
    const k = 1 / (h * h * dxi * dxi);
    for (let i = 0; i < n; i++) { Dc[i] = D((i + 0.5) * dxi * h); rho[i] = line.rho((i + 0.5) * dxi * h); }
    const Dh = D(h);
    // pseudo-transient Newton: linearised implicit-Euler steps with a growing step. Plain
    // Newton stalls here once the u >= 0 clip kicks in at steep terrain.
    let tau = 1, prev = Infinity;
    for (let it = 0; it < 120; it++) {
      let res = 0;
      for (let i = 0; i < n; i++) {
        const wl = i > 0 ? k * 2 * Dc[i - 1] * Dc[i] / (Dc[i - 1] + Dc[i]) : 0;
        const wr = i < n - 1 ? k * 2 * Dc[i] * Dc[i + 1] / (Dc[i] + Dc[i + 1]) : k * 2 * Dh;
        const ul = i > 0 ? u[i - 1] : 0, ur = i < n - 1 ? u[i + 1] : 0;
        const b = p.beta * rho[i];
        F[i] = -(wl * (ul - u[i]) + wr * (ur - u[i]) + b * u[i] * (1 - u[i] / p.K) - p.gamma * u[i]);
        sub[i] = wl; sup[i] = i < n - 1 ? wr : 0;
        res = Math.max(res, Math.abs(F[i]));
        // solve (I/tau - J) du = R, written as (J - I/tau) du = -R
        diag[i] = -wl - wr + b * (1 - 2 * u[i] / p.K) - p.gamma - 1 / tau;
      }
      if (res < 1e-10) break;
      tau = res < prev ? Math.min(tau * 4, 1e12) : Math.max(tau / 4, 0.25);
      prev = res;
      thomas(sub, diag, sup, F, n);
      for (let i = 0; i < n; i++) u[i] = Math.max(0, u[i] + F[i]);
    }
    let s = 0;
    for (let i = 0; i < n; i++) s += Math.exp(-(h - (i + 0.5) * dxi * h) / p.L) * u[i];
    const push = p.mu * s * h * dxi / p.L;
    const ps = psi(Math.abs(line.rp(h)));
    out.push({ h, push, psi: ps, phi: push < 1e-9 ? 0 : push / Math.max(ps, 1e-12) });
    // an extinct profile cannot restart by Newton; reseed so a later, longer domain can recover
    if (push < 1e-9) for (let i = 0; i < n; i++) { const c = Math.cos(0.5 * Math.PI * (i + 0.5) / n); u[i] = 0.9 * c * c; }
  }
  return out.reverse();
}

// --- 2D extension -------------------------------------------------------------
// Each point of the front obeys the paper's law with its local push and drag:
//   V = mu int_Omega W2(|x - y|) I(y) dy - chi Psi(|grad r|),  W2(d) = K0(d) / pi.
// K0/pi is the 2D kernel whose line integral across a straight front is e^{-s},
// so a planar front in 2D reduces exactly to the 1D law. The front moves cell by
// cell: a cell joins (or leaves) the infected region once V has carried it one
// cell width. Not in the paper; it is the natural 2D reading of it.

function besselI0(x) {
  const y = (x / 3.75) ** 2;
  return 1 + y * (3.5156229 + y * (3.0899424 + y * (1.2067492 + y * (0.2659732 + y * (0.0360768 + y * 0.0045813)))));
}

export function besselK0(x) {
  if (x <= 2) {
    const y = x * x / 4;
    return -Math.log(x / 2) * besselI0(x) + (-0.57721566 + y * (0.4227842 + y * (0.23069756 + y * (0.0348859 + y * (0.00262698 + y * (0.0001075 + y * 0.0000074))))));
  }
  const y = 2 / x;
  return Math.exp(-x) / Math.sqrt(x) * (1.25331414 + y * (-0.07832358 + y * (0.02189568 + y * (-0.01062446 + y * (0.00587872 + y * (-0.0025154 + y * 0.00053208))))));
}

export const WATER_R = 4; // resistance added by water; its banks are steep gradients

export class Map2D {
  constructor(nx = 160, ny = 96, dx = 0.25, p = P) {
    Object.assign(this, { nx, ny, dx });
    this.p = { ...p };
    const N = nx * ny;
    this.elev = new Float32Array(N);
    this.water = new Uint8Array(N);
    this.rho = new Float32Array(N).fill(1);
    this.r = new Float32Array(N);
    this.grad = new Float32Array(N);
    this.Dc = new Float32Array(N);
    this.I = new Float32Array(N);
    this.In = new Float32Array(N);
    this.inside = new Uint8Array(N);
    this.prog = new Float32Array(N);
    this.V = new Float32Array(N);
    this.law = 'paper';
    this.t = 0;
    this.steps = 0;
    this.buildKernel(4.5);
    this.rebuild();
  }

  buildKernel(R) {
    const { dx } = this;
    const m = Math.ceil(R / dx);
    const off = [], w = [];
    const sub = 6;
    for (let j = -m; j <= m; j++) {
      for (let i = -m; i <= m; i++) {
        const d = Math.hypot(i, j) * dx;
        if (d > R) continue;
        let k;
        if (d < 1.5) {
          // cell average: K0 is log-singular at 0
          k = 0;
          for (let b = 0; b < sub; b++) {
            for (let a = 0; a < sub; a++) {
              const x = (i + (a + 0.5) / sub - 0.5) * dx, y = (j + (b + 0.5) / sub - 0.5) * dx;
              k += besselK0(Math.hypot(x, y));
            }
          }
          k /= sub * sub;
        } else {
          k = besselK0(d);
        }
        off.push([i, j]);
        w.push(k / Math.PI * dx * dx);
      }
    }
    this.kOff = off;
    this.kW = Float32Array.from(w);
  }

  idx(i, j) { return j * this.nx + i; }

  rebuild() {
    const { nx, ny, dx, p } = this;
    for (let k = 0; k < nx * ny; k++) this.r[k] = this.elev[k] + WATER_R * this.water[k];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const il = Math.max(0, i - 1), ir = Math.min(nx - 1, i + 1);
        const jd = Math.max(0, j - 1), ju = Math.min(ny - 1, j + 1);
        const gx = (this.r[j * nx + ir] - this.r[j * nx + il]) / ((ir - il) * dx);
        const gy = (this.r[ju * nx + i] - this.r[jd * nx + i]) / ((ju - jd) * dx);
        this.grad[k] = Math.hypot(gx, gy);
        this.Dc[k] = p.D0 / (1 + p.a * psi(this.grad[k]));
      }
    }
  }

  clearInfection() {
    this.I.fill(0);
    this.inside.fill(0);
    this.prog.fill(0);
    this.V.fill(0);
    this.t = 0;
    this.steps = 0;
  }

  seed(cx, cy, rad = 2) {
    const { nx, ny, dx } = this;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const d = Math.hypot((i + 0.5) * dx - cx, (j + 0.5) * dx - cy);
        if (d >= rad) continue;
        const k = j * nx + i;
        const c = Math.cos(0.5 * Math.PI * d / rad);
        this.inside[k] = 1;
        this.I[k] = Math.max(this.I[k], 0.3 * c * c);
      }
    }
  }

  seedStrip(xmax) {
    const { nx, ny, dx } = this;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) * dx;
        if (x >= xmax) continue;
        const k = j * nx + i;
        const c = Math.cos(0.5 * Math.PI * x / xmax);
        this.inside[k] = 1;
        this.I[k] = 0.3 * c * c;
      }
    }
  }

  // local front speed for cell k (an outside cell next to the region, or an edge cell of it)
  speed(i, j) {
    const { nx, ny, p, I, inside, kOff, kW } = this;
    const k = j * nx + i;
    if (this.law === 'stefan') {
      // classical law: V = -mu D dI/dn, read from the infected neighbours
      let m = 0;
      if (i > 0 && inside[k - 1]) m = Math.max(m, I[k - 1]);
      if (i < nx - 1 && inside[k + 1]) m = Math.max(m, I[k + 1]);
      if (j > 0 && inside[k - nx]) m = Math.max(m, I[k - nx]);
      if (j < ny - 1 && inside[k + nx]) m = Math.max(m, I[k + nx]);
      if (inside[k]) m = Math.max(m, I[k]);
      return p.mu * this.Dc[k] * m / this.dx;
    }
    let s = 0;
    for (let q = 0; q < kOff.length; q++) {
      const ii = i + kOff[q][0], jj = j + kOff[q][1];
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      const kk = jj * nx + ii;
      if (inside[kk]) s += kW[q] * I[kk];
    }
    return p.mu * s - p.chi * psi(this.grad[k]);
  }

  moveFront(dt) {
    const { nx, ny, inside, prog, V, dx } = this;
    const join = [], leave = [];
    V.fill(0);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const nb = (i > 0 && inside[k - 1]) + (i < nx - 1 && inside[k + 1]) +
                   (j > 0 && inside[k - nx]) + (j < ny - 1 && inside[k + nx]);
        const ne = (i > 0) + (i < nx - 1) + (j > 0) + (j < ny - 1);
        if (!inside[k] && nb > 0) {
          const v = this.speed(i, j);
          V[k] = v;
          if (v > 0) {
            prog[k] += v * dt / dx;
            if (prog[k] >= 1) join.push(k);
          }
        } else if (inside[k] && nb < ne) {
          const v = this.speed(i, j);
          V[k] = v;
          if (v < 0) {
            prog[k] += v * dt / dx;
            if (prog[k] <= -1) leave.push(k);
          } else if (prog[k] < 0) {
            prog[k] = 0;
          }
        }
      }
    }
    for (const k of join) { inside[k] = 1; prog[k] = 0; }
    for (const k of leave) { inside[k] = 0; prog[k] = 0; this.I[k] = 0; }
  }

  step(dt, frontEvery = 4) {
    const { nx, ny, dx, p, I, In, inside, Dc, rho, water } = this;
    const c = dt / (dx * dx);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (!inside[k]) { In[k] = 0; continue; }
        const u = I[k], d = Dc[k];
        let flux = 0;
        // outside cells hold I = 0 (Dirichlet); the map edge is a wall
        if (i > 0) { const n = k - 1; flux += 2 * d * Dc[n] / (d + Dc[n]) * ((inside[n] ? I[n] : 0) - u); }
        if (i < nx - 1) { const n = k + 1; flux += 2 * d * Dc[n] / (d + Dc[n]) * ((inside[n] ? I[n] : 0) - u); }
        if (j > 0) { const n = k - nx; flux += 2 * d * Dc[n] / (d + Dc[n]) * ((inside[n] ? I[n] : 0) - u); }
        if (j < ny - 1) { const n = k + nx; flux += 2 * d * Dc[n] / (d + Dc[n]) * ((inside[n] ? I[n] : 0) - u); }
        const b = water[k] ? 0 : p.beta * rho[k];
        const v = u + c * flux + dt * (b * u * (1 - u / p.K) - p.gamma * u);
        In[k] = v > 0 ? v : 0;
      }
    }
    I.set(In);
    this.steps++;
    this.t += dt;
    if (this.steps % frontEvery === 0) this.moveFront(dt * frontEvery);
  }

  infectedArea() {
    let s = 0;
    for (let k = 0; k < this.inside.length; k++) s += this.inside[k];
    return s * this.dx * this.dx;
  }

  mass() {
    let s = 0;
    for (let k = 0; k < this.I.length; k++) s += this.I[k];
    return s * this.dx * this.dx;
  }

  sample(arr, x, y) {
    const { nx, ny, dx } = this;
    const fx = Math.min(Math.max(x / dx - 0.5, 0), nx - 1.001);
    const fy = Math.min(Math.max(y / dx - 0.5, 0), ny - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j;
    const k = j * nx + i;
    return (1 - a) * (1 - b) * arr[k] + a * (1 - b) * arr[k + 1] + (1 - a) * b * arr[k + nx] + a * b * arr[k + nx + 1];
  }

  // landscape seen along a straight transect, for the 1D model
  transect(x0, y0, x1, y1) {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const ds = 0.02, m = Math.max(2, Math.ceil(len / ds));
    const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
    const r = new Float64Array(m + 1), rho = new Float64Array(m + 1), wet = new Uint8Array(m + 1);
    for (let q = 0; q <= m; q++) {
      const s = q * len / m, x = x0 + s * ux, y = y0 + s * uy;
      r[q] = this.sample(this.r, x, y);
      const w = this.sample(this.water, x, y);
      wet[q] = w > 0.5;
      rho[q] = w > 0.5 ? 0 : this.sample(this.rho, x, y);
    }
    // light smoothing so r' is not piecewise constant across grid cells
    const rs = Float64Array.from(r);
    for (let pass = 0; pass < 3; pass++) {
      const t = Float64Array.from(rs);
      for (let q = 1; q < m; q++) rs[q] = 0.25 * t[q - 1] + 0.5 * t[q] + 0.25 * t[q + 1];
    }
    const rp = new Float64Array(m + 1);
    for (let q = 0; q <= m; q++) {
      const a = Math.max(0, q - 1), b = Math.min(m, q + 1);
      rp[q] = (rs[b] - rs[a]) / ((b - a) * len / m);
    }
    const at = (arr, x) => {
      const f = Math.min(Math.max(x / len * m, 0), m);
      const q = Math.min(Math.floor(f), m - 1), a = f - q;
      return (1 - a) * arr[q] + a * arr[q + 1];
    };
    return { length: len, r: x => at(rs, x), rp: x => at(rp, x), rho: x => at(rho, x), wet: x => wet[Math.round(Math.min(Math.max(x / len * m, 0), m))] };
  }
}

// the paper's barrier, r(x) = A/2 (1 + tanh((x - c)/w)), for exact comparison
export function paperBarrier(A = 6, c = 6, w = 0.3, length = 40) {
  const sech2 = z => { const e = Math.cosh(z); return 1 / (e * e); };
  return {
    length,
    r: x => A * 0.5 * (1 + Math.tanh((x - c) / w)),
    rp: x => A / (2 * w) * sech2((x - c) / w),
    rho: () => 1,
    wet: () => 0,
  };
}
