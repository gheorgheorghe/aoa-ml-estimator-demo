import {
  BEAM_MODELS,
  buildArrayModel,
  generateBeamLayout,
  simulateMeasurement,
  solveAoA_ML_LM,
  computeBeamCuts,
  computeLikelihoodSurface,
  createRng
} from './aoa-engine.js';

// Observatory Light Palette & MATLAB Parula Colorscale
const SERIES = ['#1E4D8C', '#C84B28', '#157F5B', '#C48A14', '#7A4B94', '#5C6778'];
const PARULA = [
  [0.0, '#352A87'],
  [0.2, '#0F6CD6'],
  [0.4, '#1AA0B2'],
  [0.6, '#6EBE74'],
  [0.8, '#F6C437'],
  [1.0, '#F9FB0E']
];

const PLOT_CONFIG = { responsive: true, displaylogo: false };

const BASE_LAYOUT = {
  paper_bgcolor: '#FFFFFF',
  plot_bgcolor: '#FFFFFF',
  font: {
    family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif',
    color: '#161B22',
    size: 12
  },
  margin: { l: 58, r: 22, t: 38, b: 48 },
  xaxis: { gridcolor: '#E8E5DD', zerolinecolor: '#CBD5E1' },
  yaxis: { gridcolor: '#E8E5DD', zerolinecolor: '#CBD5E1' }
};

// ============================================================================
// Application State
// ============================================================================
const state = {
  presetId: '2x2',
  taperType: 'uniform',
  beamModel: 'scs',
  mismatch: false,
  truthModel: 'exact_elem',
  layoutType: 'ring10',
  includeCenter: false,
  singleSnrDb: 15,
  targetUNorm: 0.35,
  targetVNorm: -0.25,
  initMode: 'boresight',
  showContour: true,
  convErrScale: 'log',
  gridSnrDb: 15,
  gridN: 21,
  gridMcTrials: 15,
  gridViewMode: 'rmse',
  snrStep: 4,
  displayUnit: 'ptnbw',
  seed: 2026
};

let currentArrayModel = null;
let currentBeams = null;
let lastGridResult = null;
let lastSnrResult = null;
let worker = null;
let activeJobId = 0;

// DOM Helpers
const $ = (id) => document.getElementById(id);

function getTruthModelType() {
  return state.mismatch ? state.truthModel : state.beamModel;
}

function getSolverModelType() {
  return state.beamModel;
}

function robustBounds(arr) {
  const finite = arr.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (finite.length === 0) return [0, 1];
  const p05 = finite[Math.floor(0.05 * (finite.length - 1))];
  const p98 = finite[Math.floor(0.98 * (finite.length - 1))];
  const lo = Math.max(0, p05 * 0.9);
  const hi = Math.max(lo + 1e-9, p98);
  return [lo, hi];
}

function formatErr(errRaw, ptnbwRef) {
  if (!Number.isFinite(errRaw)) return '—';
  if (state.displayUnit === 'ptnbw') {
    return `${((errRaw / ptnbwRef) * 100).toFixed(2)}% PTNBW`;
  }
  return `${(errRaw * 1e3).toFixed(3)} mrad`;
}

function scaleErrorArray(arr, ptnbwRef) {
  if (state.displayUnit === 'ptnbw') {
    return arr.map((v) => (v / ptnbwRef) * 100.0);
  }
  return arr.map((v) => v * 1e3);
}

function getErrUnitLabel() {
  return state.displayUnit === 'ptnbw' ? '% PTNBW' : 'mrad';
}

// ============================================================================
// Rebuild Array / Beams & Update Instant Plots
// ============================================================================
function rebuildModelAndInstantPlots() {
  currentArrayModel = buildArrayModel(state.presetId, state.taperType);
  currentBeams = generateBeamLayout(state.layoutType, currentArrayModel, {
    includeCenter: state.includeCenter
  });

  // Update KPI header
  const m = currentArrayModel;
  $('kpiArray').textContent = m.preset.shortLabel;
  $('kpiArraySub').textContent = `${m.numSubarrays} subarrays · ${m.Lx}λ × ${m.Ly}λ`;
  $('kpiPtnbw').textContent = `${(m.ptnbwU * 1e3).toFixed(2)} × ${(m.ptnbwV * 1e3).toFixed(2)} mrad`;
  $('kpiNnbw').textContent = `NNBW: ${(m.nnbwU * 1e3).toFixed(2)} × ${(m.nnbwV * 1e3).toFixed(2)} mrad`;
  $('kpiBeams').textContent =
    state.layoutType === 'dense100'
      ? '10,000 (100×100)'
      : state.layoutType === 'rings64'
      ? `${currentBeams.count} (8 Rings${state.includeCenter ? '+Ctr' : ''})`
      : `${currentBeams.count} (Ring${state.includeCenter ? '+Ctr' : ''})`;
  $('kpiTaperEff').textContent = `Taper Eff: ${(m.taperEfficiency * 100).toFixed(1)}%`;

  const truthLabel = BEAM_MODELS[getTruthModelType()].id.toUpperCase();
  const solverLabel = BEAM_MODELS[getSolverModelType()].id.toUpperCase();
  const layoutShort =
    state.layoutType === 'dense100'
      ? 'Dense 100×100'
      : state.layoutType === 'rings64'
      ? '64-Beam (8 Rings)'
      : 'Ring of 10';
  const modelPill = state.mismatch
    ? `Truth: ${truthLabel} → Solver: ${solverLabel}`
    : `${solverLabel} · ${layoutShort}`;
  $('pillSingleModel').textContent = modelPill;
  $('pillApertureMeta').textContent = `${m.preset.shortLabel} (${m.subX}×${m.subY} SA · ${m.totalElems.toLocaleString()} elem)`;

  renderSingleTarget();
  renderBeamCuts();
  renderArrayGeometry();
}

