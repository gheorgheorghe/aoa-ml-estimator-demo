#!/usr/bin/env node
/**
 * Generates deterministic data for the "Inverse Crime & Subarray Off-Boresight Loss"
 * visual proof deck (report/inverse_crime_metrics.json).
 *
 * Compares 3 solvers:
 *   - 2D Sinc (lambda/L)
 *   - SCS w/o sub_loss (1st-order subarray phase-center sum)
 *   - SCS w/ sub_loss  (3rd-order cumulant subarray off-boresight loss correction)
 *
 * Against TWO ground-truth forward models side-by-side:
 *   1. Inverse-Crime Truth:  truth = SCS w/o sub_loss  (falsely rides CRB to 40 dB!)
 *   2. Exact Element Truth:  truth = Exact Full-Element Array (exposes the bias floor!)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  buildArrayModel,
  generateBeamLayout,
  evalSingleBeam,
  runUvGridSweep
} from '../src/aoa-engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const reportDir = path.join(rootDir, 'report');
fs.mkdirSync(reportDir, { recursive: true });

const round = (v, d = 3) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);

function reshapePct(flat, N, pRef) {
  const out = new Array(N);
  for (let j = 0; j < N; j++) {
    const row = new Array(N);
    for (let i = 0; i < N; i++) {
      row[i] = round((flat[j * N + i] / pRef) * 100.0, 2);
    }
    out[j] = row;
  }
  return out;
}

const snrList = [];
for (let s = 0; s <= 40; s += 2) snrList.push(s);

const SCENARIOS = [
  { id: '2x2_t35', label: '2×2 T1600 · Taylor 35 dB (8 SA, 4×2)', preset: '2x2', taper: 'taylor35', seed: 3101 },
  { id: '5x5_t35', label: '5×5 T1600 · Taylor 35 dB (20 SA, 5×4)', preset: '5x5', taper: 'taylor35', seed: 4101 },
  { id: '2x2_unif', label: '2×2 T1600 · Uniform (8 SA, 4×2)', preset: '2x2', taper: 'uniform', seed: 5101 }
];

const t0 = performance.now();
const scenariosOut = {};

for (const sc of SCENARIOS) {
  console.log(`Computing scenario: ${sc.label} ...`);
  const m = buildArrayModel(sc.preset, sc.taper);
  const beams = generateBeamLayout('ring10', m);
  const pRef = Math.sqrt(m.ptnbwU * m.ptnbwV);

  // 1. Side-by-side SNR 0-40 dB sweeps: Inverse-Crime Truth vs. Exact Element Truth
  const runSnrSet = (truthModelType, seedBase) => {
    const out = { sinc: [], scsNoLoss: [], scsWithLoss: [], crb: [] };
    for (let k = 0; k < snrList.length; k++) {
      const snrDb = snrList[k];
      const opts = { arrayModel: m, beams, truthModelType, snrDb, gridN: 7, mcTrials: 12, initMode: 'boresight', seed: seedBase + k * 73 };
      const rSinc = runUvGridSweep({ ...opts, solverModelType: 'sinc' });
      const rNo = runUvGridSweep({ ...opts, solverModelType: 'scs' });
      const rWith = runUvGridSweep({ ...opts, solverModelType: 'scs2' });
      out.sinc.push(round((rSinc.avgRsse / pRef) * 100, 3));
      out.scsNoLoss.push(round((rNo.avgRsse / pRef) * 100, 3));
      out.scsWithLoss.push(round((rWith.avgRsse / pRef) * 100, 3));
      out.crb.push(round((rNo.avgCrlbRsse / pRef) * 100, 3));
    }
    return out;
  };

  const snrInverseCrime = runSnrSet('scs', sc.seed);
  const snrExactTruth = runSnrSet('exact_elem', sc.seed + 500);

  // 2. 1D Vertical Off-Boresight Gain Error vs. Exact Element Truth (0 to 1.15 PTNBW)
  const nCut = 116;
  const vAxis = [];
  const exactDb = [];
  const sincDb = [];
  const scsNoLossDb = [];
  const scsWithLossDb = [];
  const errSincDb = [];
  const errNoLossDb = [];
  const errWithLossDb = [];

  const toDb = (c) => 10.0 * Math.log10(Math.max(c.re * c.re + c.im * c.im, 1e-12));
  for (let i = 0; i < nCut; i++) {
    const frac = (1.15 * i) / (nCut - 1);
    const v = frac * m.ptnbwV;
    const dEx = toDb(evalSingleBeam(0, v, 'exact_elem', m));
    const dSi = toDb(evalSingleBeam(0, v, 'sinc', m));
    const dNo = toDb(evalSingleBeam(0, v, 'scs', m));
    const dWi = toDb(evalSingleBeam(0, v, 'scs2', m));
    vAxis.push(round(frac, 3));
    exactDb.push(round(dEx, 3));
    sincDb.push(round(dSi, 3));
    scsNoLossDb.push(round(dNo, 3));
    scsWithLossDb.push(round(dWi, 3));
    errSincDb.push(round(dSi - dEx, 3));
    errNoLossDb.push(round(dNo - dEx, 3));
    errWithLossDb.push(round(dWi - dEx, 3));
  }

  // 3. 2D High-SNR (35 dB) RMSE Maps under Exact Element Truth (15x15 grid, 15 MC)
  const mapOpts = { arrayModel: m, beams, truthModelType: 'exact_elem', snrDb: 35, gridN: 15, mcTrials: 15, initMode: 'boresight', seed: sc.seed + 900 };
  const mSinc = runUvGridSweep({ ...mapOpts, solverModelType: 'sinc' });
  const mNo = runUvGridSweep({ ...mapOpts, solverModelType: 'scs' });
  const mWith = runUvGridSweep({ ...mapOpts, solverModelType: 'scs2' });
  const gridAxis = [];
  for (let i = 0; i < 15; i++) gridAxis.push(round(mSinc.targetUNorm[i], 3));

  scenariosOut[sc.id] = {
    id: sc.id,
    label: sc.label,
    preset: sc.preset,
    taper: sc.taper,
    subarrays: m.numSubarrays,
    subGrid: `${m.subX}×${m.subY}`,
    snrDb: snrList,
    snrInverseCrime,
    snrExactTruth,
    at40dB: {
      crbPct: snrExactTruth.crb[snrList.length - 1],
      inverseCrimeScsNoLossPct: snrInverseCrime.scsNoLoss[snrList.length - 1],
      exactSincPct: snrExactTruth.sinc[snrList.length - 1],
      exactScsNoLossPct: snrExactTruth.scsNoLoss[snrList.length - 1],
      exactScsWithLossPct: snrExactTruth.scsWithLoss[snrList.length - 1]
    },
    vCut: {
      vAxis,
      exactDb,
      sincDb,
      scsNoLossDb,
      scsWithLossDb,
      errSincDb,
      errNoLossDb,
      errWithLossDb
    },
    maps35dB: {
      axis: gridAxis,
      crbAvgPct: round((mNo.avgCrlbRsse / pRef) * 100, 2),
      sincAvgPct: round((mSinc.avgRsse / pRef) * 100, 2),
      scsNoLossAvgPct: round((mNo.avgRsse / pRef) * 100, 2),
      scsWithLossAvgPct: round((mWith.avgRsse / pRef) * 100, 2),
      sinc2D: reshapePct(mSinc.rsse, 15, pRef),
      scsNoLoss2D: reshapePct(mNo.rsse, 15, pRef),
      scsWithLoss2D: reshapePct(mWith.rsse, 15, pRef)
    }
  };
}

const hashObj = crypto.createHash('sha256');
hashObj.update(fs.readFileSync(path.join(rootDir, 'src', 'aoa-engine.js')));
hashObj.update(fs.readFileSync(path.join(rootDir, 'scripts', 'generate_inverse_crime_demo.mjs')));

const manifest = {
  receipt: {
    script: 'scripts/generate_inverse_crime_demo.mjs',
    command: 'node scripts/generate_inverse_crime_demo.mjs',
    code_hash: hashObj.digest('hex').slice(0, 12),
    nodeVersion: process.version,
    hardware: `${os.cpus()[0]?.model || 'unknown'} (${os.platform()}/${os.arch()})`,
    timestamp: new Date().toISOString(),
    generationTimeSec: round((performance.now() - t0) / 1000, 2),
    seeds: { '2x2_t35': 3101, '5x5_t35': 4101, '2x2_unif': 5101 },
    provenance: 'Physics Simulation (Inverse-Crime SCS Truth vs. Independent Exact Full-Element Truth) + Analytical Reference (CRB)'
  },
  headline: {
    t35_40dB_inverseCrimeScsNoLossPct: scenariosOut['2x2_t35'].at40dB.inverseCrimeScsNoLossPct,
    t35_40dB_exactScsNoLossPct: scenariosOut['2x2_t35'].at40dB.exactScsNoLossPct,
    t35_40dB_exactScsWithLossPct: scenariosOut['2x2_t35'].at40dB.exactScsWithLossPct,
    t35_40dB_exactSincPct: scenariosOut['2x2_t35'].at40dB.exactSincPct,
    t35_40dB_crbPct: scenariosOut['2x2_t35'].at40dB.crbPct
  },
  scenarios: scenariosOut
};

const outPath = path.join(reportDir, 'inverse_crime_metrics.json');
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2));
console.log(`\nWrote ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB) in ${manifest.receipt.generationTimeSec} s.`);
for (const sc of SCENARIOS) {
  const a = scenariosOut[sc.id].at40dB;
  console.log(`${sc.id} @ 40 dB SNR | Inverse-Crime SCS w/o loss=${a.inverseCrimeScsNoLossPct}% | Exact Truth: 2D Sinc=${a.exactSincPct}%, SCS w/o loss=${a.exactScsNoLossPct}%, SCS w/ loss=${a.exactScsWithLossPct}%, CRB=${a.crbPct}%`);
}
