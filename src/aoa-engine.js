/**
 * Core Math & Signal-Processing Engine for ML / NLLS Angle-of-Arrival (AoA) Estimation
 *
 * - Array presets built from the 40x40 T1600 tile (d = 0.5 lambda, 20 lambda x 20 lambda)
 * - Clean 90-degree rectangular subarray partitions (2, 8, 20, 32 subarrays)
 * - Element tapers in [0, 1] with taper-weighted subarray gain & centroid scaling
 * - Beam models: 2D Sinc (lambda/L) and Subarray Centroid Sum (SCS)
 * - Pointed beam layouts: 10-beam ring (0.75 * PTNBW) and dense 100x100 grid (0.99 * NNBW)
 * - Variable-Projection Levenberg-Marquardt (ML/NLLS) solver (capped at 200 steps)
 * - Exact profiled Cramér-Rao Lower Bound (CRLB)
 */

export const TILE_ELEMS_X = 40;
export const TILE_ELEMS_Y = 40;
export const ELEM_SPACING_LAMBDA = 0.5;

export const ARRAY_PRESETS = {
  '1x1': {
    id: '1x1',
    label: '1×1 T1600 (2 Subarrays)',
    shortLabel: '1×1 T1600',
    tilesX: 1,
    tilesY: 1,
    elemX: 40,
    elemY: 40,
    subX: 2,
    subY: 1,
    description: 'Single 40×40 T1600 tile split evenly into 2×1 subarrays (800 elem/SA)'
  },
  '2x2': {
    id: '2x2',
    label: '2×2 T1600 (8 Subarrays)',
    shortLabel: '2×2 T1600',
    tilesX: 2,
    tilesY: 2,
    elemX: 80,
    elemY: 80,
    subX: 4,
    subY: 2,
    description: '2×2 T1600 tiles (6,400 elems), 2 subarrays/tile → 4×2 subarray grid (800 elem/SA)'
  },
  '5x5': {
    id: '5x5',
    label: '5×5 T1600 (20 Subarrays)',
    shortLabel: '5×5 T1600',
    tilesX: 5,
    tilesY: 5,
    elemX: 200,
    elemY: 200,
    subX: 5,
    subY: 4,
    description: '5×5 T1600 tiles (40,000 elems) split at 90° into 5×4 = 20 subarrays (2,000 elem/SA)'
  },
  '6x8': {
    id: '6x8',
    label: '6×8 T1600 (32 Subarrays)',
    shortLabel: '6×8 T1600',
    tilesX: 6,
    tilesY: 8,
    elemX: 240,
    elemY: 320,
    subX: 4,
    subY: 8,
    description: '6×8 T1600 tiles (76,800 elems) split at 90° into 4×8 = 32 subarrays (2,400 elem/SA)'
  }
};

export const TAPER_PRESETS = {
  uniform: { id: 'uniform', label: 'Uniform (0 dB taper)' },
  cosine_pedestal: { id: 'cosine_pedestal', label: 'Cosine-on-Pedestal (0.3)' },
  taylor25: { id: 'taylor25', label: 'Taylor 25 dB SLL (n̄=4)' },
  taylor35: { id: 'taylor35', label: 'Taylor 35 dB SLL (n̄=5)' }
};

export const BEAM_MODELS = {
  sinc: { id: 'sinc', label: '2D Sinc (λ/L)' },
  scs: { id: 'scs', label: 'Subarray Centroid Sum (SCS)' },
  scs2: { id: 'scs2', label: 'SCS + Subarray Cumulant (C3)' },
  exact_elem: { id: 'exact_elem', label: 'Exact Full-Element Array' }
};

export const BEAM_LAYOUTS = {
  ring10: { id: 'ring10', label: 'Ring of 10 Beams (0.75 × PTNBW)' },
  rings64: { id: 'rings64', label: '64 Beams (8 Concentric Rings)' },
  dense100: { id: 'dense100', label: 'Dense 100×100 Grid (0.99 × NNBW)' }
};

