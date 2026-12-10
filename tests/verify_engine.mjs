import assert from 'node:assert/strict';
import {
  ARRAY_PRESETS,
  buildArrayModel,
  generateBeamLayout,
  evalBeamsAndDerivs,
  evalSingleBeam,
  simulateMeasurement,
  solveAoA_ML_LM,
  computeCRLB,
  computeLikelihoodSurface,
  createRng
} from '../src/aoa-engine.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`✓ ${name}`);
}

// 1. Array presets & 90-degree subarray partitions
test('Array presets: exact element & subarray counts (2, 8, 20, 32)', () => {
  const expected = {
    '1x1': { elems: 1600, sas: 2, saElems: 800 },
    '2x2': { elems: 6400, sas: 8, saElems: 800 },
    '5x5': { elems: 40000, sas: 20, saElems: 2000 },
    '6x8': { elems: 76800, sas: 32, saElems: 2400 }
  };

  for (const [id, exp] of Object.entries(expected)) {
    const m = buildArrayModel(id, 'uniform');
    assert.equal(m.totalElems, exp.elems, `${id} total elements`);
    assert.equal(m.numSubarrays, exp.sas, `${id} subarray count`);
    assert.equal(m.subarrays.length, exp.sas);
    let sumGain = 0;
    let totalArea = 0;
    for (const sa of m.subarrays) {
      assert.equal(sa.numElems, exp.saElems);
      assert.ok(Math.abs(sa.gain - exp.saElems) < 1e-9, 'Uniform gain = num_elements');
      sumGain += sa.gain;
      totalArea += (sa.xMax - sa.xMin) * (sa.yMax - sa.yMin);
    }
    assert.ok(Math.abs(sumGain - exp.elems) < 1e-6);
    assert.ok(Math.abs(totalArea - m.Lx * m.Ly) < 1e-6, 'Clean 90-deg partition area exact');
  }
});

// 2. Taper shifts outer subarray centroids inward and reduces gain
test('Element taper scales subarray gain and pulls outer centroids inward', () => {
  const unif = buildArrayModel('5x5', 'uniform');
  const tay = buildArrayModel('5x5', 'taylor35');
  assert.ok(tay.totalGain < unif.totalGain, 'Taylor total gain < uniform');
  assert.ok(tay.taperEfficiency > 0.5 && tay.taperEfficiency < 1.0);

  // Corner subarray (a=0, b=0) should have |cx| < |cxGeom| under tapered illumination
  const corner = tay.subarrays[0];
  assert.ok(Math.abs(corner.cx) < Math.abs(corner.cxGeom), 'Outer centroid pulled inward in X');
  assert.ok(Math.abs(corner.cy) < Math.abs(corner.cyGeom), 'Outer centroid pulled inward in Y');
  assert.ok(corner.gain < corner.numElems, 'Tapered subarray gain < element count');
});

// 3. Analytical vs. central finite-difference Jacobians (both models)
test('Analytical partial derivatives match finite differences (< 1e-7)', () => {
  const m = buildArrayModel('6x8', 'taylor25');
  const beams = generateBeamLayout('ring10', m);
  const u = 0.37 * m.ptnbwU;
  const v = -0.52 * m.ptnbwV;
  const epsU = 1e-7 * m.ptnbwU;
  const epsV = 1e-7 * m.ptnbwV;

  for (const modelType of ['sinc', 'scs', 'scs2', 'exact_elem']) {
    const c0 = evalBeamsAndDerivs(u, v, beams, modelType, m, null, true);
    const cuP = evalBeamsAndDerivs(u + epsU, v, beams, modelType, m, null, false);
    const cuM = evalBeamsAndDerivs(u - epsU, v, beams, modelType, m, null, false);
    const cvP = evalBeamsAndDerivs(u, v + epsV, beams, modelType, m, null, false);
    const cvM = evalBeamsAndDerivs(u, v - epsV, beams, modelType, m, null, false);

    let maxErr = 0;
    for (let k = 0; k < beams.count; k++) {
      const fdDuRe = (cuP.bRe[k] - cuM.bRe[k]) / (2 * epsU);
      const fdDuIm = (cuP.bIm[k] - cuM.bIm[k]) / (2 * epsU);
      const fdDvRe = (cvP.bRe[k] - cvM.bRe[k]) / (2 * epsV);
      const fdDvIm = (cvP.bIm[k] - cvM.bIm[k]) / (2 * epsV);

      const scaleU = Math.max(1.0, Math.hypot(c0.duRe[k], c0.duIm[k]));
      const scaleV = Math.max(1.0, Math.hypot(c0.dvRe[k], c0.dvIm[k]));
      maxErr = Math.max(
        maxErr,
        Math.hypot(c0.duRe[k] - fdDuRe, c0.duIm[k] - fdDuIm) / scaleU,
        Math.hypot(c0.dvRe[k] - fdDvRe, c0.dvIm[k] - fdDvIm) / scaleV
      );
    }
    assert.ok(maxErr < 1e-7, `${modelType} Jacobian error ${maxErr}`);
  }
});