// ============================================================================
// Plot 1: Single-Target ML / NLLS Solver Trajectory & Convergence
// ============================================================================
function renderSingleTarget() {
  const m = currentArrayModel;
  const uTrue = state.targetUNorm * m.ptnbwU;
  const vTrue = state.targetVNorm * m.ptnbwV;
  const rng = createRng(state.seed);

  const sim = simulateMeasurement(
    uTrue,
    vTrue,
    state.singleSnrDb,
    currentBeams,
    getTruthModelType(),
    m,
    rng
  );

  const sol = solveAoA_ML_LM(sim.yRe, sim.yIm, currentBeams, getSolverModelType(), m, {
    maxSteps: 200,
    initMode: state.initMode,
    recordTrajectory: true
  });

  const errU = sol.uHat - uTrue;
  const errV = sol.vHat - vTrue;
  const errRsse = Math.hypot(errU, errV);
  const ptnbwGeom = Math.sqrt(m.ptnbwU * m.ptnbwV);

  $('kpiSingleErr').textContent = formatErr(errRsse, ptnbwGeom);
  $('kpiSingleSteps').textContent = `Steps: ${sol.stepsUsed} / 200 · ${sol.converged ? 'Converged' : 'Cap Hit'}`;

  // Prepare normalized UV coordinates (in units of PTNBW)
  const traj = sol.trajectory;
  const trajU = traj.map((p) => p.u / m.ptnbwU);
  const trajV = traj.map((p) => p.v / m.ptnbwV);
  const trajStep = traj.map((p) => p.step);

  const tracesUV = [];
  const contourOn = state.showContour;

  // Optional 2D ML Likelihood Surface Contour (normalized dB, Parula)
  if (contourOn) {
    const surf = computeLikelihoodSurface(
      sim.yRe,
      sim.yIm,
      currentBeams,
      getSolverModelType(),
      m,
      { spanPtnbw: 1.35 }
    );
    tracesUV.push({
      x: surf.uNorm,
      y: surf.vNorm,
      z: surf.zDb,
      type: 'contour',
      name: 'ML Likelihood (dB)',
      colorscale: PARULA,
      zmin: surf.zMin,
      zmax: surf.zMax,
      ncontours: 22,
      contours: {
        coloring: 'fill',
        showlines: true
      },
      line: {
        color: 'rgba(255,255,255,0.28)',
        width: 0.7
      },
      opacity: 0.88,
      colorbar: { title: 'ML (dB)', thickness: 12, len: 0.78, x: 1.02 },
      hovertemplate: 'ML Surface<br>u = %{x:.2f} PTNBW<br>v = %{y:.2f} PTNBW<br>L = %{z:.2f} dB<extra></extra>'
    });
  }

  // Reference mainlobe boundary (unit square [-1, 1] PTNBW = NNBW)
  tracesUV.push({
    x: [-1, 1, 1, -1, -1],
    y: [-1, -1, 1, 1, -1],
    mode: 'lines',
    name: 'First Null (±1 PTNBW)',
    line: { color: contourOn ? 'rgba(255,255,255,0.75)' : '#CBD5E1', dash: 'dot', width: 1.5 },
    hoverinfo: 'skip'
  });

  // Pointed beam centers
  if (state.layoutType === 'ring10' || state.layoutType === 'rings64') {
    const bu = Array.from(currentBeams.u, (x) => x / m.ptnbwU);
    const bv = Array.from(currentBeams.v, (y) => y / m.ptnbwV);
    tracesUV.push({
      x: bu,
      y: bv,
      mode: 'markers',
      name: `Pointed Beams (${currentBeams.count})`,
      marker: {
        size: state.layoutType === 'rings64' ? 5.5 : 9,
        symbol: 'circle-open',
        color: contourOn ? '#FFFFFF' : '#5C6778',
        line: { width: state.layoutType === 'rings64' ? 1.3 : 2, color: contourOn ? '#FFFFFF' : '#5C6778' }
      },
      hovertemplate: 'Beam Center<br>u = %{x:.2f} PTNBW<br>v = %{y:.2f} PTNBW<extra></extra>'
    });
  } else {
    // Show boundary box + subsampled 10x10 dots for 100x100 dense grid
    const subU = [];
    const subV = [];
    for (let q = 0; q < 100; q += 10) {
      for (let p = 0; p < 100; p += 10) {
        subU.push(currentBeams.uAxis[p] / m.ptnbwU);
        subV.push(currentBeams.vAxis[q] / m.ptnbwV);
      }
    }
    tracesUV.push({
      x: subU,
      y: subV,
      mode: 'markers',
      name: 'Dense 100×100 (10×10 preview)',
      marker: { size: 4, color: contourOn ? 'rgba(255,255,255,0.4)' : 'rgba(92,103,120,0.35)' },
      hoverinfo: 'skip'
    });
  }

  // Solver trajectory line + markers
  tracesUV.push({
    x: trajU,
    y: trajV,
    mode: 'lines+markers',
    name: `Solver Steps (${sol.stepsUsed})`,
    line: { color: contourOn ? '#FFFFFF' : '#1E4D8C', width: contourOn ? 2.5 : 2 },
    marker: contourOn
      ? {
          size: 6,
          color: '#161B22',
          line: { color: '#FFFFFF', width: 1.4 }
        }
      : {
          size: 7,
          color: trajStep,
          colorscale: PARULA,
          cmin: 0,
          cmax: Math.max(1, sol.stepsUsed),
          colorbar: { title: 'Step', thickness: 12, len: 0.72, x: 1.02 }
        },
    text: traj.map((p) => `Step ${p.step} | ||r|| = ${p.residualNorm.toFixed(3)}`),
    hovertemplate: '%{text}<br>u = %{x:.4f} PTNBW<br>v = %{y:.4f} PTNBW<extra></extra>'
  });

  // Initial guess marker
  tracesUV.push({
    x: [trajU[0]],
    y: [trajV[0]],
    mode: 'markers',
    name: 'Init Guess',
    marker: { size: 10, symbol: 'square', color: '#C48A14', line: { color: '#FFFFFF', width: 1.5 } }
  });

  // True target
  tracesUV.push({
    x: [uTrue / m.ptnbwU],
    y: [vTrue / m.ptnbwV],
    mode: 'markers',
    name: 'Truth',
    marker: { size: 14, symbol: 'star', color: '#157F5B', line: { color: '#FFFFFF', width: 1.4 } }
  });

  // Final ML estimate
  tracesUV.push({
    x: [sol.uHat / m.ptnbwU],
    y: [sol.vHat / m.ptnbwV],
    mode: 'markers',
    name: 'ML Solution',
    marker: { size: 11, symbol: 'diamond', color: '#C84B28', line: { color: '#FFFFFF', width: 1.5 } }
  });

  const uvSpan = contourOn ? 1.35 : 1.15;
  const uvLayout = {
    ...BASE_LAYOUT,
    title: { text: `UV Solver Path & ML Surface (SNR = ${state.singleSnrDb} dB)`, font: { size: 13.5 } },
    xaxis: {
      ...BASE_LAYOUT.xaxis,
      title: 'u / PTNBW<sub>u</sub>',
      range: [-uvSpan, uvSpan]
    },
    yaxis: {
      ...BASE_LAYOUT.yaxis,
      title: 'v / PTNBW<sub>v</sub>',
      range: [-uvSpan, uvSpan],
      scaleanchor: 'x',
      scaleratio: 1
    },
    legend: { orientation: 'h', y: -0.22, x: 0.5, xanchor: 'center', font: { size: 11 } },
    margin: { l: 55, r: 62, t: 38, b: 68 }
  };

  Plotly.react('plotSingleUV', tracesUV, uvLayout, PLOT_CONFIG);

  // Attach click-to-place target listener once
  const plotEl = $('plotSingleUV');
  if (!plotEl._clickBound) {
    plotEl._clickBound = true;
    plotEl.on('plotly_click', (evt) => {
      if (!evt || !evt.points || !evt.points.length) return;
      const pt = evt.points[0];
      if (typeof pt.x !== 'number' || typeof pt.y !== 'number') return;
      const clampedU = Math.max(-0.9, Math.min(0.9, pt.x));
      const clampedV = Math.max(-0.9, Math.min(0.9, pt.y));
      state.targetUNorm = Number(clampedU.toFixed(2));
      state.targetVNorm = Number(clampedV.toFixed(2));
      $('targetUSlider').value = state.targetUNorm;
      $('targetVSlider').value = state.targetVNorm;
      $('targetUVal').textContent = state.targetUNorm.toFixed(2);
      $('targetVVal').textContent = state.targetVNorm.toFixed(2);
      renderSingleTarget();
    });
  }

  // Companion Convergence Plot
  const stepErrors = traj.map((p) => {
    const e = Math.hypot((p.u - uTrue) / m.ptnbwU, (p.v - vTrue) / m.ptnbwV) * 100.0;
    return Math.max(e, 1e-6);
  });
  const resNorms = traj.map((p) => Math.max(p.residualNorm, 1e-8));

  const convTraces = [
    {
      x: trajStep,
      y: stepErrors,
      mode: 'lines+markers',
      name: 'AoA Error (% PTNBW)',
      line: { color: SERIES[1], width: 2.2 },
      marker: { size: 5 }
    },
    {
      x: trajStep,
      y: resNorms,
      mode: 'lines+markers',
      name: 'Residual Norm ||r||₂',
      yaxis: 'y2',
      line: { color: SERIES[0], width: 2, dash: 'dash' },
      marker: { size: 4 }
    }
  ];

  const convLayout = {
    ...BASE_LAYOUT,
    title: { text: 'Iteration Convergence (≤ 200 Steps)', font: { size: 13.5 } },
    xaxis: { ...BASE_LAYOUT.xaxis, title: 'LM Iteration Step' },
    yaxis: {
      ...BASE_LAYOUT.yaxis,
      title: 'AoA Error (% PTNBW)',
      type: state.convErrScale,
      rangemode: state.convErrScale === 'linear' ? 'tozero' : undefined,
      color: SERIES[1]
    },
    yaxis2: {
      title: 'Residual ||r||₂',
      overlaying: 'y',
      side: 'right',
      type: 'linear',
      rangemode: 'tozero',
      showgrid: false,
      color: SERIES[0]
    },
    legend: { orientation: 'h', y: -0.22, x: 0.5, xanchor: 'center', font: { size: 11 } },
    margin: { l: 58, r: 58, t: 38, b: 68 }
  };

  Plotly.react('plotSingleConv', convTraces, convLayout, PLOT_CONFIG);
}