// ============================================================================
// Seeded PRNG (Mulberry32 + Box-Muller)
// ============================================================================
export function createRng(seed = 12345) {
  let s = seed >>> 0;
  let spare = null;

  function uniform() {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function gaussian() {
    if (spare !== null) {
      const val = spare;
      spare = null;
      return val;
    }
    let u1 = 0;
    while (u1 <= 1e-12) u1 = uniform();
    const u2 = uniform();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const theta = 2.0 * Math.PI * u2;
    spare = r * Math.sin(theta);
    return r * Math.cos(theta);
  }

  return { uniform, gaussian };
}

// ============================================================================
// 1D Taper Generation in [0, 1]
// ============================================================================
function computeTaylor1D(n, sllDb, nbar) {
  const B = Math.pow(10, sllDb / 20);
  const A = Math.acosh(B) / Math.PI;
  const sigma2 = (nbar * nbar) / (A * A + (nbar - 0.5) * (nbar - 0.5));

  const Fm = new Float64Array(nbar);
  for (let m = 1; m < nbar; m++) {
    let num = 1.0;
    let den = 1.0;
    for (let k = 1; k < nbar; k++) {
      const z2 = sigma2 * (A * A + (k - 0.5) * (k - 0.5));
      num *= 1.0 - (m * m) / z2;
      if (k !== m) {
        den *= 1.0 - (m * m) / (k * k);
      }
    }
    Fm[m] = ((m % 2 === 1 ? 1 : -1) * num) / (2.0 * den);
  }

  const w = new Float64Array(n);
  let maxW = 0;
  for (let i = 0; i < n; i++) {
    const xi = n > 1 ? (i - (n - 1) / 2) / n : 0;
    let val = 1.0;
    for (let m = 1; m < nbar; m++) {
      val += 2.0 * Fm[m] * Math.cos(2.0 * Math.PI * m * xi);
    }
    w[i] = Math.max(0, val);
    if (w[i] > maxW) maxW = w[i];
  }
  if (maxW > 0) {
    for (let i = 0; i < n; i++) w[i] /= maxW;
  }
  return w;
}

export function computeTaper1D(n, taperType = 'uniform') {
  const w = new Float64Array(n);
  if (taperType === 'uniform') {
    w.fill(1.0);
    return w;
  }
  if (taperType === 'cosine_pedestal') {
    const ped = 0.3;
    for (let i = 0; i < n; i++) {
      const xi = n > 1 ? (i - (n - 1) / 2) / (n - 1) : 0;
      const c = Math.cos(Math.PI * xi);
      w[i] = ped + (1.0 - ped) * c * c;
    }
    return w;
  }
  if (taperType === 'taylor25') {
    return computeTaylor1D(n, 25, 4);
  }
  if (taperType === 'taylor35') {
    return computeTaylor1D(n, 35, 5);
  }
  w.fill(1.0);
  return w;
}

// ============================================================================
// Build Array & Subarray Geometry (Taper-Weighted Gain & Centroids)
// ============================================================================
export function buildArrayModel(presetId = '2x2', taperType = 'uniform') {
  const preset = ARRAY_PRESETS[presetId] || ARRAY_PRESETS['2x2'];
  const { elemX, elemY, subX, subY } = preset;

  const wx = computeTaper1D(elemX, taperType);
  const wy = computeTaper1D(elemY, taperType);

  const Lx = elemX * ELEM_SPACING_LAMBDA;
  const Ly = elemY * ELEM_SPACING_LAMBDA;
  const ptnbwU = 1.0 / Lx;
  const ptnbwV = 1.0 / Ly;
  const nnbwU = 2.0 * ptnbwU;
  const nnbwV = 2.0 * ptnbwV;

  // Separable 1D subarray sums along X and Y
  const subElemX = elemX / subX;
  const subElemY = elemY / subY;
  if (!Number.isInteger(subElemX) || !Number.isInteger(subElemY)) {
    throw new Error(`Subarray grid ${subX}x${subY} does not evenly divide ${elemX}x${elemY}`);
  }

  const gx1D = new Float64Array(subX);
  const cx1D = new Float64Array(subX);
  const cxGeom1D = new Float64Array(subX);
  const varX1D = new Float64Array(subX); // 2nd central moment (variance)
  const mu3X1D = new Float64Array(subX); // 3rd central moment (skewness)
  const xBounds = [];

  for (let a = 0; a < subX; a++) {
    const i0 = a * subElemX;
    const i1 = i0 + subElemX;
    let sumW = 0;
    let sumWX = 0;
    let sumX = 0;
    for (let i = i0; i < i1; i++) {
      const x = (i - (elemX - 1) / 2) * ELEM_SPACING_LAMBDA;
      sumW += wx[i];
      sumWX += wx[i] * x;
      sumX += x;
    }
    const cx = sumW > 0 ? sumWX / sumW : sumX / subElemX;
    let sumW2 = 0;
    let sumW3 = 0;
    for (let i = i0; i < i1; i++) {
      const dx = (i - (elemX - 1) / 2) * ELEM_SPACING_LAMBDA - cx;
      const wdx2 = wx[i] * dx * dx;
      sumW2 += wdx2;
      sumW3 += wdx2 * dx;
    }
    gx1D[a] = sumW;
    cx1D[a] = cx;
    cxGeom1D[a] = sumX / subElemX;
    varX1D[a] = sumW > 0 ? sumW2 / sumW : 0.0;
    mu3X1D[a] = sumW > 0 ? sumW3 / sumW : 0.0;
    xBounds.push([
      (i0 - elemX / 2) * ELEM_SPACING_LAMBDA,
      (i1 - elemX / 2) * ELEM_SPACING_LAMBDA
    ]);
  }

  const gy1D = new Float64Array(subY);
  const cy1D = new Float64Array(subY);
  const cyGeom1D = new Float64Array(subY);
  const varY1D = new Float64Array(subY);
  const mu3Y1D = new Float64Array(subY);
  const yBounds = [];

  for (let b = 0; b < subY; b++) {
    const j0 = b * subElemY;
    const j1 = j0 + subElemY;
    let sumW = 0;
    let sumWY = 0;
    let sumY = 0;
    for (let j = j0; j < j1; j++) {
      const y = (j - (elemY - 1) / 2) * ELEM_SPACING_LAMBDA;
      sumW += wy[j];
      sumWY += wy[j] * y;
      sumY += y;
    }
    const cy = sumW > 0 ? sumWY / sumW : sumY / subElemY;
    let sumW2 = 0;
    let sumW3 = 0;
    for (let j = j0; j < j1; j++) {
      const dy = (j - (elemY - 1) / 2) * ELEM_SPACING_LAMBDA - cy;
      const wdy2 = wy[j] * dy * dy;
      sumW2 += wdy2;
      sumW3 += wdy2 * dy;
    }
    gy1D[b] = sumW;
    cy1D[b] = cy;
    cyGeom1D[b] = sumY / subElemY;
    varY1D[b] = sumW > 0 ? sumW2 / sumW : 0.0;
    mu3Y1D[b] = sumW > 0 ? sumW3 / sumW : 0.0;
    yBounds.push([
      (j0 - elemY / 2) * ELEM_SPACING_LAMBDA,
      (j1 - elemY / 2) * ELEM_SPACING_LAMBDA
    ]);
  }

  let totalGx = 0;
  let totalGxSq = 0;
  for (let i = 0; i < elemX; i++) {
    totalGx += wx[i];
    totalGxSq += wx[i] * wx[i];
  }
  let totalGy = 0;
  let totalGySq = 0;
  for (let j = 0; j < elemY; j++) {
    totalGy += wy[j];
    totalGySq += wy[j] * wy[j];
  }

  const totalGain = totalGx * totalGy;
  const totalElems = elemX * elemY;
  const taperEfficiency = (totalGain * totalGain) / (totalElems * totalGxSq * totalGySq);

  // Element-level coordinates & normalized separable 1D weights for exact element-level truth
  const elemXPos = new Float64Array(elemX);
  const wxNorm = new Float64Array(elemX);
  for (let i = 0; i < elemX; i++) {
    elemXPos[i] = (i - (elemX - 1) / 2) * ELEM_SPACING_LAMBDA;
    wxNorm[i] = wx[i] / totalGx;
  }
  const elemYPos = new Float64Array(elemY);
  const wyNorm = new Float64Array(elemY);
  for (let j = 0; j < elemY; j++) {
    elemYPos[j] = (j - (elemY - 1) / 2) * ELEM_SPACING_LAMBDA;
    wyNorm[j] = wy[j] / totalGy;
  }

  const subarrays = [];
  const M = subX * subY;
  const saX = new Float64Array(M);
  const saY = new Float64Array(M);
  const saGain = new Float64Array(M);
  const saNormGain = new Float64Array(M);

  let idx = 0;
  for (let b = 0; b < subY; b++) {
    for (let a = 0; a < subX; a++) {
      const g = gx1D[a] * gy1D[b];
      saX[idx] = cx1D[a];
      saY[idx] = cy1D[b];
      saGain[idx] = g;
      saNormGain[idx] = g / totalGain;
      subarrays.push({
        index: idx,
        a,
        b,
        numElems: subElemX * subElemY,
        gain: g,
        normGain: g / totalGain,
        cx: cx1D[a],
        cy: cy1D[b],
        cxGeom: cxGeom1D[a],
        cyGeom: cyGeom1D[b],
        xMin: xBounds[a][0],
        xMax: xBounds[a][1],
        yMin: yBounds[b][0],
        yMax: yBounds[b][1]
      });
      idx++;
    }
  }

  // Normalize 1D separable gains for fast dense-grid evaluation
  const gxNorm1D = new Float64Array(subX);
  for (let a = 0; a < subX; a++) gxNorm1D[a] = gx1D[a] / totalGx;
  const gyNorm1D = new Float64Array(subY);
  for (let b = 0; b < subY; b++) gyNorm1D[b] = gy1D[b] / totalGy;

  return {
    preset,
    taperType,
    elemX,
    elemY,
    totalElems,
    Lx,
    Ly,
    ptnbwU,
    ptnbwV,
    nnbwU,
    nnbwV,
    subX,
    subY,
    numSubarrays: M,
    subElemX,
    subElemY,
    totalGain,
    taperEfficiency,
    wx,
    wy,
    elemXPos,
    elemYPos,
    wxNorm,
    wyNorm,
    // Flat typed arrays for inner loops
    saX,
    saY,
    saGain,
    saNormGain,
    // Separable 1D subarray representation (exact match to full 2D sum)
    cx1D,
    cy1D,
    varX1D,
    varY1D,
    mu3X1D,
    mu3Y1D,
    gxNorm1D,
    gyNorm1D,
    subarrays
  };
}

// ============================================================================
// Pointed Beam Layouts
// ============================================================================
export function generateBeamLayout(layoutType, arrayModel, options = {}) {
  const { ptnbwU, ptnbwV } = arrayModel;
  const includeCenter = Boolean(options.includeCenter);

  if (layoutType === 'dense100') {
    const n = options.denseN || 100;
    const uAxis = new Float64Array(n);
    const vAxis = new Float64Array(n);
    const halfSpanU = 0.99 * ptnbwU; // total width = 0.99 * NNBW
    const halfSpanV = 0.99 * ptnbwV;

    for (let i = 0; i < n; i++) {
      const frac = n > 1 ? -1.0 + (2.0 * i) / (n - 1) : 0.0;
      uAxis[i] = frac * halfSpanU;
      vAxis[i] = frac * halfSpanV;
    }

    const K = n * n;
    const u = new Float64Array(K);
    const v = new Float64Array(K);
    let idx = 0;
    for (let q = 0; q < n; q++) {
      const vq = vAxis[q];
      for (let p = 0; p < n; p++) {
        u[idx] = uAxis[p];
        v[idx] = vq;
        idx++;
      }
    }

    return {
      layoutType: 'dense100',
      separable: true,
      nu: n,
      nv: n,
      uAxis,
      vAxis,
      u,
      v,
      count: K
    };
  }

  if (layoutType === 'rings64') {
    // 8 concentric rings x 8 beams/ring = 64 beams across 0.95 * PTNBW (staggered azimuth)
    const nRings = 8;
    const perRing = 8;
    const nTotal = nRings * perRing;
    const K = includeCenter ? nTotal + 1 : nTotal;
    const u = new Float64Array(K);
    const v = new Float64Array(K);
    let idx = 0;
    if (includeCenter) {
      u[idx] = 0.0;
      v[idx] = 0.0;
      idx++;
    }
    for (let r = 1; r <= nRings; r++) {
      const frac = (r / nRings) * 0.95;
      const radU = frac * ptnbwU;
      const radV = frac * ptnbwV;
      const phaseOffset = r % 2 === 0 ? Math.PI / perRing : 0.0;
      for (let a = 0; a < perRing; a++) {
        const ang = phaseOffset + (2.0 * Math.PI * a) / perRing;
        u[idx] = radU * Math.cos(ang);
        v[idx] = radV * Math.sin(ang);
        idx++;
      }
    }
    return {
      layoutType: 'rings64',
      separable: false,
      includeCenter,
      nRings,
      perRing,
      u,
      v,
      count: K
    };
  }

  // Default: Ring of 10 beams at radius 0.75 * PTNBW
  const nRing = 10;
  const K = includeCenter ? nRing + 1 : nRing;
  const u = new Float64Array(K);
  const v = new Float64Array(K);
  const radU = 0.75 * ptnbwU;
  const radV = 0.75 * ptnbwV;

  let offset = 0;
  if (includeCenter) {
    u[0] = 0.0;
    v[0] = 0.0;
    offset = 1;
  }
  for (let k = 0; k < nRing; k++) {
    const ang = (2.0 * Math.PI * k) / nRing;
    u[offset + k] = radU * Math.cos(ang);
    v[offset + k] = radV * Math.sin(ang);
  }

  return {
    layoutType: 'ring10',
    separable: false,
    includeCenter,
    u,
    v,
    count: K
  };
}

// ============================================================================
// Beam Models & Exact Analytical Derivatives
// ============================================================================
export function sincAndDeriv(z) {
  const az = Math.abs(z);
  if (az < 1e-4) {
    const pz = Math.PI * z;
    const pz2 = pz * pz;
    const val = 1.0 - pz2 / 6.0 + (pz2 * pz2) / 120.0;
    // d/dz [sin(pi z)/(pi z)] = pi * (-pz/3 + pz^3/30 - pz^5/840)
    const deriv = Math.PI * (-pz / 3.0 + (pz2 * pz) / 30.0 - (pz2 * pz2 * pz) / 840.0);
    return [val, deriv];
  }
  const pz = Math.PI * z;
  const s = Math.sin(pz);
  const c = Math.cos(pz);
  const val = s / pz;
  const deriv = (pz * c - s) / (pz * z);
  return [val, deriv];
}

/**
 * Evaluate single beam gain (re, im) at offset (du, dv) = (u - u0, v - v0)
 * Used for UV cut plots and verification.
 */
export function evalSingleBeam(du, dv, modelType, arrayModel) {
  if (modelType === 'sinc') {
    const [su] = sincAndDeriv(arrayModel.Lx * du);
    const [sv] = sincAndDeriv(arrayModel.Ly * dv);
    return { re: su * sv, im: 0.0 };
  }
  if (modelType === 'exact_elem' || modelType === 'exactElem') {
    // Exact separable 2D element-level pattern: sum_i wxNorm[i] e^{j2pi x_i du} * sum_j wyNorm[j] e^{j2pi y_j dv}
    const { elemX, elemY, elemXPos, elemYPos, wxNorm, wyNorm } = arrayModel;
    const twoPi = 2.0 * Math.PI;
    let rx = 0, ix = 0;
    for (let i = 0; i < elemX; i++) {
      const w = wxNorm[i];
      const ph = twoPi * elemXPos[i] * du;
      rx += w * Math.cos(ph);
      ix += w * Math.sin(ph);
    }
    let ry = 0, iy = 0;
    for (let j = 0; j < elemY; j++) {
      const w = wyNorm[j];
      const ph = twoPi * elemYPos[j] * dv;
      ry += w * Math.cos(ph);
      iy += w * Math.sin(ph);
    }
    return { re: rx * ry - ix * iy, im: rx * iy + ix * ry };
  }
  if (modelType === 'scs2') {
    // 3rd-Order Cumulant Subarray-Factor Corrected SCS (centroid + variance + skewness):
    // F(du) = g * exp(-2 pi^2 var du^2) * exp(j (2 pi c du - (4 pi^3 / 3) mu3 du^3))
    const { cx1D, cy1D, varX1D, varY1D, mu3X1D, mu3Y1D, gxNorm1D, gyNorm1D, subX, subY } = arrayModel;
    const twoPi = 2.0 * Math.PI;
    const twoPi2 = 2.0 * Math.PI * Math.PI;
    const c3 = (4.0 * Math.PI * Math.PI * Math.PI) / 3.0;
    const du2 = du * du;
    const du3 = du2 * du;
    const dv2 = dv * dv;
    const dv3 = dv2 * dv;
    let rx = 0, ix = 0;
    for (let a = 0; a < subX; a++) {
      const env = Math.exp(-twoPi2 * varX1D[a] * du2);
      const w = gxNorm1D[a] * env;
      const ph = twoPi * cx1D[a] * du - c3 * mu3X1D[a] * du3;
      rx += w * Math.cos(ph);
      ix += w * Math.sin(ph);
    }
    let ry = 0, iy = 0;
    for (let b = 0; b < subY; b++) {
      const env = Math.exp(-twoPi2 * varY1D[b] * dv2);
      const w = gyNorm1D[b] * env;
      const ph = twoPi * cy1D[b] * dv - c3 * mu3Y1D[b] * dv3;
      ry += w * Math.cos(ph);
      iy += w * Math.sin(ph);
    }
    return { re: rx * ry - ix * iy, im: rx * iy + ix * ry };
  }
  // Subarray Centroid Sum (SCS)
  const { saX, saY, saNormGain, numSubarrays } = arrayModel;
  const twoPi = 2.0 * Math.PI;
  let re = 0.0;
  let im = 0.0;
  for (let m = 0; m < numSubarrays; m++) {
    const phase = twoPi * (saX[m] * du + saY[m] * dv);
    const g = saNormGain[m];
    re += g * Math.cos(phase);
    im += g * Math.sin(phase);
  }
  return { re, im };
}

/**
 * Allocate reusable workspace buffers for fast zero-GC solver iterations.
 */
export function createEvalWorkspace(K, beams) {
  const ws = {
    K,
    bRe: new Float64Array(K),
    bIm: new Float64Array(K),
    duRe: new Float64Array(K),
    duIm: new Float64Array(K),
    dvRe: new Float64Array(K),
    dvIm: new Float64Array(K)
  };
  if (beams.separable) {
    ws.fuRe = new Float64Array(beams.nu);
    ws.fuIm = new Float64Array(beams.nu);
    ws.dfuRe = new Float64Array(beams.nu);
    ws.dfuIm = new Float64Array(beams.nu);
    ws.fvRe = new Float64Array(beams.nv);
    ws.fvIm = new Float64Array(beams.nv);
    ws.dfvRe = new Float64Array(beams.nv);
    ws.dfvIm = new Float64Array(beams.nv);
  }
  return ws;
}

/**
 * Evaluate all K beams and their analytical partial derivatives (db/du, db/dv) at (u, v).
 * Automatically uses the exact separable fast path when beams.separable === true.
 */
export function evalBeamsAndDerivs(u, v, beams, modelType, arrayModel, ws = null, needDerivs = true) {
  const K = beams.count;
  const out = ws || createEvalWorkspace(K, beams);
  const { bRe, bIm, duRe, duIm, dvRe, dvIm } = out;

  if (beams.separable) {
    const { nu, nv, uAxis, vAxis } = beams;
    const { fuRe, fuIm, dfuRe, dfuIm, fvRe, fvIm, dfvRe, dfvIm } = out;

    if (modelType === 'sinc') {
      const Lx = arrayModel.Lx;
      const Ly = arrayModel.Ly;
      for (let p = 0; p < nu; p++) {
        const [val, der] = sincAndDeriv(Lx * (u - uAxis[p]));
        fuRe[p] = val;
        dfuRe[p] = Lx * der;
      }
      for (let q = 0; q < nv; q++) {
        const [val, der] = sincAndDeriv(Ly * (v - vAxis[q]));
        fvRe[q] = val;
        dfvRe[q] = Ly * der;
      }
      let idx = 0;
      for (let q = 0; q < nv; q++) {
        const fvq = fvRe[q];
        const dfvq = dfvRe[q];
        for (let p = 0; p < nu; p++) {
          const fup = fuRe[p];
          bRe[idx] = fup * fvq;
          bIm[idx] = 0.0;
          if (needDerivs) {
            duRe[idx] = dfuRe[p] * fvq;
            duIm[idx] = 0.0;
            dvRe[idx] = fup * dfvq;
            dvIm[idx] = 0.0;
          }
          idx++;
        }
      }
      return out;
    }

    // Separable exact SCS, SCS-2 (C3), or exact_elem: b(u,v) = F_x(u - u_p) * F_y(v - v_q)
    const isExact = modelType === 'exact_elem' || modelType === 'exactElem';
    const isScs2 = modelType === 'scs2';
    const xPos = isExact ? arrayModel.elemXPos : arrayModel.cx1D;
    const yPos = isExact ? arrayModel.elemYPos : arrayModel.cy1D;
    const xW = isExact ? arrayModel.wxNorm : arrayModel.gxNorm1D;
    const yW = isExact ? arrayModel.wyNorm : arrayModel.gyNorm1D;
    const xVar = arrayModel.varX1D;
    const yVar = arrayModel.varY1D;
    const xMu3 = arrayModel.mu3X1D;
    const yMu3 = arrayModel.mu3Y1D;
    const nX = isExact ? arrayModel.elemX : arrayModel.subX;
    const nY = isExact ? arrayModel.elemY : arrayModel.subY;
    const twoPi = 2.0 * Math.PI;
    const twoPi2 = 2.0 * Math.PI * Math.PI;
    const fourPi2 = 4.0 * Math.PI * Math.PI;
    const fourPi3 = 4.0 * Math.PI * Math.PI * Math.PI;
    const c3 = fourPi3 / 3.0;
    for (let p = 0; p < nu; p++) {
      const du = u - uAxis[p];
      const du2 = du * du;
      const du3 = du2 * du;
      let re = 0, im = 0, dre = 0, dim = 0;
      for (let a = 0; a < nX; a++) {
        const x = xPos[a];
        const g = xW[a];
        if (isScs2) {
          const vx = xVar[a];
          const m3 = xMu3[a];
          const ge = g * Math.exp(-twoPi2 * vx * du2);
          const ph = twoPi * x * du - c3 * m3 * du3;
          const tr = ge * Math.cos(ph);
          const ti = ge * Math.sin(ph);
          re += tr;
          im += ti;
          if (needDerivs) {
            const dA = -fourPi2 * vx * du;
            const dPh = twoPi * x - fourPi3 * m3 * du2;
            dre += dA * tr - dPh * ti;
            dim += dA * ti + dPh * tr;
          }
        } else {
          const ph = twoPi * x * du;
          const c = Math.cos(ph);
          const s = Math.sin(ph);
          re += g * c;
          im += g * s;
          if (needDerivs) {
            const w = twoPi * x * g;
            dre -= w * s;
            dim += w * c;
          }
        }
      }
      fuRe[p] = re;
      fuIm[p] = im;
      dfuRe[p] = dre;
      dfuIm[p] = dim;
    }

    for (let q = 0; q < nv; q++) {
      const dv = v - vAxis[q];
      const dv2 = dv * dv;
      const dv3 = dv2 * dv;
      let re = 0, im = 0, dre = 0, dim = 0;
      for (let b = 0; b < nY; b++) {
        const y = yPos[b];
        const g = yW[b];
        if (isScs2) {
          const vy = yVar[b];
          const m3 = yMu3[b];
          const ge = g * Math.exp(-twoPi2 * vy * dv2);
          const ph = twoPi * y * dv - c3 * m3 * dv3;
          const tr = ge * Math.cos(ph);
          const ti = ge * Math.sin(ph);
          re += tr;
          im += ti;
          if (needDerivs) {
            const dA = -fourPi2 * vy * dv;
            const dPh = twoPi * y - fourPi3 * m3 * dv2;
            dre += dA * tr - dPh * ti;
            dim += dA * ti + dPh * tr;
          }
        } else {
          const ph = twoPi * y * dv;
          const c = Math.cos(ph);
          const s = Math.sin(ph);
          re += g * c;
          im += g * s;
          if (needDerivs) {
            const w = twoPi * y * g;
            dre -= w * s;
            dim += w * c;
          }
        }
      }
      fvRe[q] = re;
      fvIm[q] = im;
      dfvRe[q] = dre;
      dfvIm[q] = dim;
    }

    let idx = 0;
    for (let q = 0; q < nv; q++) {
      const yr = fvRe[q], yi = fvIm[q];
      const dyr = dfvRe[q], dyi = dfvIm[q];
      for (let p = 0; p < nu; p++) {
        const xr = fuRe[p], xi = fuIm[p];
        bRe[idx] = xr * yr - xi * yi;
        bIm[idx] = xr * yi + xi * yr;
        if (needDerivs) {
          const dxr = dfuRe[p], dxi = dfuIm[p];
          duRe[idx] = dxr * yr - dxi * yi;
          duIm[idx] = dxr * yi + dxi * yr;
          dvRe[idx] = xr * dyr - xi * dyi;
          dvIm[idx] = xr * dyi + xi * dyr;
        }
        idx++;
      }
    }
    return out;
  }

  // Non-separable general path (e.g., 10-beam ring, 64-beam concentric rings)
  const bu = beams.u;
  const bv = beams.v;
  if (modelType === 'sinc') {
    const Lx = arrayModel.Lx;
    const Ly = arrayModel.Ly;
    for (let k = 0; k < K; k++) {
      const [su, dsu] = sincAndDeriv(Lx * (u - bu[k]));
      const [sv, dsv] = sincAndDeriv(Ly * (v - bv[k]));
      bRe[k] = su * sv;
      bIm[k] = 0.0;
      if (needDerivs) {
        duRe[k] = Lx * dsu * sv;
        duIm[k] = 0.0;
        dvRe[k] = Ly * su * dsv;
        dvIm[k] = 0.0;
      }
    }
    return out;
  }

  if (modelType === 'exact_elem' || modelType === 'exactElem') {
    const { elemX, elemY, elemXPos, elemYPos, wxNorm, wyNorm } = arrayModel;
    const twoPi = 2.0 * Math.PI;
    for (let k = 0; k < K; k++) {
      const du = u - bu[k];
      const dv = v - bv[k];
      let xr = 0, xi = 0, dxr = 0, dxi = 0;
      for (let i = 0; i < elemX; i++) {
        const x = elemXPos[i];
        const w = wxNorm[i];
        const ph = twoPi * x * du;
        const c = Math.cos(ph);
        const s = Math.sin(ph);
        xr += w * c;
        xi += w * s;
        if (needDerivs) {
          const g = twoPi * x * w;
          dxr -= g * s;
          dxi += g * c;
        }
      }
      let yr = 0, yi = 0, dyr = 0, dyi = 0;
      for (let j = 0; j < elemY; j++) {
        const y = elemYPos[j];
        const w = wyNorm[j];
        const ph = twoPi * y * dv;
        const c = Math.cos(ph);
        const s = Math.sin(ph);
        yr += w * c;
        yi += w * s;
        if (needDerivs) {
          const g = twoPi * y * w;
          dyr -= g * s;
          dyi += g * c;
        }
      }
      bRe[k] = xr * yr - xi * yi;
      bIm[k] = xr * yi + xi * yr;
      if (needDerivs) {
        duRe[k] = dxr * yr - dxi * yi;
        duIm[k] = dxr * yi + dxi * yr;
        dvRe[k] = xr * dyr - xi * dyi;
        dvIm[k] = xr * dyi + xi * dyr;
      }
    }
    return out;
  }

  if (modelType === 'scs2') {
    const { cx1D, cy1D, varX1D, varY1D, mu3X1D, mu3Y1D, gxNorm1D, gyNorm1D, subX, subY } = arrayModel;
    const twoPi = 2.0 * Math.PI;
    const twoPi2 = 2.0 * Math.PI * Math.PI;
    const fourPi2 = 4.0 * Math.PI * Math.PI;
    const fourPi3 = 4.0 * Math.PI * Math.PI * Math.PI;
    const c3 = fourPi3 / 3.0;
    for (let k = 0; k < K; k++) {
      const du = u - bu[k];
      const dv = v - bv[k];
      const du2 = du * du, du3 = du2 * du;
      const dv2 = dv * dv, dv3 = dv2 * dv;
      let xr = 0, xi = 0, dxr = 0, dxi = 0;
      for (let a = 0; a < subX; a++) {
        const x = cx1D[a];
        const g = gxNorm1D[a];
        const vx = varX1D[a];
        const m3 = mu3X1D[a];
        const ge = g * Math.exp(-twoPi2 * vx * du2);
        const ph = twoPi * x * du - c3 * m3 * du3;
        const tr = ge * Math.cos(ph);
        const ti = ge * Math.sin(ph);
        xr += tr;
        xi += ti;
        if (needDerivs) {
          const dA = -fourPi2 * vx * du;
          const dPh = twoPi * x - fourPi3 * m3 * du2;
          dxr += dA * tr - dPh * ti;
          dxi += dA * ti + dPh * tr;
        }
      }
      let yr = 0, yi = 0, dyr = 0, dyi = 0;
      for (let b = 0; b < subY; b++) {
        const y = cy1D[b];
        const g = gyNorm1D[b];
        const vy = varY1D[b];
        const m3 = mu3Y1D[b];
        const ge = g * Math.exp(-twoPi2 * vy * dv2);
        const ph = twoPi * y * dv - c3 * m3 * dv3;
        const tr = ge * Math.cos(ph);
        const ti = ge * Math.sin(ph);
        yr += tr;
        yi += ti;
        if (needDerivs) {
          const dA = -fourPi2 * vy * dv;
          const dPh = twoPi * y - fourPi3 * m3 * dv2;
          dyr += dA * tr - dPh * ti;
          dyi += dA * ti + dPh * tr;
        }
      }
      bRe[k] = xr * yr - xi * yi;
      bIm[k] = xr * yi + xi * yr;
      if (needDerivs) {
        duRe[k] = dxr * yr - dxi * yi;
        duIm[k] = dxr * yi + dxi * yr;
        dvRe[k] = xr * dyr - xi * dyi;
        dvIm[k] = xr * dyi + xi * dyr;
      }
    }
    return out;
  }

  if (modelType === 'exactElem') {
    const { elemX, elemY, wx, wy } = arrayModel;
    const twoPi = 2.0 * Math.PI;
    let gx = 0;
    for (let i = 0; i < elemX; i++) gx += wx[i];
    let gy = 0;
    for (let j = 0; j < elemY; j++) gy += wy[j];
    const invGx = 1.0 / gx;
    const invGy = 1.0 / gy;

    for (let k = 0; k < K; k++) {
      const du = u - bu[k];
      const dv = v - bv[k];
      let rx = 0, ix = 0, drx = 0, dix = 0;
      for (let i = 0; i < elemX; i++) {
        const w = wx[i] * invGx;
        const x = (i - (elemX - 1) / 2) * ELEM_SPACING_LAMBDA;
        const ph = twoPi * x * du;
        const c = Math.cos(ph), s = Math.sin(ph);
        rx += w * c;
        ix += w * s;
        if (needDerivs) {
          const f = twoPi * x * w;
          drx -= f * s;
          dix += f * c;
        }
      }
      let ry = 0, iy = 0, dry = 0, diy = 0;
      for (let j = 0; j < elemY; j++) {
        const w = wy[j] * invGy;
        const y = (j - (elemY - 1) / 2) * ELEM_SPACING_LAMBDA;
        const ph = twoPi * y * dv;
        const c = Math.cos(ph), s = Math.sin(ph);
        ry += w * c;
        iy += w * s;
        if (needDerivs) {
          const f = twoPi * y * w;
          dry -= f * s;
          diy += f * c;
        }
      }
      bRe[k] = rx * ry - ix * iy;
      bIm[k] = rx * iy + ix * ry;
      if (needDerivs) {
        duRe[k] = drx * ry - dix * iy;
        duIm[k] = drx * iy + dix * ry;
        dvRe[k] = rx * dry - ix * diy;
        dvIm[k] = rx * diy + ix * dry;
      }
    }
    return out;
  }

  // General SCS path
  const { saX, saY, saNormGain, numSubarrays } = arrayModel;
  const twoPi = 2.0 * Math.PI;
  for (let k = 0; k < K; k++) {
    const du = u - bu[k];
    const dv = v - bv[k];
    let re = 0, im = 0, ur = 0, ui = 0, vr = 0, vi = 0;
    for (let m = 0; m < numSubarrays; m++) {
      const x = saX[m];
      const y = saY[m];
      const g = saNormGain[m];
      const ph = twoPi * (x * du + y * dv);
      const c = Math.cos(ph);
      const s = Math.sin(ph);
      const gc = g * c;
      const gs = g * s;
      re += gc;
      im += gs;
      if (needDerivs) {
        const wx = twoPi * x;
        const wy = twoPi * y;
        ur -= wx * gs;
        ui += wx * gc;
        vr -= wy * gs;
        vi += wy * gc;
      }
    }
    bRe[k] = re;
    bIm[k] = im;
    if (needDerivs) {
      duRe[k] = ur;
      duIm[k] = ui;
      dvRe[k] = vr;
      dvIm[k] = vi;
    }
  }
  return out;
}

// ============================================================================
// Synthetic Measurement Generation
// ============================================================================
export function simulateMeasurement(uTrue, vTrue, snrDb, beams, truthModelType, arrayModel, rng, ws = null) {
  const K = beams.count;
  const evalOut = evalBeamsAndDerivs(uTrue, vTrue, beams, truthModelType, arrayModel, ws, false);
  const snrLin = Math.pow(10, snrDb / 10.0);
  const amp = Math.sqrt(snrLin);
  const phi0 = 2.0 * Math.PI * rng.uniform();
  const alphaRe = amp * Math.cos(phi0);
  const alphaIm = amp * Math.sin(phi0);

  const yRe = new Float64Array(K);
  const yIm = new Float64Array(K);
  const noiseStd = Math.SQRT1_2; // Var(Re) = Var(Im) = 0.5 => E[|n|^2] = 1

  const { bRe, bIm } = evalOut;
  let sigPow = 0;
  for (let k = 0; k < K; k++) {
    const sRe = alphaRe * bRe[k] - alphaIm * bIm[k];
    const sIm = alphaRe * bIm[k] + alphaIm * bRe[k];
    sigPow += sRe * sRe + sIm * sIm;
    yRe[k] = sRe + noiseStd * rng.gaussian();
    yIm[k] = sIm + noiseStd * rng.gaussian();
  }

  return {
    yRe,
    yIm,
    alphaRe,
    alphaIm,
    effectiveMultiBeamSnrDb: 10.0 * Math.log10(Math.max(sigPow, 1e-15))
  };
}

// ============================================================================
// Variable-Projection Levenberg-Marquardt ML/NLLS Solver
// ============================================================================
function computeVarProjStats(yRe, yIm, evalOut, needHessian = true) {
  const K = evalOut.K;
  const { bRe, bIm, duRe, duIm, dvRe, dvIm } = evalOut;

  let bb = 0;
  let byRe = 0, byIm = 0;
  let yy = 0;

  for (let k = 0; k < K; k++) {
    const br = bRe[k], bi = bIm[k];
    const yr = yRe[k], yi = yIm[k];
    bb += br * br + bi * bi;
    yy += yr * yr + yi * yi;
    // b^H y = (br - j bi)(yr + j yi) = (br yr + bi yi) + j(br yi - bi yr)
    byRe += br * yr + bi * yi;
    byIm += br * yi - bi * yr;
  }

  if (bb < 1e-18) {
    return { cost: yy, alphaRe: 0, alphaIm: 0, bb: 0, gu: 0, gv: 0, huu: 1, huv: 0, hvv: 1 };
  }

  const invBB = 1.0 / bb;
  const alphaRe = byRe * invBB;
  const alphaIm = byIm * invBB;
  const alphaSq = alphaRe * alphaRe + alphaIm * alphaIm;

  // Direct residual norm squared (avoids catastrophic cancellation near zero residual)
  let cost = 0.0;
  for (let k = 0; k < K; k++) {
    const br = bRe[k], bi = bIm[k];
    const rr = yRe[k] - (alphaRe * br - alphaIm * bi);
    const ri = yIm[k] - (alphaRe * bi + alphaIm * br);
    cost += rr * rr + ri * ri;
  }

  if (!needHessian) {
    return { cost, alphaRe, alphaIm, bb };
  }

  // Inner products for exact Golub-Pereyra Variable-Projection Jacobian
  let duBRe = 0, duBIm = 0;
  let dvBRe = 0, dvBIm = 0;
  let duRRe = 0, duRIm = 0;
  let dvRRe = 0, dvRIm = 0;
  let duDu = 0, dvDv = 0, duDvRe = 0, duDvIm = 0;

  for (let k = 0; k < K; k++) {
    const br = bRe[k], bi = bIm[k];
    const rr = yRe[k] - (alphaRe * br - alphaIm * bi);
    const ri = yIm[k] - (alphaRe * bi + alphaIm * br);
    const dur = duRe[k], dui = duIm[k];
    const dvr = dvRe[k], dvi = dvIm[k];

    // d_i^H b
    duBRe += dur * br + dui * bi;
    duBIm += dur * bi - dui * br;
    dvBRe += dvr * br + dvi * bi;
    dvBIm += dvr * bi - dvi * br;

    // d_i^H r
    duRRe += dur * rr + dui * ri;
    duRIm += dur * ri - dui * rr;
    dvRRe += dvr * rr + dvi * ri;
    dvRIm += dvr * ri - dvi * rr;

    // d_i^H d_j
    duDu += dur * dur + dui * dui;
    dvDv += dvr * dvr + dvi * dvi;
    duDvRe += dur * dvr + dui * dvi;
    duDvIm += dur * dvi - dui * dvr;
  }

  // Gradient of 0.5 * ||r||^2: g_i = Re( (dr/dtheta_i)^H r ) = -Re( alpha^* (d_i^H r) )
  // alpha^* * z = (aRe - j aIm)(zRe + j zIm) => Re = aRe zRe + aIm zIm
  const gu = -(alphaRe * duRRe + alphaIm * duRIm);
  const gv = -(alphaRe * dvRRe + alphaIm * dvRIm);

  // p_i^H p_j = d_i^H d_j - (d_i^H b)(b^H d_j) / bb
  // Note: (b^H d_j) = (d_j^H b)^*
  const puu = duDu - (duBRe * duBRe + duBIm * duBIm) * invBB;
  const pvv = dvDv - (dvBRe * dvBRe + dvBIm * dvBIm) * invBB;
  const puv = duDvRe - (duBRe * dvBRe + duBIm * dvBIm) * invBB;

  // q_i = (d_i^H r) / bb => bb * Re(q_i^* q_j) = Re((d_i^H r)^* (d_j^H r)) / bb
  const quu = (duRRe * duRRe + duRIm * duRIm) * invBB;
  const qvv = (dvRRe * dvRRe + dvRIm * dvRIm) * invBB;
  const quv = (duRRe * dvRRe + duRIm * dvRIm) * invBB;

  const huu = Math.max(alphaSq * puu + quu, 1e-18);
  const hvv = Math.max(alphaSq * pvv + qvv, 1e-18);
  const huv = alphaSq * puv + quv;

  return { cost, alphaRe, alphaIm, bb, gu, gv, huu, huv, hvv };
}

export function getInitialGuess(yRe, yIm, beams, initMode = 'boresight', customInit = null) {
  if (initMode === 'boresight') {
    return { u0: 0.0, v0: 0.0 };
  }
  if (initMode === 'custom' && customInit) {
    return { u0: customInit.u0, v0: customInit.v0 };
  }
  // Max-power beam center
  let bestK = 0;
  let bestPow = -1;
  for (let k = 0; k < beams.count; k++) {
    const p = yRe[k] * yRe[k] + yIm[k] * yIm[k];
    if (p > bestPow) {
      bestPow = p;
      bestK = k;
    }
  }
  return { u0: beams.u[bestK], v0: beams.v[bestK] };
}

export function solveAoA_ML_LM(yRe, yIm, beams, solverModelType, arrayModel, options = {}) {
  const maxSteps = Math.min(options.maxSteps ?? 200, 200);
  const tolStep = options.tolStep ?? 1e-11;
  const tolGrad = options.tolGrad ?? 1e-12;
  const recordTrajectory = options.recordTrajectory ?? false;
  const ws = options.ws || createEvalWorkspace(beams.count, beams);

  const { u0, v0 } = getInitialGuess(yRe, yIm, beams, options.initMode || 'boresight', options.customInit);

  const maxBoundU = 2.5 * arrayModel.ptnbwU;
  const maxBoundV = 2.5 * arrayModel.ptnbwV;
  const maxStepU = 0.5 * arrayModel.ptnbwU;
  const maxStepV = 0.5 * arrayModel.ptnbwV;

  let u = u0;
  let v = v0;
  let lambda = 1e-3;

  evalBeamsAndDerivs(u, v, beams, solverModelType, arrayModel, ws, true);
  let stats = computeVarProjStats(yRe, yIm, ws, true);

  const trajectory = recordTrajectory
    ? [{ step: 0, u, v, cost: stats.cost, residualNorm: Math.sqrt(stats.cost), lambda }]
    : null;

  let converged = false;
  let stepsUsed = 0;

  for (let step = 1; step <= maxSteps; step++) {
    stepsUsed = step;

    const gradNorm = Math.hypot(stats.gu, stats.gv);
    if (gradNorm < tolGrad) {
      converged = true;
      break;
    }

    // Solve damped 2x2 LM system: (H + lambda * diag(H)) * delta = -g
    let accepted = false;
    let uNew = u;
    let vNew = v;
    let du = 0;
    let dv = 0;

    for (let trial = 0; trial < 12; trial++) {
      const d00 = stats.huu * (1.0 + lambda) + 1e-15;
      const d11 = stats.hvv * (1.0 + lambda) + 1e-15;
      const d01 = stats.huv;
      const det = d00 * d11 - d01 * d01;

      if (det <= 1e-30) {
        lambda *= 10.0;
        continue;
      }

      du = (-stats.gu * d11 + stats.gv * d01) / det;
      dv = (-stats.gv * d00 + stats.gu * d01) / det;

      // Trust-region step clamp
      const scale = Math.max(1.0, Math.abs(du) / maxStepU, Math.abs(dv) / maxStepV);
      du /= scale;
      dv /= scale;

      uNew = Math.max(-maxBoundU, Math.min(maxBoundU, u + du));
      vNew = Math.max(-maxBoundV, Math.min(maxBoundV, v + dv));

      evalBeamsAndDerivs(uNew, vNew, beams, solverModelType, arrayModel, ws, false);
      const cand = computeVarProjStats(yRe, yIm, ws, false);

      if (cand.cost < stats.cost) {
        u = uNew;
        v = vNew;
        lambda = Math.max(lambda * 0.3, 1e-9);
        evalBeamsAndDerivs(u, v, beams, solverModelType, arrayModel, ws, true);
        stats = computeVarProjStats(yRe, yIm, ws, true);
        accepted = true;
        break;
      } else {
        lambda = Math.min(lambda * 5.0, 1e12);
      }
    }

    if (recordTrajectory) {
      trajectory.push({
        step,
        u,
        v,
        cost: stats.cost,
        residualNorm: Math.sqrt(stats.cost),
        lambda
      });
    }

    if (!accepted) {
      converged = true;
      break;
    }

    const stepNorm = Math.hypot(du / arrayModel.ptnbwU, dv / arrayModel.ptnbwV);
    if (stepNorm < tolStep) {
      converged = true;
      break;
    }
  }

  return {
    uHat: u,
    vHat: v,
    uInit: u0,
    vInit: v0,
    alphaRe: stats.alphaRe,
    alphaIm: stats.alphaIm,
    cost: stats.cost,
    residualNorm: Math.sqrt(stats.cost),
    stepsUsed,
    converged,
    trajectory
  };
}

// ============================================================================
// Exact Profiled Cramér-Rao Lower Bound (CRLB)
// ============================================================================
export function computeCRLB(u, v, snrDb, beams, modelType, arrayModel, ws = null) {
  const evalOut = evalBeamsAndDerivs(u, v, beams, modelType, arrayModel, ws, true);
  const K = evalOut.K;
  const { bRe, bIm, duRe, duIm, dvRe, dvIm } = evalOut;

  let bb = 0;
  let duBRe = 0, duBIm = 0;
  let dvBRe = 0, dvBIm = 0;
  let duDu = 0, dvDv = 0, duDvRe = 0;

  for (let k = 0; k < K; k++) {
    const br = bRe[k], bi = bIm[k];
    const dur = duRe[k], dui = duIm[k];
    const dvr = dvRe[k], dvi = dvIm[k];
    bb += br * br + bi * bi;
    duBRe += dur * br + dui * bi;
    duBIm += dur * bi - dui * br;
    dvBRe += dvr * br + dvi * bi;
    dvBIm += dvr * bi - dvi * br;
    duDu += dur * dur + dui * dui;
    dvDv += dvr * dvr + dvi * dvi;
    duDvRe += dur * dvr + dui * dvi;
  }

  if (bb < 1e-18) {
    return { sigmaU: NaN, sigmaV: NaN, rsse: NaN };
  }

  const invBB = 1.0 / bb;
  const puu = duDu - (duBRe * duBRe + duBIm * duBIm) * invBB;
  const pvv = dvDv - (dvBRe * dvBRe + dvBIm * dvBIm) * invBB;
  const puv = duDvRe - (duBRe * dvBRe + duBIm * dvBIm) * invBB;

  const snrLin = Math.pow(10, snrDb / 10.0);
  // F = 2 * |alpha|^2 * Re(D^H P_b^perp D) for CN(0, I) noise
  const Fuu = 2.0 * snrLin * puu;
  const Fvv = 2.0 * snrLin * pvv;
  const Fuv = 2.0 * snrLin * puv;
  const det = Fuu * Fvv - Fuv * Fuv;

  if (det <= 1e-30) {
    return { sigmaU: NaN, sigmaV: NaN, rsse: NaN };
  }

  const varU = Fvv / det;
  const varV = Fuu / det;
  return {
    sigmaU: Math.sqrt(Math.max(0, varU)),
    sigmaV: Math.sqrt(Math.max(0, varV)),
    rsse: Math.sqrt(Math.max(0, varU + varV))
  };
}

// ============================================================================
// Uniform UV Grid Sweep (Fixed SNR, [-0.9, 0.9] * PTNBW = 0.9 * NNBW)
// ============================================================================
export function runUvGridSweep(params, onProgress = null) {
  const {
    arrayModel,
    beams,
    truthModelType,
    solverModelType,
    snrDb,
    gridN = 11,
    mcTrials = 25,
    initMode = 'maxBeam',
    seed = 42
  } = params;

  const rng = createRng(seed);
  const ws = createEvalWorkspace(beams.count, beams);
  const totalPts = gridN * gridN;

  const targetU = new Float64Array(totalPts);
  const targetV = new Float64Array(totalPts);
  const targetUNorm = new Float64Array(totalPts);
  const targetVNorm = new Float64Array(totalPts);
  const rmseU = new Float64Array(totalPts);
  const rmseV = new Float64Array(totalPts);
  const rsse = new Float64Array(totalPts);
  const biasU = new Float64Array(totalPts);
  const biasV = new Float64Array(totalPts);
  const biasMag = new Float64Array(totalPts);
  const stdU = new Float64Array(totalPts);
  const stdV = new Float64Array(totalPts);
  const stdTot = new Float64Array(totalPts);
  const crlbRsse = new Float64Array(totalPts);

  let sumRmseU = 0;
  let sumRmseV = 0;
  let sumRsse = 0;
  let sumBiasMag = 0;
  let sumStdTot = 0;
  let sumCrlbU = 0;
  let sumCrlbV = 0;
  let sumCrlbRsse = 0;

  let idx = 0;
  for (let j = 0; j < gridN; j++) {
    const vNorm = gridN > 1 ? -0.9 + (1.8 * j) / (gridN - 1) : 0.0;
    const vt = vNorm * arrayModel.ptnbwV;
    for (let i = 0; i < gridN; i++) {
      const uNorm = gridN > 1 ? -0.9 + (1.8 * i) / (gridN - 1) : 0.0;
      const ut = uNorm * arrayModel.ptnbwU;

      let errU = 0;
      let errV = 0;
      let errU2 = 0;
      let errV2 = 0;
      for (let t = 0; t < mcTrials; t++) {
        const sim = simulateMeasurement(ut, vt, snrDb, beams, truthModelType, arrayModel, rng, ws);
        const sol = solveAoA_ML_LM(sim.yRe, sim.yIm, beams, solverModelType, arrayModel, {
          maxSteps: 200,
          initMode,
          ws
        });
        const du = sol.uHat - ut;
        const dv = sol.vHat - vt;
        errU += du;
        errV += dv;
        errU2 += du * du;
        errV2 += dv * dv;
      }

      const bu = errU / mcTrials;
      const bv = errV / mcTrials;
      const mseU = errU2 / mcTrials;
      const mseV = errV2 / mcTrials;
      const ru = Math.sqrt(mseU);
      const rv = Math.sqrt(mseV);
      const rTot = Math.sqrt(mseU + mseV);
      const bMag = Math.hypot(bu, bv);
      const varU = Math.max(0.0, mseU - bu * bu);
      const varV = Math.max(0.0, mseV - bv * bv);
      const sU = Math.sqrt(varU);
      const sV = Math.sqrt(varV);
      const sTot = Math.sqrt(varU + varV);
      const crlb = computeCRLB(ut, vt, snrDb, beams, truthModelType, arrayModel, ws);

      targetU[idx] = ut;
      targetV[idx] = vt;
      targetUNorm[idx] = uNorm;
      targetVNorm[idx] = vNorm;
      rmseU[idx] = ru;
      rmseV[idx] = rv;
      rsse[idx] = rTot;
      biasU[idx] = bu;
      biasV[idx] = bv;
      biasMag[idx] = bMag;
      stdU[idx] = sU;
      stdV[idx] = sV;
      stdTot[idx] = sTot;
      crlbRsse[idx] = crlb.rsse;

      sumRmseU += ru;
      sumRmseV += rv;
      sumRsse += rTot;
      sumBiasMag += bMag;
      sumStdTot += sTot;
      if (Number.isFinite(crlb.sigmaU)) sumCrlbU += crlb.sigmaU;
      if (Number.isFinite(crlb.sigmaV)) sumCrlbV += crlb.sigmaV;
      if (Number.isFinite(crlb.rsse)) sumCrlbRsse += crlb.rsse;

      idx++;
    }
    if (onProgress) {
      onProgress((j + 1) / gridN);
    }
  }

  return {
    gridN,
    mcTrials,
    snrDb,
    targetU: Array.from(targetU),
    targetV: Array.from(targetV),
    targetUNorm: Array.from(targetUNorm),
    targetVNorm: Array.from(targetVNorm),
    rmseU: Array.from(rmseU),
    rmseV: Array.from(rmseV),
    rsse: Array.from(rsse),
    biasU: Array.from(biasU),
    biasV: Array.from(biasV),
    biasMag: Array.from(biasMag),
    stdU: Array.from(stdU),
    stdV: Array.from(stdV),
    stdTot: Array.from(stdTot),
    crlbRsse: Array.from(crlbRsse),
    avgRmseU: sumRmseU / totalPts,
    avgRmseV: sumRmseV / totalPts,
    avgRsse: sumRsse / totalPts,
    avgBiasMag: sumBiasMag / totalPts,
    avgStdTot: sumStdTot / totalPts,
    avgCrlbU: sumCrlbU / totalPts,
    avgCrlbV: sumCrlbV / totalPts,
    avgCrlbRsse: sumCrlbRsse / totalPts
  };
}

// ============================================================================
// Performance / Error Model Sweep: SNR [0, 40] dB vs. Grid-Averaged RMSEs
// ============================================================================
export function runSnrSweep(params, onProgress = null) {
  const {
    arrayModel,
    beams,
    truthModelType,
    solverModelType,
    snrMin = 0,
    snrMax = 40,
    snrStep = 4,
    gridN = 7,
    mcTrials = 12,
    initMode = 'maxBeam',
    seed = 1001
  } = params;

  const snrList = [];
  for (let s = snrMin; s <= snrMax + 1e-9; s += snrStep) {
    snrList.push(Number(s.toFixed(2)));
  }

  const avgRmseU = [];
  const avgRmseV = [];
  const avgRsse = [];
  const avgCrlbU = [];
  const avgCrlbV = [];
  const avgCrlbRsse = [];

  for (let k = 0; k < snrList.length; k++) {
    const snrDb = snrList[k];
    const res = runUvGridSweep({
      arrayModel,
      beams,
      truthModelType,
      solverModelType,
      snrDb,
      gridN,
      mcTrials,
      initMode,
      seed: seed + k * 97
    });
    avgRmseU.push(res.avgRmseU);
    avgRmseV.push(res.avgRmseV);
    avgRsse.push(res.avgRsse);
    avgCrlbU.push(res.avgCrlbU);
    avgCrlbV.push(res.avgCrlbV);
    avgCrlbRsse.push(res.avgCrlbRsse);

    if (onProgress) {
      onProgress((k + 1) / snrList.length);
    }
  }

  return {
    snrList,
    avgRmseU,
    avgRmseV,
    avgRsse,
    avgCrlbU,
    avgCrlbV,
    avgCrlbRsse
  };
}

// ============================================================================
// Beam Model 1D UV Cuts (U-cut at v=0, V-cut at u=0)
// ============================================================================
export function computeBeamCuts(arrayModel, numPoints = 401, spanPtnbw = 3.0) {
  const uNorm = new Array(numPoints);
  const vNorm = new Array(numPoints);
  const uRaw = new Array(numPoints);
  const vRaw = new Array(numPoints);
  const sincUDb = new Array(numPoints);
  const scsUDb = new Array(numPoints);
  const scs2UDb = new Array(numPoints);
  const exactUDb = new Array(numPoints);
  const sincVDb = new Array(numPoints);
  const scsVDb = new Array(numPoints);
  const scs2VDb = new Array(numPoints);
  const exactVDb = new Array(numPoints);

  const floorDb = -55;

  for (let i = 0; i < numPoints; i++) {
    const frac = -spanPtnbw + (2.0 * spanPtnbw * i) / (numPoints - 1);
    const u = frac * arrayModel.ptnbwU;
    const v = frac * arrayModel.ptnbwV;
    uNorm[i] = frac;
    vNorm[i] = frac;
    uRaw[i] = u;
    vRaw[i] = v;

    const su = evalSingleBeam(u, 0, 'sinc', arrayModel);
    const cu = evalSingleBeam(u, 0, 'scs', arrayModel);
    const c2u = evalSingleBeam(u, 0, 'scs2', arrayModel);
    const eu = evalSingleBeam(u, 0, 'exact_elem', arrayModel);
    const sv = evalSingleBeam(0, v, 'sinc', arrayModel);
    const cv = evalSingleBeam(0, v, 'scs', arrayModel);
    const c2v = evalSingleBeam(0, v, 'scs2', arrayModel);
    const ev = evalSingleBeam(0, v, 'exact_elem', arrayModel);

    const toDb = (c) => {
      const p = c.re * c.re + c.im * c.im;
      return Math.max(floorDb, 10.0 * Math.log10(Math.max(p, 1e-12)));
    };

    sincUDb[i] = toDb(su);
    scsUDb[i] = toDb(cu);
    scs2UDb[i] = toDb(c2u);
    exactUDb[i] = toDb(eu);
    sincVDb[i] = toDb(sv);
    scsVDb[i] = toDb(cv);
    scs2VDb[i] = toDb(c2v);
    exactVDb[i] = toDb(ev);
  }

  return { uNorm, vNorm, uRaw, vRaw, sincUDb, scsUDb, scs2UDb, exactUDb, sincVDb, scsVDb, scs2VDb, exactVDb };
}

// ============================================================================
// 2D Profiled ML Likelihood Surface: L(u, v) = |b(u,v)^H y|^2 / ||b(u,v)||^2
// ============================================================================
export function computeLikelihoodSurface(yRe, yIm, beams, solverModelType, arrayModel, options = {}) {
  const spanPtnbw = options.spanPtnbw ?? 1.35;
  const gridN = options.gridN ?? (beams.count > 100 ? 25 : 51);
  const ws = options.ws || createEvalWorkspace(beams.count, beams);
  const K = beams.count;

  const uNorm = new Array(gridN);
  const vNorm = new Array(gridN);
  for (let i = 0; i < gridN; i++) {
    const frac = -spanPtnbw + (2.0 * spanPtnbw * i) / (gridN - 1);
    uNorm[i] = frac;
    vNorm[i] = frac;
  }

  const rawGrid = new Array(gridN);
  let maxVal = 1e-30;

  for (let j = 0; j < gridN; j++) {
    const v = vNorm[j] * arrayModel.ptnbwV;
    const row = new Float64Array(gridN);
    for (let i = 0; i < gridN; i++) {
      const u = uNorm[i] * arrayModel.ptnbwU;
      evalBeamsAndDerivs(u, v, beams, solverModelType, arrayModel, ws, false);
      const { bRe, bIm } = ws;
      let bb = 0;
      let byRe = 0;
      let byIm = 0;
      for (let k = 0; k < K; k++) {
        const br = bRe[k], bi = bIm[k];
        const yr = yRe[k], yi = yIm[k];
        bb += br * br + bi * bi;
        byRe += br * yr + bi * yi;
        byIm += br * yi - bi * yr;
      }
      const val = bb > 1e-18 ? (byRe * byRe + byIm * byIm) / bb : 0;
      row[i] = val;
      if (val > maxVal) maxVal = val;
    }
    rawGrid[j] = row;
  }

  // Convert to normalized dB relative to surface peak (0 dB at ML maximum)
  const zDb = new Array(gridN);
  const allDb = [];
  for (let j = 0; j < gridN; j++) {
    const row = new Array(gridN);
    for (let i = 0; i < gridN; i++) {
      const ratio = rawGrid[j][i] / maxVal;
      const db = 10.0 * Math.log10(Math.max(ratio, 1e-8));
      row[i] = db;
      if (Number.isFinite(db)) allDb.push(db);
    }
    zDb[j] = row;
  }

  // Robust noise-floor lower bound (15th percentile - 3 dB, clamped to [-35, -10] dB)
  allDb.sort((a, b) => a - b);
  const p15 = allDb[Math.floor(0.15 * (allDb.length - 1))];
  const zMin = Math.max(-35, Math.min(-10, p15 - 3.0));

  return { uNorm, vNorm, zDb, zMin, zMax: 0.0, gridN, spanPtnbw };
}