// 4. Separable fast path (dense100) matches direct 2D evaluation to machine precision
test('Dense 100x100 separable fast path matches direct 2D sum (< 1e-13)', () => {
  const m = buildArrayModel('5x5', 'taylor25');
  const beams = generateBeamLayout('dense100', m, { denseN: 20 }); // 20x20 separable
  const u = -0.28 * m.ptnbwU;
  const v = 0.41 * m.ptnbwV;

  for (const modelType of ['sinc', 'scs', 'scs2', 'exact_elem']) {
    const fast = evalBeamsAndDerivs(u, v, beams, modelType, m, null, false);
    let maxDiff = 0;
    for (let k = 0; k < beams.count; k++) {
      const direct = evalSingleBeam(u - beams.u[k], v - beams.v[k], modelType, m);
      maxDiff = Math.max(maxDiff, Math.hypot(fast.bRe[k] - direct.re, fast.bIm[k] - direct.im));
    }
    assert.ok(maxDiff < 1e-13, `${modelType} separable diff ${maxDiff}`);
  }
});

// 5. Noiseless ML/NLLS exact recovery across presets & beam models
test('Noiseless ML/NLLS recovery (< 1e-9 PTNBW error in < 30 steps)', () => {
  for (const presetId of ['2x2', '5x5', '6x8']) {
    const m = buildArrayModel(presetId, 'taylor25');
    const beams = generateBeamLayout('ring10', m);
    const uTrue = 0.42 * m.ptnbwU;
    const vTrue = -0.35 * m.ptnbwV;

    for (const modelType of ['sinc', 'scs', 'scs2', 'exact_elem']) {
      const evalOut = evalBeamsAndDerivs(uTrue, vTrue, beams, modelType, m, null, false);
      // Complex amplitude alpha = 3.5 * exp(j * 1.1)
      const aRe = 3.5 * Math.cos(1.1);
      const aIm = 3.5 * Math.sin(1.1);
      const yRe = new Float64Array(beams.count);
      const yIm = new Float64Array(beams.count);
      for (let k = 0; k < beams.count; k++) {
        yRe[k] = aRe * evalOut.bRe[k] - aIm * evalOut.bIm[k];
        yIm[k] = aRe * evalOut.bIm[k] + aIm * evalOut.bRe[k];
      }

      const sol = solveAoA_ML_LM(yRe, yIm, beams, modelType, m, {
        maxSteps: 200,
        initMode: 'maxBeam',
        recordTrajectory: true
      });
      const errNorm = Math.hypot((sol.uHat - uTrue) / m.ptnbwU, (sol.vHat - vTrue) / m.ptnbwV);
      assert.ok(errNorm < 1e-9, `${presetId}/${modelType} noiseless err=${errNorm}`);
      assert.ok(sol.stepsUsed < 30, `${presetId}/${modelType} steps=${sol.stepsUsed}`);
    }
  }
});

// 6. High-SNR Monte Carlo RMSE matches theoretical CRLB (asymptotic efficiency)
test('High-SNR (30 dB) MC RSSE matches theoretical CRLB within 15%', () => {
  const m = buildArrayModel('5x5', 'uniform');
  const beams = generateBeamLayout('ring10', m);
  const uTrue = 0.3 * m.ptnbwU;
  const vTrue = -0.25 * m.ptnbwV;
  const snrDb = 30;
  const N = 300;
  const rng = createRng(999);

  for (const modelType of ['sinc', 'scs', 'scs2', 'exact_elem']) {
    let err2 = 0;
    for (let t = 0; t < N; t++) {
      const sim = simulateMeasurement(uTrue, vTrue, snrDb, beams, modelType, m, rng);
      const sol = solveAoA_ML_LM(sim.yRe, sim.yIm, beams, modelType, m, { maxSteps: 200 });
      err2 += (sol.uHat - uTrue) ** 2 + (sol.vHat - vTrue) ** 2;
    }
    const mcRsse = Math.sqrt(err2 / N);
    const crlb = computeCRLB(uTrue, vTrue, snrDb, beams, modelType, m);
    const ratio = mcRsse / crlb.rsse;
    assert.ok(
      ratio > 0.85 && ratio < 1.15,
      `${modelType} MC/CRLB ratio=${ratio.toFixed(3)} (MC=${mcRsse.toExponential(3)}, CRLB=${crlb.rsse.toExponential(3)})`
    );
  }
});