// ============================================================================
// Plot 2: Uniform UV Grid Error Maps (U RMSE, V RMSE, Total U+V RSSE)
// ============================================================================
function renderUvGridMaps(res) {
  if (!res) return;
  lastGridResult = res;
  const m = currentArrayModel;
  const ptnbwGeom = Math.sqrt(m.ptnbwU * m.ptnbwV);
  const unit = getErrUnitLabel();

  $('kpiGridRsse').textContent = formatErr(res.avgRsse, ptnbwGeom);
  $('kpiGridCrlb').textContent = `CRLB Ref: ${formatErr(res.avgCrlbRsse, ptnbwGeom)}`;
  $('pillGridMeta').textContent = `SNR = ${res.snrDb} dB · ${res.gridN}×${res.gridN} grid · ${res.mcTrials} MC/pt`;

  const uVals = scaleErrorArray(res.rmseU, m.ptnbwU);
  const vVals = scaleErrorArray(res.rmseV, m.ptnbwV);
  const rVals = scaleErrorArray(res.rsse, ptnbwGeom);
  const biasVals = scaleErrorArray(res.biasMag, ptnbwGeom);
  const stdVals = scaleErrorArray(res.stdTot, ptnbwGeom);

  const N = res.gridN;
  const uAxis = new Array(N);
  const vAxis = new Array(N);
  for (let i = 0; i < N; i++) {
    uAxis[i] = res.targetUNorm[i];
    vAxis[i] = res.targetVNorm[i * N];
  }

  const reshape2D = (flat) => {
    const z = new Array(N);
    for (let j = 0; j < N; j++) {
      z[j] = flat.slice(j * N, (j + 1) * N);
    }
    return z;
  };

  // Beam ring reference circle at 0.75 * PTNBW
  const ringU = [];
  const ringV = [];
  for (let a = 0; a <= 64; a++) {
    const th = (2 * Math.PI * a) / 64;
    ringU.push(0.75 * Math.cos(th));
    ringV.push(0.75 * Math.sin(th));
  }

  const drawContour = (divId, title, vals, avgRaw, refPtnbw) => {
    const [zmin, zmax] = robustBounds(vals);
    const traces = [
      {
        x: uAxis,
        y: vAxis,
        z: reshape2D(vals),
        type: 'contour',
        colorscale: PARULA,
        zmin,
        zmax,
        ncontours: 18,
        contours: {
          coloring: 'fill',
          showlines: true
        },
        line: {
          color: 'rgba(255,255,255,0.28)',
          width: 0.65
        },
        colorbar: { title: unit, thickness: 12, len: 0.82 },
        hovertemplate:
          'Target u = %{x:.2f} PTNBW<br>Target v = %{y:.2f} PTNBW<br>' +
          `${title}: %{z:.3f} ${unit}<extra></extra>`
      }
    ];

    if (state.layoutType === 'ring10') {
      traces.push({
        x: ringU,
        y: ringV,
        mode: 'lines',
        name: 'Beam Ring (0.75 PTNBW)',
        line: { color: 'rgba(255,255,255,0.75)', width: 1.3, dash: 'dot' },
        hoverinfo: 'skip',
        showlegend: false
      });
    }

    const layout = {
      ...BASE_LAYOUT,
      title: {
        text: `${title} (avg ${formatErr(avgRaw, refPtnbw)})`,
        font: { size: 12.5 }
      },
      xaxis: { ...BASE_LAYOUT.xaxis, title: 'Target u / PTNBW<sub>u</sub>', range: [-0.9, 0.9] },
      yaxis: {
        ...BASE_LAYOUT.yaxis,
        title: 'Target v / PTNBW<sub>v</sub>',
        range: [-0.9, 0.9],
        scaleanchor: 'x',
        scaleratio: 1
      },
      margin: { l: 50, r: 58, t: 36, b: 46 }
    };

    Plotly.react(divId, traces, layout, PLOT_CONFIG);
  };

  if (state.gridViewMode === 'biasVar') {
    drawContour('plotGridU', '2D Systematic Bias |b|', biasVals, res.avgBiasMag, ptnbwGeom);
    drawContour('plotGridV', '2D Random Std-Dev σ', stdVals, res.avgStdTot, ptnbwGeom);
    drawContour('plotGridRSSE', 'Total U+V RSSE', rVals, res.avgRsse, ptnbwGeom);
  } else {
    drawContour('plotGridU', 'U Estimate RMSE', uVals, res.avgRmseU, m.ptnbwU);
    drawContour('plotGridV', 'V Estimate RMSE', vVals, res.avgRmseV, m.ptnbwV);
    drawContour('plotGridRSSE', 'Total U+V RSSE', rVals, res.avgRsse, ptnbwGeom);
  }
}

