#!/usr/bin/env node
/**
 * Builds the standalone interactive visual proof deck:
 *   report/inverse_crime_demo.html
 *
 * Designed to convince an RF/DSP engineer in 60 seconds why testing SCS w/o sub_loss
 * against itself ("the inverse crime") falsely appears to ride the CRB out to 40 dB,
 * and why subarray off-boresight loss correction (SCS w/ sub_loss) is required against
 * physical full-element truth.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const metricsPath = path.join(rootDir, 'report', 'inverse_crime_metrics.json');
const outHtmlPath = path.join(rootDir, 'report', 'inverse_crime_demo.html');

const metrics = JSON.parse(fs.readFileSync(metricsPath, 'utf8'));
const h = metrics.headline;
const safeJson = JSON.stringify(metrics).replace(/<\/script/gi, '<\\/script');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>The Inverse Crime in AoA Sims: Why SCS Needs Subarray Off-Boresight Loss</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23C84B28'/%3E%3Ctext x='16' y='21' text-anchor='middle' fill='%23FFFFFF' font-family='sans-serif' font-size='12' font-weight='700'%3EIC%3C/text%3E%3C/svg%3E" />
  <script src="https://cdn.plot.ly/plotly-2.35.2.min.js"></script>
  <style>
    :root {
      --bg: #F6F7F9;
      --surface: #FFFFFF;
      --ink: #161B22;
      --muted: #5C6778;
      --border: #E5E7EB;
      --accent: #1E4D8C;
      --accent-soft: #EBF2FA;
      --warn: #C84B28;
      --warn-soft: #FDECE8;
      --ok: #157F5B;
      --ok-soft: #E8F6F1;
      --gold: #C48A14;
      --gold-soft: #FEF6E4;
      --shadow: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif;
      font-size: 15px;
      line-height: 1.58;
    }
    .page { max-width: 1140px; margin: 0 auto; padding: 26px 24px 60px; }
    .hero {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 24px 28px;
      box-shadow: var(--shadow);
      margin-bottom: 18px;
    }
    .tags { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
    .tag {
      font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
      padding: 3px 9px; border-radius: 99px;
    }
    .tag-warn { background: var(--warn-soft); color: var(--warn); }
    .tag-blue { background: var(--accent-soft); color: var(--accent); }
    .tag-ok { background: var(--ok-soft); color: var(--ok); }
    .tag-gray { background: #F1F5F9; color: var(--muted); }
    h1 { margin: 0 0 8px; font-size: 25px; line-height: 1.25; letter-spacing: -0.02em; }
    .lead { margin: 0 0 16px; color: var(--muted); max-width: 84ch; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 14px;
    }
    .kpi {
      background: #F8FAFC;
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 12px 14px;
    }
    .kpi.trap { background: var(--gold-soft); border-color: #F2D79B; }
    .kpi.warn { background: var(--warn-soft); border-color: #F4C7BA; }
    .kpi.ok { background: var(--ok-soft); border-color: #B7E4D4; }
    .kpi-label {
      display: block; font-size: 11px; font-weight: 700; text-transform: uppercase;
      letter-spacing: 0.05em; color: var(--muted);
    }
    .kpi-val { display: block; font-size: 20px; font-weight: 800; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .kpi-sub { display: block; font-size: 12px; color: var(--muted); margin-top: 2px; }
    .switcher-bar {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px;
      background: #F8FAFC; border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px;
    }
    .switcher-label { font-size: 12.5px; font-weight: 700; color: var(--ink); }
    .seg { display: inline-flex; background: #E2E8F0; border-radius: 99px; padding: 3px; gap: 3px; flex-wrap: wrap; }
    .seg-btn {
      border: none; background: transparent; color: var(--muted);
      font-size: 12.5px; font-weight: 600; padding: 5px 13px; border-radius: 99px; cursor: pointer;
    }
    .seg-btn.active { background: var(--accent); color: #FFFFFF; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 22px 24px;
      box-shadow: var(--shadow);
      margin-bottom: 18px;
    }
    .card-head {
      display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 10px;
      margin-bottom: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--border);
    }
    .card-head h2 { margin: 0; font-size: 17.5px; letter-spacing: -0.01em; }
    p { margin: 0 0 12px; max-width: 86ch; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    .plot { width: 100%; height: 410px; min-width: 0; }
    .plot-sm { height: 345px; }
    .caption { font-size: 12.5px; color: var(--muted); margin-top: 6px; }
    .callout {
      background: var(--warn-soft); border-left: 4px solid var(--warn);
      border-radius: 0 8px 8px 0; padding: 12px 16px; margin: 12px 0; font-size: 14px;
    }
    .callout.ok { background: var(--ok-soft); border-left-color: var(--ok); }
    .checklist { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 10px; }
    .check-item {
      background: #F8FAFC; border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; font-size: 13.5px;
    }
    .check-item strong { display: block; color: var(--accent); margin-bottom: 4px; }
    code { background: var(--accent-soft); color: #163A6B; padding: 1px 5px; border-radius: 4px; font-size: 13px; }
    .receipt {
      background: #F8FAFC; border: 1px solid var(--border); border-radius: 10px;
      padding: 14px 18px; font-size: 12px; color: var(--muted);
    }
    .receipt-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 16px; margin-top: 6px; }
    @media (max-width: 960px) {
      .kpi-grid, .grid-2, .grid-3, .checklist, .receipt-grid { grid-template-columns: 1fr; }
    }
    @media print {
      body { background: #FFFFFF; font-size: 12px; }
      .page { max-width: none; padding: 0; }
      .card, .hero { box-shadow: none; break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="page">
    <header class="hero">
      <div class="tags">
        <span class="tag tag-warn">Simulation Bug / Inverse Crime Proof</span>
        <span class="tag tag-blue">Physics Simulation + CRB Reference</span>
        <span class="tag tag-ok">2D Sinc vs. SCS w/o sub_loss vs. SCS w/ sub_loss</span>
      </div>
      <h1>Why <code>SCS w/o sub_loss</code> Appears to Ride the CRB Out to 40 dB (and Why It Doesn't)</h1>
      <p class="lead">
        When a simulation generates synthetic beam data using the same point-source subarray model that the estimator solves with, model mismatch drops to zero by construction. Replacing synthetic truth with an independent full-element array immediately exposes the hidden subarray off-boresight loss floor.
      </p>

      <div class="kpi-grid">
        <div class="kpi trap">
          <span class="kpi-label">Inverse-Crime Sim (40 dB)</span>
          <strong class="kpi-val" id="kpiTrap" data-metric="headline.t35_40dB_inverseCrimeScsNoLossPct">${h.t35_40dB_inverseCrimeScsNoLossPct.toFixed(2)}% PTNBW</strong>
          <span class="kpi-sub">SCS w/o sub_loss tested on itself (illusion)</span>
        </div>
        <div class="kpi warn">
          <span class="kpi-label">Exact Truth: SCS w/o sub_loss</span>
          <strong class="kpi-val" id="kpiNoLoss" data-metric="headline.t35_40dB_exactScsNoLossPct">${h.t35_40dB_exactScsNoLossPct.toFixed(2)}% PTNBW</strong>
          <span class="kpi-sub">Real bias floor at 40 dB SNR (breaks CRB)</span>
        </div>
        <div class="kpi ok">
          <span class="kpi-label">Exact Truth: SCS w/ sub_loss</span>
          <strong class="kpi-val" id="kpiWithLoss" data-metric="headline.t35_40dB_exactScsWithLossPct">${h.t35_40dB_exactScsWithLossPct.toFixed(2)}% PTNBW</strong>
          <span class="kpi-sub">Restores near-CRB tracking to 40 dB</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">Exact-Array CRB (40 dB)</span>
          <strong class="kpi-val" id="kpiCrb" data-metric="headline.t35_40dB_crbPct">${h.t35_40dB_crbPct.toFixed(2)}% PTNBW</strong>
          <span class="kpi-sub">2D Sinc floor: <span id="kpiSinc" data-metric="headline.t35_40dB_exactSincPct">${h.t35_40dB_exactSincPct.toFixed(1)}%</span> PTNBW</span>
        </div>
      </div>

      <div class="switcher-bar">
        <span class="switcher-label">Switch Array / Taper Scenario (updates all figures live):</span>
        <div class="seg" role="group" aria-label="Scenario selector">
          <button class="seg-btn active" data-sc="2x2_t35" type="button">2×2 T1600 · Taylor 35 dB</button>
          <button class="seg-btn" data-sc="5x5_t35" type="button">5×5 T1600 · Taylor 35 dB</button>
          <button class="seg-btn" data-sc="2x2_unif" type="button">2×2 T1600 · Uniform (Zero Taper!)</button>
        </div>
      </div>
    </header>

    <!-- Figure 1: Side-by-side SNR vs Estimator RMSE (The Smoking Gun) -->
    <section class="card">
      <div class="card-head">
        <h2>1. The Smoking Gun: SNR (0–40 dB) vs. Estimator RMSE</h2>
        <div class="tags">
          <span class="tag tag-warn">Left: Inverse-Crime Truth</span>
          <span class="tag tag-ok">Right: Independent Full-Element Truth</span>
        </div>
      </div>
      <p>
        Both panels run the exact same three nonlinear least-squares solvers across the inner mainlobe from zero to forty decibels SNR. The only change between left and right is whether synthetic measurements come from the simplified subarray model or from the real full-element array.
      </p>
      <div class="grid-2">
        <div class="plot" id="plotSnrCrime"></div>
        <div class="plot" id="plotSnrExact"></div>
      </div>
      <p class="caption">
        Figure 1 (Physics Simulation + Analytical Bound): On the left, testing against the uncorrected centroid model creates the illusion of riding the lower bound to 40 dB while making the corrected model look broken. On the right, independent full-element truth flips the story: the uncorrected model hits a permanent plateau above 20 dB, while adding subarray loss tracks the bound.
      </p>
      <div class="callout ok">
        <strong>Try clicking "2×2 T1600 · Uniform (Zero Taper!)" above:</strong> Even with zero amplitude taper, <code>SCS w/o sub_loss</code> still breaks away from the CRB above 25 dB because every physical subarray still has a finite aperture width and off-boresight roll-off.
      </div>
    </section>

    <!-- Figure 2: Why It Happens (Subarray Off-Boresight Loss in dB) -->
    <section class="card">
      <div class="card-head">
        <h2>2. Why It Happens: Missing Subarray Off-Boresight Loss (dB)</h2>
        <span class="tag tag-blue">Physics Simulation · Vertical Principal Cut</span>
      </div>
      <p>
        Treating each subarray as an isotropic point at its phase center drops the subarray's own directional roll-off away from boresight. Because the beam ring sits at three-quarters of a beamwidth off center, omitting subarray loss makes the modeled beam amplitude over a decibel too hot at the ring, biasing every angle estimate.
      </p>
      <div class="grid-2">
        <div class="plot" id="plotCutAbs"></div>
        <div class="plot" id="plotCutErr"></div>
      </div>
      <p class="caption">
        Figure 2 (Physics Simulation): Left — Vertical beam gain versus offset for exact full-element truth and the three candidate models. Right — Signed gain error relative to exact full-element truth showing the positive off-boresight overshoot of SCS w/o sub_loss versus near-zero error for SCS w/ sub_loss.
      </p>
    </section>

    <!-- Figure 3: 2D Spatial RMSE Maps at 35 dB SNR -->
    <section class="card">
      <div class="card-head">
        <h2>3. Where the Bias Lives: 2D RMSE Maps at 35 dB SNR (Exact Element Truth)</h2>
        <span class="tag tag-blue">Physics Simulation · 15×15 UV Grid · 15 MC</span>
      </div>
      <p>
        At high signal-to-noise ratio, thermal noise shrinks near one percent of a beamwidth and model mismatch stands out clearly across the two-dimensional mainlobe. Notice how the uncorrected centroid model develops bright off-boresight error lobes along the coarser vertical subarray axis, while adding subarray loss flattens the error map.
      </p>
      <div class="grid-3">
        <div class="plot plot-sm" id="plotMapSinc"></div>
        <div class="plot plot-sm" id="plotMapNoLoss"></div>
        <div class="plot plot-sm" id="plotMapWithLoss"></div>
      </div>
      <p class="caption">
        Figure 3 (Physics Simulation): Filled Parula error contours across the inner mainlobe at 35 dB under independent full-element truth compare the sinc model (left), uncorrected centroid model (center), and subarray-loss corrected model (right).
      </p>
    </section>

    <!-- 5-Minute Verification Checklist + Receipt -->
    <section class="card">
      <div class="card-head">
        <h2>4. Five-Minute Test to Check Any AoA Sim for the Inverse Crime</h2>
        <span class="tag tag-gray">Diagnostic Protocol</span>
      </div>
      <div class="checklist">
        <div class="check-item">
          <strong>1. Decouple Truth From Solver</strong>
          Generate synthetic I/Q beam measurements by summing individual elements (or importing measured/HFSS subarray patterns), never by calling the solver's own <code>evalBeam()</code> function.
        </div>
        <div class="check-item">
          <strong>2. Run One Noiseless Target</strong>
          Place a single noiseless target at <code>(u, v) = (0.5, 0.7) × PTNBW</code>. If your estimator returns nonzero error (several percent of a beamwidth), you have a real model-mismatch floor that will cap high-SNR performance.
        </div>
        <div class="check-item">
          <strong>3. Check 30–40 dB SNR Slope</strong>
          On a log-RMSE vs. SNR plot, a truly unbiased model drops at <code>−10 dB / decade</code> along the CRB all the way to 40 dB. Any flattening above 20 dB reveals unmodeled subarray off-boresight loss.
        </div>
      </div>

      <div class="receipt" style="margin-top:16px;">
        <strong>Reproducibility Receipt</strong>
        <div class="receipt-grid" id="receiptGrid"></div>
      </div>
    </section>
  </div>

  <script id="metrics-data" type="application/json">${safeJson}</script>
  <script>
    const M = JSON.parse(document.getElementById('metrics-data').textContent);
    const PARULA = [
      [0.0, '#352A87'], [0.2, '#0F6CD6'], [0.4, '#1AA0B2'],
      [0.6, '#6EBE74'], [0.8, '#F6C437'], [1.0, '#F9FB0E']
    ];
    const CFG = { responsive: true, displaylogo: false, displayModeBar: false };
    const BASE = {
      paper_bgcolor: '#FFFFFF',
      plot_bgcolor: '#FFFFFF',
      font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif', color: '#161B22', size: 12 },
      xaxis: { gridcolor: '#E8E5DD', zerolinecolor: '#CBD5E1' },
      yaxis: { gridcolor: '#E8E5DD', zerolinecolor: '#CBD5E1' }
    };

    const COL_SINC = '#C84B28';
    const COL_NOLOSS = '#C48A14';
    const COL_WITHLOSS = '#157F5B';
    const COL_EXACT = '#161B22';

    function renderScenario(scId) {
      const sc = M.scenarios[scId];

      // Update KPI cards
      document.getElementById('kpiTrap').textContent = sc.at40dB.inverseCrimeScsNoLossPct.toFixed(2) + '% PTNBW';
      document.getElementById('kpiNoLoss').textContent = sc.at40dB.exactScsNoLossPct.toFixed(2) + '% PTNBW';
      document.getElementById('kpiWithLoss').textContent = sc.at40dB.exactScsWithLossPct.toFixed(2) + '% PTNBW';
      document.getElementById('kpiCrb').textContent = sc.at40dB.crbPct.toFixed(2) + '% PTNBW';
      document.getElementById('kpiSinc').textContent = sc.at40dB.exactSincPct.toFixed(1) + '%';

      // Figure 1: Side-by-side SNR vs Estimator RMSE
      const plotSnr = (divId, title, dataObj) => {
        Plotly.react(divId, [
          { x: sc.snrDb, y: dataObj.sinc, mode: 'lines+markers', name: '2D Sinc', line: { color: COL_SINC, width: 2.3 }, marker: { size: 5 } },
          { x: sc.snrDb, y: dataObj.scsNoLoss, mode: 'lines+markers', name: 'SCS w/o sub_loss', line: { color: COL_NOLOSS, width: 2.6 }, marker: { size: 6 } },
          { x: sc.snrDb, y: dataObj.scsWithLoss, mode: 'lines+markers', name: 'SCS w/ sub_loss', line: { color: COL_WITHLOSS, width: 2.6 }, marker: { size: 6 } },
          { x: sc.snrDb, y: dataObj.crb, mode: 'lines', name: 'CRB', line: { color: COL_EXACT, width: 2.0, dash: 'dash' } }
        ], {
          ...BASE,
          title: { text: title, font: { size: 13 } },
          xaxis: { ...BASE.xaxis, title: 'Sumbeam SNR (dB)', range: [-0.5, 40.5] },
          yaxis: { ...BASE.yaxis, title: 'Estimator RMSE (% PTNBW)', type: 'log', range: [-0.35, 2.2] },
          legend: { orientation: 'h', y: -0.22, x: 0.5, xanchor: 'center', font: { size: 11 } },
          margin: { l: 60, r: 18, t: 40, b: 74 }
        }, CFG);
      };

      plotSnr('plotSnrCrime', 'INVERSE CRIME: Truth = SCS w/o sub_loss', sc.snrInverseCrime);
      plotSnr('plotSnrExact', 'PHYSICAL TRUTH: Exact Full-Element Array', sc.snrExactTruth);

      // Figure 2: 1D Vertical Cut & Signed Gain Error
      const vc = sc.vCut;
      Plotly.react('plotCutAbs', [
        { x: vc.vAxis, y: vc.exactDb, mode: 'lines', name: 'Exact Full-Element Truth', line: { color: COL_EXACT, width: 2.8 } },
        { x: vc.vAxis, y: vc.sincDb, mode: 'lines', name: '2D Sinc', line: { color: COL_SINC, width: 2.0, dash: 'dot' } },
        { x: vc.vAxis, y: vc.scsNoLossDb, mode: 'lines', name: 'SCS w/o sub_loss', line: { color: COL_NOLOSS, width: 2.2 } },
        { x: vc.vAxis, y: vc.scsWithLossDb, mode: 'lines', name: 'SCS w/ sub_loss', line: { color: COL_WITHLOSS, width: 2.2, dash: 'dash' } }
      ], {
        ...BASE,
        title: { text: 'Vertical Beam Cut (0 to 1.15 PTNBW)', font: { size: 13 } },
        xaxis: { ...BASE.xaxis, title: 'Offset Δv / PTNBW<sub>v</sub>' },
        yaxis: { ...BASE.yaxis, title: 'Normalized Gain (dB)', range: [-24, 1] },
        shapes: [{ type: 'line', x0: 0.75, x1: 0.75, y0: -24, y1: 1, line: { color: '#94A3B8', width: 1.2, dash: 'dashdot' } }],
        annotations: [{ x: 0.75, y: -22, text: '0.75 Ring', showarrow: false, xanchor: 'left', font: { size: 10.5, color: '#5C6778' } }],
        legend: { orientation: 'h', y: -0.22, x: 0.5, xanchor: 'center', font: { size: 10.5 } },
        margin: { l: 56, r: 18, t: 40, b: 74 }
      }, CFG);

      Plotly.react('plotCutErr', [
        { x: vc.vAxis, y: vc.errSincDb, mode: 'lines', name: '2D Sinc − Exact', line: { color: COL_SINC, width: 2.0, dash: 'dot' } },
        { x: vc.vAxis, y: vc.errNoLossDb, mode: 'lines', name: 'SCS w/o sub_loss − Exact', line: { color: COL_NOLOSS, width: 2.5 } },
        { x: vc.vAxis, y: vc.errWithLossDb, mode: 'lines', name: 'SCS w/ sub_loss − Exact', line: { color: COL_WITHLOSS, width: 2.5 } }
      ], {
        ...BASE,
        title: { text: 'Off-Boresight Gain Error (Model − Exact Truth)', font: { size: 13 } },
        xaxis: { ...BASE.xaxis, title: 'Offset Δv / PTNBW<sub>v</sub>' },
        yaxis: { ...BASE.yaxis, title: 'Amplitude Error (dB)', range: [-6, 3.5] },
        shapes: [
          { type: 'line', x0: 0, x1: 1.15, y0: 0, y1: 0, line: { color: '#161B22', width: 1.1, dash: 'dot' } },
          { type: 'line', x0: 0.75, x1: 0.75, y0: -6, y1: 3.5, line: { color: '#94A3B8', width: 1.2, dash: 'dashdot' } }
        ],
        legend: { orientation: 'h', y: -0.22, x: 0.5, xanchor: 'center', font: { size: 10.5 } },
        margin: { l: 56, r: 18, t: 40, b: 74 }
      }, CFG);

      // Figure 3: 2D High-SNR (35 dB) RMSE Maps
      const mp = sc.maps35dB;
      const ringU = [], ringV = [];
      for (let a = 0; a <= 64; a++) {
        const th = (2 * Math.PI * a) / 64;
        ringU.push(0.75 * Math.cos(th));
        ringV.push(0.75 * Math.sin(th));
      }
      const p98 = (g) => {
        const f = g.flat().filter(Number.isFinite).sort((a, b) => a - b);
        return f[Math.floor(0.98 * (f.length - 1))] || 1;
      };
      const drawMap = (divId, title, zGrid, zmax) => {
        Plotly.react(divId, [
          {
            x: mp.axis, y: mp.axis, z: zGrid, type: 'contour', colorscale: PARULA,
            zmin: 0, zmax, ncontours: 16,
            contours: { coloring: 'fill', showlines: true },
            line: { color: 'rgba(255,255,255,0.28)', width: 0.65 },
            colorbar: { title: '% PTNBW', thickness: 11, len: 0.8 },
            hovertemplate: 'u=%{x:.2f}, v=%{y:.2f}<br>RMSE=%{z:.2f}% PTNBW<extra></extra>'
          },
          { x: ringU, y: ringV, mode: 'lines', showlegend: false, hoverinfo: 'skip', line: { color: 'rgba(255,255,255,0.75)', width: 1.2, dash: 'dot' } }
        ], {
          ...BASE,
          title: { text: title, font: { size: 12.2 } },
          xaxis: { ...BASE.xaxis, title: 'Target u / PTNBW', range: [-0.9, 0.9] },
          yaxis: { ...BASE.yaxis, title: 'Target v / PTNBW', range: [-0.9, 0.9], scaleanchor: 'x', scaleratio: 1 },
          margin: { l: 48, r: 58, t: 38, b: 46 }
        }, CFG);
      };

      const sharedScsMax = Math.max(p98(mp.scsNoLoss2D), p98(mp.scsWithLoss2D));
      drawMap('plotMapSinc', '2D Sinc (avg ' + mp.sincAvgPct.toFixed(1) + '%)', mp.sinc2D, p98(mp.sinc2D));
      drawMap('plotMapNoLoss', 'SCS w/o sub_loss (avg ' + mp.scsNoLossAvgPct.toFixed(2) + '%)', mp.scsNoLoss2D, sharedScsMax);
      drawMap('plotMapWithLoss', 'SCS w/ sub_loss (avg ' + mp.scsWithLossAvgPct.toFixed(2) + '%)', mp.scsWithLoss2D, sharedScsMax);
    }

    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderScenario(btn.dataset.sc);
      });
    });

    // Receipt
    const rec = M.receipt;
    const recEl = document.getElementById('receiptGrid');
    for (const [k, v] of [
      ['Script', '<code>' + rec.script + '</code>'],
      ['Code Hash', '<code>' + rec.code_hash + '</code> (Node ' + rec.nodeVersion + ')'],
      ['Host Hardware', rec.hardware],
      ['Generated UTC', rec.timestamp],
      ['Fixed Seeds', '<code>' + JSON.stringify(rec.seeds) + '</code>'],
      ['Provenance', rec.provenance]
    ]) {
      const d = document.createElement('div');
      d.innerHTML = '<strong>' + k + ':</strong> ' + v;
      recEl.appendChild(d);
    }

    renderScenario('2x2_t35');
  </script>
</body>
</html>
`;

fs.writeFileSync(outHtmlPath, html);
console.log(`Built ${outHtmlPath} (${(fs.statSync(outHtmlPath).size / 1024).toFixed(1)} KB)`);