// 7. Dense 100x100 benchmark sanity check (single solve < 50 ms local, < 150 ms shared CI VM)
test('Dense 100x100 single ML solve runs fast (< 50 ms local)', () => {
  const m = buildArrayModel('5x5', 'taylor25');
  const beams = generateBeamLayout('dense100', m);
  assert.equal(beams.count, 10000);
  const rng = createRng(7);
  const sim = simulateMeasurement(0.2 * m.ptnbwU, -0.3 * m.ptnbwV, 15, beams, 'scs', m, rng);
  const t0 = performance.now();
  const sol = solveAoA_ML_LM(sim.yRe, sim.yIm, beams, 'scs', m, { maxSteps: 200 });
  const dt = performance.now() - t0;
  const maxMs = process.env.CI ? 150 : 50;
  assert.ok(dt < maxMs, `Dense 100x100 solve took ${dt.toFixed(1)} ms (budget ${maxMs} ms)`);
  console.log(`  ↳ Dense 100×100 SCS solve: ${dt.toFixed(2)} ms (${sol.stepsUsed} steps)`);
});

// 8. 2D ML Likelihood surface peaks at the true target location (0 dB peak)
test('2D ML likelihood surface peaks at target location (0 dB) with valid dynamic range', () => {
  const m = buildArrayModel('5x5', 'taylor25');
  const beams = generateBeamLayout('ring10', m);
  const uTrue = 0.27 * m.ptnbwU;
  const vTrue = -0.27 * m.ptnbwV;
  const rng = createRng(42);
  const sim = simulateMeasurement(uTrue, vTrue, 35, beams, 'scs', m, rng);
  const surf = computeLikelihoodSurface(sim.yRe, sim.yIm, beams, 'scs', m, { spanPtnbw: 1.35, gridN: 41 });

  let bestDb = -Infinity;
  let bestU = 0;
  let bestV = 0;
  for (let j = 0; j < surf.gridN; j++) {
    for (let i = 0; i < surf.gridN; i++) {
      if (surf.zDb[j][i] > bestDb) {
        bestDb = surf.zDb[j][i];
        bestU = surf.uNorm[i];
        bestV = surf.vNorm[j];
      }
    }
  }
  assert.ok(Math.abs(bestDb) < 1e-9, `Surface peak should be 0 dB, got ${bestDb}`);
  assert.ok(Math.hypot(bestU - 0.27, bestV - (-0.27)) < 0.08, `Peak (${bestU},${bestV}) near (0.27,-0.27)`);
  assert.ok(surf.zMin >= -35 && surf.zMin <= -10, `Robust zMin=${surf.zMin}`);
});

// 9. 64-beam concentric rings layout sanity & noiseless recovery
test('64-beam (8 concentric rings) layout has 64 beams and exact noiseless recovery', () => {
  const m = buildArrayModel('2x2', 'taylor25');
  const beams = generateBeamLayout('rings64', m);
  assert.equal(beams.count, 64);
  const uTrue = -0.31 * m.ptnbwU;
  const vTrue = 0.44 * m.ptnbwV;
  const evalOut = evalBeamsAndDerivs(uTrue, vTrue, beams, 'scs', m, null, false);
  const sol = solveAoA_ML_LM(evalOut.bRe, evalOut.bIm, beams, 'scs', m, { maxSteps: 200 });
  const errNorm = Math.hypot((sol.uHat - uTrue) / m.ptnbwU, (sol.vHat - vTrue) / m.ptnbwV);
  assert.ok(errNorm < 1e-9, `rings64 noiseless err=${errNorm}`);
});

// 10. SCS-2 eliminates the ~6.7% 2x2 T1600 residual bias asymptote against exact_elem
test('SCS-C3 eliminates 2x2 T1600 Taylor 35 dB residual bias (< 1.0% PTNBW)', () => {
  const m = buildArrayModel('2x2', 'taylor35');
  const beams = generateBeamLayout('ring10', m);
  const rng = createRng(123);
  const pRef = Math.sqrt(m.ptnbwU * m.ptnbwV);
  // Test noiseless recovery of exact_elem truth with scs vs scs2 at (0.5, -0.6) PTNBW
  const ut = 0.5 * m.ptnbwU;
  const vt = -0.6 * m.ptnbwV;
  const truth = evalBeamsAndDerivs(ut, vt, beams, 'exact_elem', m, null, false);
  const solScs = solveAoA_ML_LM(truth.bRe, truth.bIm, beams, 'scs', m, { maxSteps: 200 });
  const solScs2 = solveAoA_ML_LM(truth.bRe, truth.bIm, beams, 'scs2', m, { maxSteps: 200 });
  const errScs = (Math.hypot(solScs.uHat - ut, solScs.vHat - vt) / pRef) * 100;
  const errScs2 = (Math.hypot(solScs2.uHat - ut, solScs2.vHat - vt) / pRef) * 100;
  console.log(`  ↳ 2×2 Taylor 35 dB noiseless bias vs exact_elem: SCS=${errScs.toFixed(2)}% -> SCS-C3=${errScs2.toFixed(3)}% PTNBW`);
  assert.ok(errScs2 < 1.0 && errScs2 < errScs * 0.5, `Expected SCS-C3 noiseless bias < 1.0% and < 50% of SCS, got ${errScs2.toFixed(3)}%`);
});

console.log(`\nAll ${passed}/${passed} verification tests passed.`);