// ============================================================================
// Plot 3: Performance / Error Model (SNR 0-40 dB vs. Grid-Averaged RMSEs)
// ============================================================================
function renderSnrPerf(res) {
  if (!res) return;
  lastSnrResult = res;
  const m = currentArrayModel;
  const ptnbwGeom = Math.sqrt(m.ptnbwU * m.ptnbwV);
  const unit = getErrUnitLabel();

  const yU = scaleErrorArray(res.avgRmseU, m.ptnbwU);
  const yV = scaleErrorArray(res.avgRmseV, m.ptnbwV);
  const yR = scaleErrorArray(res.avgRsse, ptnbwGeom);
  const yCrlb = scaleErrorArray(res.avgCrlbRsse, ptnbwGeom);

  const traces = [
    {
      x: res.snrList,
      y: yR,
      mode: 'lines+markers',
      name: 'Avg Total U+V RSSE (ML)',
      line: { color: SERIES[0], width: 2.6 },
      marker: { size: 7 }
    },
    {
      x: res.snrList,
      y: yU,
      mode: 'lines+markers',
      name: 'Avg U RMSE (ML)',
      line: { color: SERIES[1], width: 2 },
      marker: { size: 5 }
    },
    {
      x: res.snrList,
      y: yV,
      mode: 'lines+markers',
      name: 'Avg V RMSE (ML)',
      line: { color: SERIES[2], width: 2 },
      marker: { size: 5 }
    },
    {
      x: res.snrList,
      y: yCrlb,
      mode: 'lines',
      name: 'Theoretical CRLB (Total RSSE)',
      line: { color: '#161B22', width: 2, dash: 'dash' }
    }
  ];

  const layout = {
    ...BASE_LAYOUT,
    title: {
      text: `AoA Error Model vs. Sumbeam SNR (${m.preset.shortLabel}, ${BEAM_MODELS[getSolverModelType()].label})`,
      font: { size: 13.5 }
    },
    xaxis: { ...BASE_LAYOUT.xaxis, title: 'Sumbeam SNR (dB)', range: [-0.5, 40.5] },
    yaxis: {
      ...BASE_LAYOUT.yaxis,
      title: `Grid-Averaged Error (${unit})`,
      type: 'log'
    },
    legend: { orientation: 'h', y: -0.2, x: 0.5, xanchor: 'center' },
    margin: { l: 64, r: 24, t: 38, b: 64 }
  };

  Plotly.react('plotSnrPerf', traces, layout, PLOT_CONFIG);
}

