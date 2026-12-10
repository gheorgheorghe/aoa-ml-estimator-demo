#!/usr/bin/env node
/**
 * Deterministic Data Manifest Generator for the AoA RF/DSP Engineering Report
 *
 * - Uses INDEPENDENT exact element-level tapered array truth (`exact_elem`, summing all
 *   6,400 / 40,000 / 76,800 elements) so neither 2D Sinc nor SCS is tested on its own
 *   forward model (zero inverse crime).
 * - Compares pointed beam layouts (10 vs 64 vs 100x100) at EQUAL TOTAL COHERENT ENERGY
 *   (SNR_total = 25 dB -> SNR_beam = 25 - 10*log10(K)) so geometry is compared fairly.
 * - Uses 300-run V8 JIT warmup before timing and hashes both engine + generator into receipt.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  buildArrayModel,
  generateBeamLayout,
  simulateMeasurement,
  solveAoA_ML_LM,
  computeLikelihoodSurface,
  computeBeamCuts,
  runUvGridSweep,
  createRng
} from '../src/aoa-engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportDir = path.join(rootDir, 'report');
fs.mkdirSync(reportDir, { recursive: true });

const SEEDS = {
  singleTarget: 202601,
  biasVariance: 4201,
  snrSweep: 5001,
  scaling: 4201, // Shared seed with heroBiasVarianceMaps so 2x2 rows match identically
  initComparison: 8001,
  beamBudget: 9001
};

function round(val, digits = 4) {
  if (!Number.isFinite(val)) return null;
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function reshapeAndScalePct(flat, gridN, ptnbwRef) {
  const z = new Array(gridN);
  for (let j = 0; j < gridN; j++) {
    const row = new Array(gridN);
    for (let i = 0; i < gridN; i++) {
      row[i] = round((flat[j * gridN + i] / ptnbwRef) * 100.0, 3);
    }
    z[j] = row;
  }
  return z;
}

function benchmarkSolveMs(arrayModel, beams, solverModelType, snrDb = 20, warmup = 300, runs = 400) {
  const rng = createRng(1337);
  const sim = simulateMeasurement(0.32 * arrayModel.ptnbwU, -0.24 * arrayModel.ptnbwV, snrDb, beams, 'exact_elem', arrayModel, rng);
  for (let w = 0; w < warmup; w++) {
    solveAoA_ML_LM(sim.yRe, sim.yIm, beams, solverModelType, arrayModel, { maxSteps: 200, initMode: 'boresight' });
  }
  const t0 = performance.now();
  let totalSteps = 0;
  for (let r = 0; r < runs; r++) {
    const sol = solveAoA_ML_LM(sim.yRe, sim.yIm, beams, solverModelType, arrayModel, { maxSteps: 200, initMode: 'boresight' });
    totalSteps += sol.stepsUsed;
  }
  const dt = performance.now() - t0;
  return {
    msPerSolve: round(dt / runs, 4),
    avgSteps: round(totalSteps / runs, 2)
  };
}

const tStart = performance.now();
console.log('Generating deterministic report/metrics.json (independent exact_elem truth)...');

// ============================================================================
// 1. Hero Single-Target Demo: 2x2 T1600 (6,400 elems), Taylor 35 dB, SNR = 20 dB
//    Independent exact element-level truth solved with 2D Sinc vs SCS
// ============================================================================
const heroArray35 = buildArrayModel('2x2', 'taylor35');
const heroArray25 = buildArrayModel('2x2', 'taylor25');
const heroArrayUnif = buildArrayModel('2x2', 'uniform');
const heroRing10 = generateBeamLayout('ring10', heroArray35);
const heroPtnbw = Math.sqrt(heroArray35.ptnbwU * heroArray35.ptnbwV);

const uTrueNorm = 0.42;
const vTrueNorm = -0.34;
const uTrue = uTrueNorm * heroArray35.ptnbwU;
const vTrue = vTrueNorm * heroArray35.ptnbwV;
const singleSnrDb = 20;

const simSingle = simulateMeasurement(uTrue, vTrue, singleSnrDb, heroRing10, 'exact_elem', heroArray35, createRng(SEEDS.singleTarget));

const solSinc = solveAoA_ML_LM(simSingle.yRe, simSingle.yIm, heroRing10, 'sinc', heroArray35, {
  maxSteps: 200,
  initMode: 'boresight',
  recordTrajectory: true
});
const solScs = solveAoA_ML_LM(simSingle.yRe, simSingle.yIm, heroRing10, 'scs', heroArray35, {
  maxSteps: 200,
  initMode: 'boresight',
  recordTrajectory: true
});
const solScs2 = solveAoA_ML_LM(simSingle.yRe, simSingle.yIm, heroRing10, 'scs2', heroArray35, {
  maxSteps: 200,
  initMode: 'boresight',
  recordTrajectory: true
});

const surfSinc = computeLikelihoodSurface(simSingle.yRe, simSingle.yIm, heroRing10, 'sinc', heroArray35, { spanPtnbw: 1.35, gridN: 45 });
const surfScs = computeLikelihoodSurface(simSingle.yRe, simSingle.yIm, heroRing10, 'scs', heroArray35, { spanPtnbw: 1.35, gridN: 45 });

const packTraj = (sol) => ({
  uHatNorm: round(sol.uHat / heroArray35.ptnbwU, 5),
  vHatNorm: round(sol.vHat / heroArray35.ptnbwV, 5),
  errPctPtnbw: round((Math.hypot(sol.uHat - uTrue, sol.vHat - vTrue) / heroPtnbw) * 100.0, 3),
  errMrad: round(Math.hypot(sol.uHat - uTrue, sol.vHat - vTrue) * 1e3, 3),
  stepsUsed: sol.stepsUsed,
  converged: sol.converged,
  uPathNorm: sol.trajectory.map((p) => round(p.u / heroArray35.ptnbwU, 5)),
  vPathNorm: sol.trajectory.map((p) => round(p.v / heroArray35.ptnbwV, 5))
});

const packSurf = (s) => ({
  uNorm: s.uNorm.map((x) => round(x, 4)),
  vNorm: s.vNorm.map((y) => round(y, 4)),
  zDb: s.zDb.map((row) => row.map((v) => round(v, 2))),
  zMin: round(s.zMin, 2),
  zMax: round(s.zMax, 2)
});

const heroSingleTarget = {
  preset: '2x2',
  taper: 'taylor35',
  truthModel: 'exact_elem',
  snrDb: singleSnrDb,
  uTrueNorm,
  vTrueNorm,
  beamRingU: Array.from(heroRing10.u, (x) => round(x / heroArray35.ptnbwU, 4)),
  beamRingV: Array.from(heroRing10.v, (y) => round(y / heroArray35.ptnbwV, 4)),
  sinc: packTraj(solSinc),
  scs: packTraj(solScs),
  scs2: packTraj(solScs2),
  surfSinc: packSurf(surfSinc),
  surfScs: packSurf(surfScs)
};

// ============================================================================
// 2. Hero Beam Cuts (2D Sinc vs SCS vs Exact 80x80 Element Pattern) & Aperture
// ============================================================================
const cutsUnif = computeBeamCuts(heroArrayUnif, 241, 2.8);
const cutsTay25 = computeBeamCuts(heroArray25, 241, 2.8);
const cutsTay35 = computeBeamCuts(heroArray35, 241, 2.8);

const apX = [];
const apY = [];
for (let i = 0; i < heroArray35.elemX; i += 2) apX.push((i - (heroArray35.elemX - 1) / 2) * 0.5);
for (let j = 0; j < heroArray35.elemY; j += 2) apY.push((j - (heroArray35.elemY - 1) / 2) * 0.5);
const apZTay35 = [];
for (let jj = 0; jj < apY.length; jj++) {
  const row = [];
  for (let ii = 0; ii < apX.length; ii++) {
    row.push(round(heroArray35.wx[ii * 2] * heroArray35.wy[jj * 2], 4));
  }
  apZTay35.push(row);
}

const heroBeamCutsAndAperture = {
  ptnbwMrad: round(heroPtnbw * 1e3, 2),
  nnbwMrad: round(2 * heroPtnbw * 1e3, 2),
  taperLoss25Db: round(10 * Math.log10(heroArray25.taperEfficiency), 2),
  taperLoss35Db: round(10 * Math.log10(heroArray35.taperEfficiency), 2),
  uNorm: cutsUnif.uNorm.map((x) => round(x, 4)),
  sincUDb: cutsUnif.sincUDb.map((v) => round(v, 2)),
  exactTay35UDb: cutsTay35.exactUDb.map((v) => round(v, 2)),
  scsUnifVDb: cutsUnif.scsVDb.map((v) => round(v, 2)),
  scsTay25UDb: cutsTay25.scsUDb.map((v) => round(v, 2)),
  scsTay35UDb: cutsTay35.scsUDb.map((v) => round(v, 2)),
  scs2Tay35UDb: cutsTay35.scs2UDb.map((v) => round(v, 2)),
  scsTay35VDb: cutsTay35.scsVDb.map((v) => round(v, 2)),
  aperture: {
    Lx: heroArray35.Lx,
    Ly: heroArray35.Ly,
    x: apX,
    y: apY,
    zTaylor35: apZTay35,
    subarrays: heroArray35.subarrays.map((s) => ({
      index: s.index + 1,
      a: s.a + 1,
      b: s.b + 1,
      numElems: s.numElems,
      gain: round(s.gain, 1),
      cxGeom: round(s.cxGeom, 2),
      cyGeom: round(s.cyGeom, 2),
      cx: round(s.cx, 2),
      cy: round(s.cy, 2),
      xMin: s.xMin,
      xMax: s.xMax,
      yMin: s.yMin,
      yMax: s.yMax
    }))
  }
};

// ============================================================================
// 3. Hero Bias vs. Variance Maps (15x15 grid, 40 MC trials, SNR = 25 dB)
//    Evaluated against INDEPENDENT exact element-level truth (`exact_elem`)
// ============================================================================
const bvSnrDb = 25;
const bvGridN = 15;
const bvMc = 40;

function computeBvPair(arrayModel, seedOffset) {
  const beams = generateBeamLayout('ring10', arrayModel);
  const pRef = Math.sqrt(arrayModel.ptnbwU * arrayModel.ptnbwV);
  const sincRes = runUvGridSweep({
    arrayModel,
    beams,
    truthModelType: 'exact_elem',
    solverModelType: 'sinc',
    snrDb: bvSnrDb,
    gridN: bvGridN,
    mcTrials: bvMc,
    initMode: 'boresight',
    seed: SEEDS.biasVariance + seedOffset
  });
  const scsRes = runUvGridSweep({
    arrayModel,
    beams,
    truthModelType: 'exact_elem',
    solverModelType: 'scs',
    snrDb: bvSnrDb,
    gridN: bvGridN,
    mcTrials: bvMc,
    initMode: 'boresight',
    seed: SEEDS.biasVariance + seedOffset
  });
  const scs2Res = runUvGridSweep({
    arrayModel,
    beams,
    truthModelType: 'exact_elem',
    solverModelType: 'scs2',
    snrDb: bvSnrDb,
    gridN: bvGridN,
    mcTrials: bvMc,
    initMode: 'boresight',
    seed: SEEDS.biasVariance + seedOffset
  });

  const axis = [];
  for (let i = 0; i < bvGridN; i++) axis.push(round(sincRes.targetUNorm[i], 3));

  const pack = (r) => ({
    avgBiasPct: round((r.avgBiasMag / pRef) * 100.0, 2),
    avgStdPct: round((r.avgStdTot / pRef) * 100.0, 2),
    avgRssePct: round((r.avgRsse / pRef) * 100.0, 2),
    avgCrlbPct: round((r.avgCrlbRsse / pRef) * 100.0, 2),
    biasGridPct: reshapeAndScalePct(r.biasMag, bvGridN, pRef),
    stdGridPct: reshapeAndScalePct(r.stdTot, bvGridN, pRef),
    rsseGridPct: reshapeAndScalePct(r.rsse, bvGridN, pRef)
  });

  return {
    axis,
    snrDb: bvSnrDb,
    gridN: bvGridN,
    mcTrials: bvMc,
    sinc: pack(sincRes),
    scs: pack(scsRes),
    scs2: pack(scs2Res)
  };
}

const heroBiasVarianceMaps = {
  taylor25: computeBvPair(heroArray25, 0),
  taylor35: computeBvPair(heroArray35, 500)
};

// ============================================================================
// 4. Hero SNR Curves (0-40 dB, step 2 dB, 2x2 T1600, exact_elem truth)
// ============================================================================
const snrList = [];
for (let s = 0; s <= 40; s += 2) snrList.push(s);

function computeSnrSeries(arrayModel, solverModelType, seedBase) {
  const beams = generateBeamLayout('ring10', arrayModel);
  const pRef = Math.sqrt(arrayModel.ptnbwU * arrayModel.ptnbwV);
  const rssePct = [];
  const crlbPct = [];

  for (let k = 0; k < snrList.length; k++) {
    const res = runUvGridSweep({
      arrayModel,
      beams,
      truthModelType: 'exact_elem',
      solverModelType,
      snrDb: snrList[k],
      gridN: 7,
      mcTrials: 12,
      initMode: 'boresight',
      seed: seedBase + k * 97
    });
    rssePct.push(round((res.avgRsse / pRef) * 100.0, 3));
    crlbPct.push(round((res.avgCrlbRsse / pRef) * 100.0, 3));
  }
  return { rssePct, crlbPct };
}

const heroSnrCurves = {
  snrDb: snrList,
  taylor25: {
    sinc: computeSnrSeries(heroArray25, 'sinc', SEEDS.snrSweep),
    scs: computeSnrSeries(heroArray25, 'scs', SEEDS.snrSweep),
    scs2: computeSnrSeries(heroArray25, 'scs2', SEEDS.snrSweep)
  },
  taylor35: {
    sinc: computeSnrSeries(heroArray35, 'sinc', SEEDS.snrSweep + 1000),
    scs: computeSnrSeries(heroArray35, 'scs', SEEDS.snrSweep + 1000),
    scs2: computeSnrSeries(heroArray35, 'scs2', SEEDS.snrSweep + 1000)
  }
};

// ============================================================================
// 5A. Trade Study: Cross-Array Scaling (2x2 vs 5x5 vs 6x8 T1600, exact_elem truth)
//     Uses exact same 15x15 x 40 MC settings as Hero KPI strip for zero numeric drift
// ============================================================================
const scalingRows = [];
for (const presetId of ['2x2', '5x5', '6x8']) {
  for (const [taperType, seedOff] of [
    ['taylor25', 0],
    ['taylor35', 500]
  ]) {
    const m = buildArrayModel(presetId, taperType);
    const beams = generateBeamLayout('ring10', m);
    const pRef = Math.sqrt(m.ptnbwU * m.ptnbwV);

    let sincSummary, scsSummary, scs2Summary;
    if (presetId === '2x2') {
      // Reuse exact heroBiasVarianceMaps results so Hero KPI and Table A match identically
      sincSummary = heroBiasVarianceMaps[taperType].sinc;
      scsSummary = heroBiasVarianceMaps[taperType].scs;
      scs2Summary = heroBiasVarianceMaps[taperType].scs2;
    } else {
      const sRes = runUvGridSweep({
        arrayModel: m,
        beams,
        truthModelType: 'exact_elem',
        solverModelType: 'sinc',
        snrDb: bvSnrDb,
        gridN: bvGridN,
        mcTrials: bvMc,
        initMode: 'boresight',
        seed: SEEDS.scaling + seedOff
      });
      const cRes = runUvGridSweep({
        arrayModel: m,
        beams,
        truthModelType: 'exact_elem',
        solverModelType: 'scs',
        snrDb: bvSnrDb,
        gridN: bvGridN,
        mcTrials: bvMc,
        initMode: 'boresight',
        seed: SEEDS.scaling + seedOff
      });
      const c2Res = runUvGridSweep({
        arrayModel: m,
        beams,
        truthModelType: 'exact_elem',
        solverModelType: 'scs2',
        snrDb: bvSnrDb,
        gridN: bvGridN,
        mcTrials: bvMc,
        initMode: 'boresight',
        seed: SEEDS.scaling + seedOff
      });
      sincSummary = {
        avgBiasPct: round((sRes.avgBiasMag / pRef) * 100, 2),
        avgRssePct: round((sRes.avgRsse / pRef) * 100, 2)
      };
      scsSummary = {
        avgBiasPct: round((cRes.avgBiasMag / pRef) * 100, 2),
        avgStdPct: round((cRes.avgStdTot / pRef) * 100, 2),
        avgRssePct: round((cRes.avgRsse / pRef) * 100, 2),
        avgCrlbPct: round((cRes.avgCrlbRsse / pRef) * 100, 2)
      };
      scs2Summary = {
        avgBiasPct: round((c2Res.avgBiasMag / pRef) * 100, 2),
        avgStdPct: round((c2Res.avgStdTot / pRef) * 100, 2),
        avgRssePct: round((c2Res.avgRsse / pRef) * 100, 2),
        avgCrlbPct: round((c2Res.avgCrlbRsse / pRef) * 100, 2)
      };
    }

    const benchScs = benchmarkSolveMs(m, beams, 'scs', 25, 300, 500);
    const benchScs2 = benchmarkSolveMs(m, beams, 'scs2', 25, 300, 500);

    scalingRows.push({
      presetId,
      label: m.preset.shortLabel,
      subarrays: m.numSubarrays,
      subGrid: `${m.subX}×${m.subY}`,
      taper: taperType === 'taylor25' ? 'Taylor 25 dB' : 'Taylor 35 dB',
      ptnbwGeomMrad: round(pRef * 1e3, 2),
      sincBiasPct: sincSummary.avgBiasPct,
      sincRssePct: sincSummary.avgRssePct,
      scsBiasPct: scsSummary.avgBiasPct,
      scsStdPct: scsSummary.avgStdPct,
      scsRssePct: scsSummary.avgRssePct,
      scs2BiasPct: scs2Summary.avgBiasPct,
      scs2RssePct: scs2Summary.avgRssePct,
      crlbPct: scsSummary.avgCrlbPct,
      reductionRatio: round(sincSummary.avgRssePct / Math.max(scs2Summary.avgRssePct, 1e-9), 1),
      scsMsPerSolve: benchScs.msPerSolve,
      scs2MsPerSolve: benchScs2.msPerSolve
    });
  }
}

// ============================================================================
// 5B. Trade Study: Boresight (0,0) vs Max-Power Beam Init (exact_elem truth)
// ============================================================================
const initRows = [];
for (const [presetId, taperType, label] of [
  ['2x2', 'uniform', '2×2 T1600 (Uniform)'],
  ['2x2', 'taylor25', '2×2 T1600 (Taylor 25 dB)'],
  ['5x5', 'taylor25', '5×5 T1600 (Taylor 25 dB)']
]) {
  const m = buildArrayModel(presetId, taperType);
  const beams = generateBeamLayout('ring10', m);
  const pRef = Math.sqrt(m.ptnbwU * m.ptnbwV);
  for (const snrDb of [5, 15, 30]) {
    const bore = runUvGridSweep({
      arrayModel: m,
      beams,
      truthModelType: 'exact_elem',
      solverModelType: 'scs',
      snrDb,
      gridN: 11,
      mcTrials: 25,
      initMode: 'boresight',
      seed: SEEDS.initComparison
    });
    const maxB = runUvGridSweep({
      arrayModel: m,
      beams,
      truthModelType: 'exact_elem',
      solverModelType: 'scs',
      snrDb,
      gridN: 11,
      mcTrials: 25,
      initMode: 'maxBeam',
      seed: SEEDS.initComparison
    });
    initRows.push({
      config: label,
      snrDb,
      boresightRssePct: round((bore.avgRsse / pRef) * 100, 2),
      maxBeamRssePct: round((maxB.avgRsse / pRef) * 100, 2),
      crlbPct: round((bore.avgCrlbRsse / pRef) * 100, 2),
      deltaPp: round(((bore.avgRsse - maxB.avgRsse) / pRef) * 100, 2)
    });
  }
}

// ============================================================================
// 5C. Trade Study: Equal-Total-Energy Beam Budget (10 vs 64 vs 100x100)
//     Fixed total coherent energy SNR_total = 25 dB => SNR_beam = 25 - 10*log10(K)
// ============================================================================
const totalEnergySnrDb = 25.0;
const budgetConfigs = [
  { layoutType: 'ring10', label: '10-Beam Ring (0.75 PTNBW)', gridN: 11, mc: 25, warmup: 300, runs: 500 },
  { layoutType: 'rings64', label: '64-Beam (8 Concentric Rings)', gridN: 11, mc: 20, warmup: 200, runs: 250 },
  { layoutType: 'dense100', label: 'Dense 100×100 (10,000 Beams)', gridN: 5, mc: 6, warmup: 10, runs: 20 }
];

const beamBudgetRows = [];
for (const cfg of budgetConfigs) {
  const m = heroArray25; // 2x2 T1600, Taylor 25 dB
  const beams = generateBeamLayout(cfg.layoutType, m);
  const pRef = Math.sqrt(m.ptnbwU * m.ptnbwV);
  const perBeamSnrDb = totalEnergySnrDb - 10.0 * Math.log10(beams.count);

  const res = runUvGridSweep({
    arrayModel: m,
    beams,
    truthModelType: 'exact_elem',
    solverModelType: 'scs',
    snrDb: perBeamSnrDb,
    gridN: cfg.gridN,
    mcTrials: cfg.mc,
    initMode: 'boresight',
    seed: SEEDS.beamBudget
  });
  const bench = benchmarkSolveMs(m, beams, 'scs', perBeamSnrDb, cfg.warmup, cfg.runs);
  const workingMemKB = round((beams.count * 8 * 8) / 1024, 2);

  beamBudgetRows.push({
    layoutType: cfg.layoutType,
    label: cfg.label,
    numBeams: beams.count,
    perBeamSnrDb: round(perBeamSnrDb, 2),
    rssePct: round((res.avgRsse / pRef) * 100, 2),
    crlbPct: round((res.avgCrlbRsse / pRef) * 100, 2),
    msPerSolve: bench.msPerSolve,
    workingMemKB,
    edgeFeasibility:
      cfg.layoutType === 'ring10'
        ? 'Ideal (MCU / Low-SWaP DSP)'
        : cfg.layoutType === 'rings64'
        ? 'Practical (FPGA / Edge DSP)'
        : 'Infeasible on Edge (1,000× beams)'
  });
}

// ============================================================================
// Assemble & Write Manifest
// ============================================================================
const elapsedSec = round((performance.now() - tStart) / 1000, 2);
const hashObj = crypto.createHash('sha256');
hashObj.update(fs.readFileSync(path.join(rootDir, 'src', 'aoa-engine.js')));
hashObj.update(fs.readFileSync(path.join(rootDir, 'scripts', 'generate_report_data.mjs')));
const codeHash = hashObj.digest('hex').slice(0, 12);
const isoNow = new Date().toISOString();
const cpuModel = (os.cpus() && os.cpus()[0] && os.cpus()[0].model) || `${os.platform()} ${os.arch()}`;

const manifest = {
  receipt: {
    script: 'scripts/generate_report_data.mjs',
    command: 'node scripts/generate_report_data.mjs',
    code_hash: codeHash,
    nodeVersion: process.version,
    hardware: `${cpuModel} (${os.platform()}/${os.arch()})`,
    timestamp: isoNow,
    generationTimeSec: elapsedSec,
    seeds: SEEDS,
    truthForwardModel: 'exact_elem (Exact Full-Element Tapered Aperture, 6,400–76,800 elements)',
    provenance: 'Physics Simulation (Independent Exact Element-Level Truth + Complex AWGN) & Analytical Reference (Exact Profiled CRLB)'
  },
  heroSingleTarget,
  heroBeamCutsAndAperture,
  heroBiasVarianceMaps,
  heroSnrCurves,
  headline: {
    ring10EqEnergyRssePct: beamBudgetRows[0].rssePct,
    rings64EqEnergyRssePct: beamBudgetRows[1].rssePct,
    rings64MsPerSolve: beamBudgetRows[1].msPerSolve,
    dense100EqEnergyRssePct: beamBudgetRows[2].rssePct
  },
  tradeStudies: {
    scaling: scalingRows,
    initComparison: initRows,
    beamBudget: beamBudgetRows,
    beamBudgetTotalEnergySnrDb: totalEnergySnrDb
  }
};

const outPath = path.join(reportDir, 'metrics.json');
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2));
console.log(`Wrote ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB) in ${elapsedSec} s.`);
console.log('Headline 2x2 T1600 @ 25 dB SNR (Taylor 35 dB, exact_elem truth):');
console.log('  2D Sinc:', heroBiasVarianceMaps.taylor35.sinc.avgBiasPct + '% bias,', heroBiasVarianceMaps.taylor35.sinc.avgRssePct + '% RSSE');
console.log('  SCS:    ', heroBiasVarianceMaps.taylor35.scs.avgBiasPct + '% bias,', heroBiasVarianceMaps.taylor35.scs.avgRssePct + '% RSSE, CRLB =', heroBiasVarianceMaps.taylor35.scs.avgCrlbPct + '%');
console.log('Scaling summary (25 dB SNR, exact_elem truth):');
for (const r of scalingRows) {
  console.log(`  ${r.label} ${r.taper}: Sinc=${r.sincRssePct}% -> SCS=${r.scsRssePct}% (Bias=${r.scsBiasPct}%, CRLB=${r.crlbPct}%, ${r.reductionRatio}x, ${r.scsMsPerSolve} ms)`);
}
console.log('Equal-Total-Energy Beam Budget (SNR_tot = 25 dB, 2x2 Taylor 25 dB):');
for (const b of beamBudgetRows) {
  console.log(`  ${b.label} (${b.perBeamSnrDb} dB/beam): RSSE=${b.rssePct}% (CRLB=${b.crlbPct}%), ${b.msPerSolve} ms/solve, ${b.workingMemKB} KB`);
}