// ============================================================================
// Plot 4A: Beam Model 1D UV Cuts (2D Sinc vs. Subarray Centroid Sum)
// ============================================================================
function renderBeamCuts() {
  const m = currentArrayModel;
  const cuts = computeBeamCuts(m, 401, 3.0);

  const traces = [
    {
      x: cuts.uNorm,
      y: cuts.sincUDb,
      mode: 'lines',
      name: '2D Sinc (λ/L) — U-cut',
      line: { color: SERIES[0], width: 2.0 }
    },
    {
      x: cuts.uNorm,
      y: cuts.exactUDb,
      mode: 'lines',
      name: 'Exact Full-Element — U-cut',
      line: { color: '#161B22', width: 2.3 }
    },
    {
      x: cuts.uNorm,
      y: cuts.scs2UDb,
      mode: 'lines',
      name: 'SCS-2 (2nd-Order) — U-cut',
      line: { color: SERIES[2], width: 2.0, dash: 'dash' }
    },
    {
      x: cuts.uNorm,
      y: cuts.scsUDb,
      mode: 'lines',
      name: 'SCS — U-cut',
      line: { color: SERIES[1], width: 1.9 }
    },
    {
      x: cuts.vNorm,
      y: cuts.scsVDb,
      mode: 'lines',
      name: 'SCS — V-cut',
      line: { color: SERIES[3], width: 1.6, dash: 'dot' }
    }
  ];

  const shapes = [
    {
      type: 'line',
      x0: -1, x1: -1, y0: -55, y1: 2,
      line: { color: '#94A3B8', width: 1.2, dash: 'dot' }
    },
    {
      type: 'line',
      x0: 1, x1: 1, y0: -55, y1: 2,
      line: { color: '#94A3B8', width: 1.2, dash: 'dot' }
    },
    {
      type: 'line',
      x0: -0.75, x1: -0.75, y0: -55, y1: 2,
      line: { color: '#C48A14', width: 1.2, dash: 'dashdot' }
    },
    {
      type: 'line',
      x0: 0.75, x1: 0.75, y0: -55, y1: 2,
      line: { color: '#C48A14', width: 1.2, dash: 'dashdot' }
    }
  ];

  const layout = {
    ...BASE_LAYOUT,
    title: { text: 'Normalized Beam Pattern UV Cuts (dB)', font: { size: 13.5 } },
    xaxis: { ...BASE_LAYOUT.xaxis, title: 'Normalized Angle Offset (× PTNBW)' },
    yaxis: { ...BASE_LAYOUT.yaxis, title: 'Normalized Power Gain (dB)', range: [-52, 2] },
    shapes,
    annotations: [
      {
        x: 0.75, y: 0.5, text: '0.75 PTNBW (Ring)', showarrow: false,
        font: { size: 10.5, color: '#9A6B0A' }, xanchor: 'left', yanchor: 'bottom'
      },
      {
        x: -1.0, y: -48, text: '±1 PTNBW (Null)', showarrow: false,
        font: { size: 10.5, color: '#64748B' }, xanchor: 'right'
      }
    ],
    legend: { orientation: 'h', y: -0.22, x: 0.5, xanchor: 'center', font: { size: 11 } },
    margin: { l: 58, r: 22, t: 38, b: 68 }
  };

  Plotly.react('plotBeamCuts', traces, layout, PLOT_CONFIG);
}

// ============================================================================
// Plot 4B: 2D T1600 Array, Taper Heatmap & Subarray Centroids
// ============================================================================
function renderArrayGeometry() {
  const m = currentArrayModel;

  // Downsample 2D taper map to <= 60x60 for crisp fast rendering
  const stepX = Math.max(1, Math.floor(m.elemX / 60));
  const stepY = Math.max(1, Math.floor(m.elemY / 60));
  const xCoords = [];
  const yCoords = [];
  for (let i = 0; i < m.elemX; i += stepX) xCoords.push((i - (m.elemX - 1) / 2) * 0.5);
  for (let j = 0; j < m.elemY; j += stepY) yCoords.push((j - (m.elemY - 1) / 2) * 0.5);

  const zTaper = [];
  for (let jj = 0; jj < yCoords.length; jj++) {
    const jIdx = Math.min(m.elemY - 1, jj * stepY);
    const row = [];
    for (let ii = 0; ii < xCoords.length; ii++) {
      const iIdx = Math.min(m.elemX - 1, ii * stepX);
      row.push(m.wx[iIdx] * m.wy[jIdx]);
    }
    zTaper.push(row);
  }

  const shapes = [];
  // Subarray 90-degree partition rectangles
  for (const sa of m.subarrays) {
    shapes.push({
      type: 'rect',
      x0: sa.xMin,
      x1: sa.xMax,
      y0: sa.yMin,
      y1: sa.yMax,
      line: { color: '#FFFFFF', width: 1.8 },
      fillcolor: 'rgba(0,0,0,0)'
    });
  }

  // T1600 tile boundaries (dashed subtle border)
  const tileW = 20; // 40 * 0.5 lambda
  for (let tx = 1; tx < m.preset.tilesX; tx++) {
    const x = -m.Lx / 2 + tx * tileW;
    shapes.push({
      type: 'line',
      x0: x, x1: x, y0: -m.Ly / 2, y1: m.Ly / 2,
      line: { color: 'rgba(22,27,34,0.45)', width: 1.2, dash: 'dot' }
    });
  }
  for (let ty = 1; ty < m.preset.tilesY; ty++) {
    const y = -m.Ly / 2 + ty * tileW;
    shapes.push({
      type: 'line',
      x0: -m.Lx / 2, x1: m.Lx / 2, y0: y, y1: y,
      line: { color: 'rgba(22,27,34,0.45)', width: 1.2, dash: 'dot' }
    });
  }

  const traces = [
    {
      x: xCoords,
      y: yCoords,
      z: zTaper,
      type: 'heatmap',
      colorscale: PARULA,
      zmin: 0,
      zmax: 1,
      colorbar: { title: 'Taper', thickness: 12, len: 0.82 },
      hovertemplate: 'x = %{x:.1f}λ<br>y = %{y:.1f}λ<br>Weight = %{z:.3f}<extra></extra>'
    },
    {
      x: m.subarrays.map((s) => s.cx),
      y: m.subarrays.map((s) => s.cy),
      mode: 'markers',
      name: 'Taper-Weighted Centroids',
      marker: {
        size: 8,
        symbol: 'circle',
        color: '#C84B28',
        line: { color: '#FFFFFF', width: 1.5 }
      },
      text: m.subarrays.map(
        (s) => `SA #${s.index + 1} (${s.a + 1},${s.b + 1}) | Gain = ${s.gain.toFixed(0)} / ${s.numElems}`
      ),
      hovertemplate: '%{text}<br>Centroid: (%{x:.2f}λ, %{y:.2f}λ)<extra></extra>'
    }
  ];

  const layout = {
    ...BASE_LAYOUT,
    title: {
      text: `${m.preset.shortLabel} Aperture (${m.numSubarrays} Subarrays & Centroids)`,
      font: { size: 13.5 }
    },
    xaxis: { ...BASE_LAYOUT.xaxis, title: 'x (wavelengths λ)', range: [-m.Lx / 2, m.Lx / 2] },
    yaxis: {
      ...BASE_LAYOUT.yaxis,
      title: 'y (wavelengths λ)',
      range: [-m.Ly / 2, m.Ly / 2],
      scaleanchor: 'x',
      scaleratio: 1
    },
    shapes,
    legend: { orientation: 'h', y: -0.22, x: 0.5, xanchor: 'center', font: { size: 11 } },
    margin: { l: 58, r: 58, t: 38, b: 68 }
  };

  Plotly.react('plotArrayGeom', traces, layout, PLOT_CONFIG);
}

// ============================================================================
// Web Worker Orchestration (UV Grid + SNR Performance Sweeps)
// ============================================================================
function setProgress(visible, text = '', pct = 0) {
  const wrap = $('progressWrap');
  if (!visible) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  $('progressText').textContent = text;
  $('progressPct').textContent = `${Math.round(pct * 100)}%`;
  $('progressFill').style.width = `${Math.round(pct * 100)}%`;
}

function launchSweeps() {
  if (worker) {
    worker.terminate();
  }
  worker = new Worker(new URL('./sim-worker.js', import.meta.url), { type: 'module' });
  const jobId = ++activeJobId;

  // Keep dense 100x100 sweeps responsive by scaling MC trials cleanly
  const isDense = state.layoutType === 'dense100';
  const gridN = isDense ? Math.min(state.gridN, 7) : state.gridN;
  const gridMcTrials = isDense ? Math.min(state.gridMcTrials, 4) : state.gridMcTrials;
  const snrGridN = isDense ? 3 : 5;
  const snrMcTrials = isDense ? 3 : 10;

  const config = {
    presetId: state.presetId,
    taperType: state.taperType,
    layoutType: state.layoutType,
    includeCenter: state.includeCenter,
    truthModelType: getTruthModelType(),
    solverModelType: getSolverModelType(),
    gridSnrDb: state.gridSnrDb,
    gridN,
    gridMcTrials,
    snrStep: state.snrStep,
    snrGridN,
    snrMcTrials,
    initMode: state.initMode,
    seed: state.seed
  };

  setProgress(true, 'Running UV Grid RMSE sweep…', 0.02);

  worker.onmessage = (event) => {
    const msg = event.data;
    if (msg.jobId !== jobId) return;

    if (msg.type === 'error') {
      setProgress(false);
      console.error('Worker error:', msg.message);
      return;
    }

    if (msg.type === 'progress') {
      if (msg.task === 'uvGrid') {
        setProgress(true, 'Running UV Grid RMSE sweep…', msg.progress * 0.5);
      } else {
        setProgress(true, 'Running SNR 0–40 dB sweep…', 0.5 + msg.progress * 0.5);
      }
    }

    if (msg.type === 'result') {
      if (msg.task === 'uvGrid') {
        renderUvGridMaps(msg.result);
        setProgress(true, 'Running SNR 0–40 dB sweep…', 0.5);
        worker.postMessage({ jobId, type: 'snrSweep', config });
      } else if (msg.task === 'snrSweep') {
        renderSnrPerf(msg.result);
        setProgress(false);
      }
    }
  };

  worker.postMessage({ jobId, type: 'uvGrid', config });
}

// ============================================================================
// Wire Up Controls
// ============================================================================
function bindControls() {
  const onModelChange = () => {
    rebuildModelAndInstantPlots();
    launchSweeps();
  };

  $('presetSelect').addEventListener('change', (e) => {
    state.presetId = e.target.value;
    onModelChange();
  });

  $('taperSelect').addEventListener('change', (e) => {
    state.taperType = e.target.value;
    onModelChange();
  });

  $('beamModelSelect').addEventListener('change', (e) => {
    state.beamModel = e.target.value;
    onModelChange();
  });

  $('mismatchToggle').addEventListener('change', (e) => {
    state.mismatch = e.target.checked;
    $('mismatchRow').classList.toggle('hidden', !state.mismatch);
    onModelChange();
  });

  $('truthModelSelect').addEventListener('change', (e) => {
    state.truthModel = e.target.value;
    onModelChange();
  });

  $('layoutSelect').addEventListener('change', (e) => {
    state.layoutType = e.target.value;
    $('centerBeamRow').classList.toggle('hidden', state.layoutType === 'dense100');
    onModelChange();
  });

  $('includeCenterToggle').addEventListener('change', (e) => {
    state.includeCenter = e.target.checked;
    onModelChange();
  });

  // Single-target controls (instant update)
  $('singleSnrSlider').addEventListener('input', (e) => {
    state.singleSnrDb = Number(e.target.value);
    $('singleSnrVal').textContent = `${state.singleSnrDb} dB`;
    renderSingleTarget();
  });

  $('targetUSlider').addEventListener('input', (e) => {
    state.targetUNorm = Number(e.target.value);
    $('targetUVal').textContent = state.targetUNorm.toFixed(2);
    renderSingleTarget();
  });

  $('targetVSlider').addEventListener('input', (e) => {
    state.targetVNorm = Number(e.target.value);
    $('targetVVal').textContent = state.targetVNorm.toFixed(2);
    renderSingleTarget();
  });

  $('initModeSelect').addEventListener('change', (e) => {
    state.initMode = e.target.value;
    renderSingleTarget();
  });

  $('showContourToggle').addEventListener('change', (e) => {
    state.showContour = e.target.checked;
    renderSingleTarget();
  });

  $('rerollBtn').addEventListener('click', () => {
    state.seed = (state.seed + 137) % 100000;
    renderSingleTarget();
  });

  $('rerollUvBtn').addEventListener('click', () => {
    const uRand = Number((-0.85 + Math.random() * 1.7).toFixed(2));
    const vRand = Number((-0.85 + Math.random() * 1.7).toFixed(2));
    state.targetUNorm = uRand;
    state.targetVNorm = vRand;
    $('targetUSlider').value = uRand;
    $('targetVSlider').value = vRand;
    $('targetUVal').textContent = uRand.toFixed(2);
    $('targetVVal').textContent = vRand.toFixed(2);
    renderSingleTarget();
  });

  $('resetTargetBtn').addEventListener('click', () => {
    state.targetUNorm = 0.35;
    state.targetVNorm = -0.25;
    $('targetUSlider').value = 0.35;
    $('targetVSlider').value = -0.25;
    $('targetUVal').textContent = '0.35';
    $('targetVVal').textContent = '-0.25';
    renderSingleTarget();
  });

  // Sweep controls
  $('gridSnrSlider').addEventListener('input', (e) => {
    state.gridSnrDb = Number(e.target.value);
    $('gridSnrVal').textContent = `${state.gridSnrDb} dB`;
  });

  $('gridNSelect').addEventListener('change', (e) => {
    state.gridN = Number(e.target.value);
  });

  $('gridMcSelect').addEventListener('change', (e) => {
    state.gridMcTrials = Number(e.target.value);
  });

  $('snrStepSelect').addEventListener('change', (e) => {
    state.snrStep = Number(e.target.value);
  });

  $('unitSelect').addEventListener('change', (e) => {
    state.displayUnit = e.target.value;
    renderSingleTarget();
    if (lastGridResult) renderUvGridMaps(lastGridResult);
    if (lastSnrResult) renderSnrPerf(lastSnrResult);
  });

  $('runSweepsBtn').addEventListener('click', () => {
    launchSweeps();
  });

  // Section 2 Bias vs Variance view toggle (instant re-render, no re-sweep needed)
  const setGridMode = (mode) => {
    state.gridViewMode = mode;
    $('gridModeRmse').classList.toggle('active', mode === 'rmse');
    $('gridModeBiasVar').classList.toggle('active', mode === 'biasVar');
    if (lastGridResult) renderUvGridMaps(lastGridResult);
  };
  $('gridModeRmse').addEventListener('click', () => setGridMode('rmse'));
  $('gridModeBiasVar').addEventListener('click', () => setGridMode('biasVar'));

  // Section 1 Convergence AoA Error scale toggle (Log / Linear)
  const setConvScale = (scale) => {
    state.convErrScale = scale;
    $('convScaleLog').classList.toggle('active', scale === 'log');
    $('convScaleLin').classList.toggle('active', scale === 'linear');
    renderSingleTarget();
  };
  $('convScaleLog').addEventListener('click', () => setConvScale('log'));
  $('convScaleLin').addEventListener('click', () => setConvScale('linear'));

  // Glossary modal controls
  const modal = $('glossaryModal');
  const openGlossary = () => modal.classList.remove('hidden');
  const closeGlossary = () => modal.classList.add('hidden');
  $('openGlossaryBtn').addEventListener('click', openGlossary);
  $('closeGlossaryBtn').addEventListener('click', closeGlossary);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeGlossary();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
      closeGlossary();
    }
  });
}

// ============================================================================
// Bootstrap
// ============================================================================
bindControls();
rebuildModelAndInstantPlots();
launchSweeps();
