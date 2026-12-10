#!/usr/bin/env node
/**
 * Builds the standalone, self-contained interactive HTML technical report:
 *   report/aoa_sinc_to_scs_report.html
 *
 * Hydrates all KPI cards, tables, and Plotly.js figures directly from report/metrics.json
 * (independent exact element-level truth, equal-total-energy beam budget, 300-run JIT warmup).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const metricsPath = path.join(rootDir, 'report', 'metrics.json');
const outHtmlPath = path.join(rootDir, 'report', 'aoa_sinc_to_scs_report.html');

const metricsRaw = fs.readFileSync(metricsPath, 'utf8');
const metrics = JSON.parse(metricsRaw);

const bv35 = metrics.heroBiasVarianceMaps.taylor35;
const b64 = metrics.tradeStudies.beamBudget[1];

const safeJson = JSON.stringify(metrics).replace(/<\/script/gi, '<\\/script');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Phased-Array Angle of Arrival: Fixing Taper &amp; Subarray Mismatch (2D Sinc to SCS)</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%231E4D8C'/%3E%3Ctext x='16' y='21' text-anchor='middle' fill='%23FFFFFF' font-family='sans-serif' font-size='13' font-weight='700'%3EAoA%3C/text%3E%3C/svg%3E" />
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
      --radius: 10px;
      --shadow: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif;
      font-size: 15px;
      line-height: 1.6;
    }
    .page {
      max-width: 1120px;
      margin: 0 auto;
      padding: 28px 24px 64px;
    }
    .hero-header {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 26px 28px;
      box-shadow: var(--shadow);
      margin-bottom: 22px;
    }
    .eyebrow {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
    .tag {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 3px 9px;
      border-radius: 99px;
    }
    .tag-blue { background: var(--accent-soft); color: var(--accent); }
    .tag-green { background: var(--ok-soft); color: var(--ok); }
    .tag-gray { background: #F1F5F9; color: var(--muted); }
    h1 {
      margin: 0 0 8px;
      font-size: 26px;
      line-height: 1.25;
      letter-spacing: -0.02em;
    }
    .subtitle {
      margin: 0;
      color: var(--muted);
      font-size: 15px;
      max-width: 82ch;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin: 18px 0 12px;
    }
    .kpi-card {
      background: #F8FAFC;
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 12px 14px;
    }
    .kpi-card.highlight-warn { background: var(--warn-soft); border-color: #F4C7BA; }
    .kpi-card.highlight-ok { background: var(--ok-soft); border-color: #B7E4D4; }
    .kpi-label {
      display: block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
    }
    .kpi-value {
      display: block;
      font-size: 20px;
      font-weight: 800;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }
    .kpi-sub {
      display: block;
      font-size: 12px;
      color: var(--muted);
      margin-top: 2px;
    }
    .glossary-strip {
      background: #F8FAFC;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 9px 13px;
      font-size: 12.5px;
      color: var(--muted);
    }
    .glossary-strip strong { color: var(--ink); }
    .section {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 24px 26px;
      box-shadow: var(--shadow);
      margin-bottom: 20px;
    }
    .sec-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 12px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }
    .sec-head h2 { margin: 0; font-size: 18px; letter-spacing: -0.01em; }
    .sub-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin: 22px 0 6px;
    }
    .sub-head h3 { margin: 0; font-size: 15.5px; }
    .prov-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    p { margin: 0 0 12px; max-width: 86ch; }
    ul { margin: 6px 0 14px; padding-left: 20px; }
    li { margin-bottom: 6px; }
    code {
      background: var(--accent-soft);
      color: #163A6B;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 13px;
    }
    .callout {
      background: #F8FAFC;
      border-left: 4px solid var(--accent);
      border-radius: 0 8px 8px 0;
      padding: 12px 16px;
      margin: 14px 0;
      font-size: 14px;
    }
    .howto-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
      margin: 12px 0 16px;
    }
    .howto-item {
      background: #F8FAFC;
      border: 1px solid #E2E8F0;
      border-radius: 8px;
      padding: 11px 13px;
      font-size: 13.5px;
      color: var(--muted);
    }
    .howto-item strong { display: block; color: var(--ink); margin-bottom: 3px; }
    .toggle-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      margin: 12px 0 10px;
    }
    .seg-toggle {
      display: inline-flex;
      background: #F1F5F9;
      border: 1px solid #CBD5E1;
      border-radius: 99px;
      padding: 3px;
      gap: 3px;
    }
    .seg-btn {
      border: none;
      background: transparent;
      color: var(--muted);
      font-size: 12.5px;
      font-weight: 600;
      padding: 4px 12px;
      border-radius: 99px;
      cursor: pointer;
    }
    .seg-btn.active { background: var(--accent); color: #FFFFFF; }
    .plot-grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
      margin: 10px 0 6px;
    }
    .plot-grid-3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin: 10px 0 6px;
    }
    .plot-box { width: 100%; height: 390px; min-width: 0; }
    .plot-square { height: 345px; }
    .plot-wide { height: 380px; }
    .fig-caption { font-size: 12.5px; color: var(--muted); margin-top: 6px; }
    .table-meta { font-size: 12px; color: var(--muted); margin-bottom: 6px; }
    .table-wrap { overflow-x: auto; margin: 6px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
    th {
      background: #F8FAFC;
      font-size: 11.5px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    td.num, th.num { text-align: right; }
    tr.highlight-row td { background: #F8FAFC; font-weight: 600; }
    .pill-ok {
      display: inline-block;
      background: var(--ok-soft);
      color: var(--ok);
      font-weight: 700;
      font-size: 11.5px;
      padding: 2px 7px;
      border-radius: 99px;
    }
    .pill-warn {
      display: inline-block;
      background: var(--warn-soft);
      color: var(--warn);
      font-weight: 700;
      font-size: 11.5px;
      padding: 2px 7px;
      border-radius: 99px;
    }
    .receipt {
      background: #F8FAFC;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px 20px;
      font-size: 12.5px;
      color: var(--muted);
    }
    .receipt h3 {
      margin: 0 0 8px;
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--ink);
    }
    .receipt-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px 18px;
    }
    @media (max-width: 960px) {
      .kpi-grid, .plot-grid-3, .plot-grid-2, .howto-grid, .receipt-grid { grid-template-columns: 1fr; }
    }
    @media print {
      body { background: #FFFFFF; font-size: 12px; }
      .page { max-width: none; padding: 0; }
      .section, .hero-header { box-shadow: none; break-inside: avoid; page-break-inside: avoid; }
      .toggle-bar { display: none; }
    }
  </style>
</head>
<body>
  <div class="page">
    <!-- Hero Header & Executive Summary -->
    <header class="hero-header">
      <div class="eyebrow">
        <span class="tag tag-blue">RF &amp; DSP Engineering Brief</span>
        <span class="tag tag-green">Independent Full-Element Ground Truth</span>
        <span class="tag tag-gray">Hero Array: 2×2 T1600 (8 Subarrays)</span>
      </div>
      <h1>Angle-of-Arrival Estimation &amp; the 2D Sinc to Subarray Centroid Sum Fix</h1>
      <p class="subtitle">
        A concise walkthrough of coherent phased-array angle estimation for RF and DSP engineers. Evaluated against an independent full-element tapered array model, an ideal 2D Sinc solver hits a severe systematic bias floor while the Subarray Centroid Sum model cuts radial error by five to six times.
      </p>

      <div class="kpi-grid">
        <div class="kpi-card highlight-warn">
          <span class="kpi-label">2D Sinc Systematic Bias</span>
          <strong class="kpi-value" id="kpiSincBias" data-metric="heroBiasVarianceMaps.taylor35.sinc.avgBiasPct">${bv35.sinc.avgBiasPct.toFixed(1)}% PTNBW</strong>
          <span class="kpi-sub">Total RSSE: <span data-metric="heroBiasVarianceMaps.taylor35.sinc.avgRssePct">${bv35.sinc.avgRssePct.toFixed(1)}%</span> (2×2 Taylor 35 dB)</span>
        </div>
        <div class="kpi-card highlight-ok">
          <span class="kpi-label">SCS → SCS-C3 Residual Bias</span>
          <strong class="kpi-value" id="kpiScs2Bias" data-metric="heroBiasVarianceMaps.taylor35.scs2.avgBiasPct">${bv35.scs2.avgBiasPct.toFixed(2)}% PTNBW</strong>
          <span class="kpi-sub">SCS: <span data-metric="heroBiasVarianceMaps.taylor35.scs.avgBiasPct">${bv35.scs.avgBiasPct.toFixed(2)}%</span> · SCS-C3 RSSE: <span data-metric="heroBiasVarianceMaps.taylor35.scs2.avgRssePct">${bv35.scs2.avgRssePct.toFixed(2)}%</span></span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Exact-Array CRLB Floor</span>
          <strong class="kpi-value" id="kpiCrlb" data-metric="heroBiasVarianceMaps.taylor35.scs.avgCrlbPct">${bv35.scs.avgCrlbPct.toFixed(2)}% PTNBW</strong>
          <span class="kpi-sub">25 dB Post-Taper Peak SNR · Ring of 10</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">64-Beam Equal-Energy Best</span>
          <strong class="kpi-value" id="kpiBudget64" data-metric="headline.rings64EqEnergyRssePct">${b64.rssePct.toFixed(2)}% PTNBW</strong>
          <span class="kpi-sub" id="kpiBudget64Sub">Beats 10-beam &amp; 100×100 at fixed energy</span>
        </div>
      </div>

      <div class="glossary-strip">
        <strong>Key Terms:</strong> <code>PTNBW</code> = uniform-aperture peak-to-null beamwidth (<code>λ/L</code>, half of null-to-null width <code>NNBW</code>); <code>RSSE</code> = Root Sum of Squared Errors (2D radial error); <code>Sumbeam SNR</code> = post-taper single-beam peak signal-to-noise ratio (excluding taper aperture loss of 0.86 dB for Taylor 25 dB and 1.85 dB for Taylor 35 dB); <code>CRLB</code> = exact profiled Cramér-Rao Lower Bound.
      </div>
    </header>

    <!-- Section 1: AoA Primer & How to Read the 2D ML Contour -->
    <section class="section">
      <div class="sec-head">
        <h2>1. Angle-of-Arrival Primer for RF &amp; DSP Engineers</h2>
        <div class="prov-row">
          <span class="tag tag-blue">Physics Simulation</span>
          <span class="tag tag-gray">6,400-Element Truth · Taylor 35 dB · 20 dB SNR</span>
        </div>
      </div>

      <p>
        If you already work with complex baseband signals and Fourier transforms, phased-array angle estimation maps directly onto familiar tools. A planar antenna array samples an incoming plane wave in space just as an ADC samples a waveform in time.
      </p>
      <ul>
        <li><strong>Sine-space UV is 2D spatial frequency:</strong> Direction cosines <code>u</code> and <code>v</code> act as normalized spatial frequencies. Steering a beam to <code>(u_k, v_k)</code> is a spatial frequency shift, and the uniform peak-to-null beamwidth (<code>λ/L</code>) is the spatial equivalent of one DFT bin width.</li>
        <li><strong>Aperture tapers are spatial FFT windows:</strong> Weighting outer elements with a Taylor window suppresses spatial sidelobes while widening the mainlobe, identical to applying a window before a time-domain FFT.</li>
        <li><strong>Coherent ML / NLLS is a multi-beam matched filter:</strong> Given complex outputs <code>y</code> across pointed beams, the estimator finds the angle maximizing normalized matched-filter energy <code>|b(u, v)^H y|² / ‖b(u, v)‖²</code>. Unknown complex target amplitude and phase are profiled out analytically, and Levenberg-Marquardt solves the remaining 2D search from boresight <code>(0, 0)</code>.</li>
      </ul>

      <div class="callout">
        <strong>How to read the 2D ML Likelihood Contour plots below:</strong> Both panels evaluate the exact same noisy measurement vector generated from the full 6,400-element tapered aperture. The left panel solves with the mismatched <code>2D Sinc</code> model; the right panel solves with the fixed <code>SCS</code> model.
      </div>

      <div class="howto-grid">
        <div class="howto-item">
          <strong>1. Bright Yellow Peak (0 dB)</strong>
          Marks the global Maximum Likelihood peak where the modeled beam vector best aligns with the received complex beam outputs.
        </div>
        <div class="howto-item">
          <strong>2. Contour Shape &amp; Basin Width</strong>
          Tight contours indicate steep curvature and low estimation variance. Elongated contours show higher angular uncertainty along the coarser vertical subarray axis.
        </div>
        <div class="howto-item">
          <strong>3. Secondary Islands (Sidelobes &amp; Grating Lobes)</strong>
          Bright pockets outside the dotted first-null box are local maxima. Initializing inside a secondary island can trap gradient descent at a false angle.
        </div>
        <div class="howto-item">
          <strong>4. Solver Path vs. Ground Truth</strong>
          The white path climbs from boresight <code>(0, 0)</code> to the red diamond estimate. Under <code>2D Sinc</code> mismatch, the peak shifts visibly inward from the green truth star; under <code>SCS</code>, the peak lands near truth.
        </div>
      </div>

      <div class="plot-grid-2">
        <div class="plot-box" id="plotFig1Sinc"></div>
        <div class="plot-box" id="plotFig1Scs"></div>
      </div>
      <p class="fig-caption">
        Figure 1 (Physics Simulation): Identical noisy ten-beam ring measurement from exact full-element truth solved from boresight using the mismatched sinc model on the left and the centroid model on the right.
      </p>
    </section>

    <!-- Section 2: Root Cause on 2x2 T1600 -->
    <section class="section">
      <div class="sec-head">
        <h2>2. Root Cause: Coarse Subarrays &amp; Tapered Centroids on 2×2 T1600</h2>
        <div class="prov-row">
          <span class="tag tag-blue">Physics Simulation</span>
          <span class="tag tag-gray">40λ × 40λ · 4×2 Subarrays</span>
        </div>
      </div>

      <p>
        Our base hardware building block is the <code>T1600</code> tile, a square forty-element-per-side array at half-wavelength pitch split evenly into two rectangular subarrays. Placing tiles in a two-by-two grid yields eight subarrays organized in four columns by two rows across the aperture.
      </p>
      <p>
        Applying a Taylor taper reduces outer element weights, which widens the true mainlobe and pulls outer subarray phase centroids inward toward the array center. Under the point-source <code>SCS</code> approximation, the two-subarray vertical spacing also produces an array-factor grating lobe at twice the uniform beamwidth, whereas the full element-level pattern attenuates that lobe through each subarray's own beam roll-off.
      </p>

      <div class="plot-grid-2">
        <div class="plot-box" id="plotFig2Cuts"></div>
        <div class="plot-box" id="plotFig2Aperture"></div>
      </div>
      <p class="fig-caption">
        Figure 2 (Physics Simulation): Principal beam cuts compare ideal sinc, exact full-element Taylor patterns, and the centroid approximation, showing both mainlobe broadening and the vertical array-factor grating lobe. The right panel plots the tapered aperture illumination alongside geometric centers and inward-shifted phase centroids.
      </p>
    </section>

    <!-- Section 3: Before vs. After Bias vs. Variance Maps -->
    <section class="section">
      <div class="sec-head">
        <h2>3. Before vs. After: Bias vs. Variance Across the Mainlobe</h2>
        <div class="prov-row">
          <span class="tag tag-blue">Physics Simulation</span>
          <span class="tag tag-green">Independent Full-Element Truth</span>
        </div>
      </div>

      <p>
        To verify what the <code>SCS</code> fix solves without committing an inverse crime, we generate every synthetic measurement using the exact full-element tapered array and decompose error across a uniform mainlobe grid into systematic bias and random standard deviation.
      </p>
      <p>
        Under a mismatched <code>2D Sinc</code> solver, systematic bias dominates the entire error budget and grows radially outward from boresight. Switching to <code>SCS</code> slashes bias by more than six times on the coarse two-by-two array, while honestly revealing the smaller residual subarray-factor bias that vanishes further as subarray granularity increases.
      </p>

      <div class="toggle-bar">
        <div class="seg-toggle" role="group" aria-label="Taper selector for Bias vs Variance maps">
          <button id="bvBtn35" class="seg-btn active" type="button">Taylor 35 dB Taper</button>
          <button id="bvBtn25" class="seg-btn" type="button">Taylor 25 dB Taper</button>
        </div>
        <span class="tag tag-gray" id="bvSummaryTag">2×2 T1600 · 25 dB SNR · 15×15 Grid</span>
      </div>

      <div class="plot-grid-3">
        <div class="plot-box plot-square" id="plotFig3SincBias"></div>
        <div class="plot-box plot-square" id="plotFig3ScsBias"></div>
        <div class="plot-box plot-square" id="plotFig3ScsStd"></div>
      </div>
      <p class="fig-caption">
        Figure 3 (Physics Simulation): Filled contour maps across the inner mainlobe compare mismatched sinc systematic bias on the left, first-order centroid residual bias in the center, and third-order cumulant bias on the right.
      </p>
    </section>

    <!-- Section 4: SNR Performance & System Trade Studies -->
    <section class="section">
      <div class="sec-head">
        <h2>4. SNR Performance (0–40 dB) &amp; System Trade Studies</h2>
        <div class="prov-row">
          <span class="tag tag-blue">Physics Simulation</span>
          <span class="tag tag-green">Analytical Reference (CRLB)</span>
        </div>
      </div>

      <p>
        Sweeping post-taper sumbeam SNR from 0 to 40 dB against exact element-level truth shows both the massive win of <code>SCS</code> and its honest high-SNR asymptote. The mismatched <code>2D Sinc</code> solver plateaus at a large systematic bias floor by moderate SNR, whereas <code>SCS</code> tracks the theoretical lower bound closely before leveling off at its much smaller subarray-approximation floor at very high SNR.
      </p>

      <div class="plot-box plot-wide" id="plotFig4Snr"></div>
      <p class="fig-caption">
        Figure 4 (Physics Simulation + Analytical Reference): Grid-averaged total radial error versus post-taper sumbeam signal-to-noise ratio against exact full-element truth, overlaid with dashed theoretical lower-bound curves.
      </p>

      <div class="sub-head">
        <h3>A. Cross-Array Scaling &amp; Compute Cost (2×2 vs. 5×5 vs. 6×8 T1600)</h3>
        <span class="tag tag-blue">Physics Simulation · 25 dB SNR · 15×15 Grid · 40 MC</span>
      </div>
      <p>
        Scaling to finer 90-degree subarray partitions shrinks the residual centroid-approximation bias dramatically while keeping solve latency well under a tenth of a millisecond on a single CPU thread.
      </p>
      <div class="table-meta">Exact element-level truth, Ring of 10 beams, Boresight (0, 0) init. For non-square 6×8 T1600, % PTNBW is normalized by geometric mean √(PTNBW_u · PTNBW_v) = 7.22 mrad.</div>
      <div class="table-wrap">
        <table id="tableScaling">
          <thead>
            <tr>
              <th>Array Preset</th>
              <th>Subarrays</th>
              <th>Taper</th>
              <th class="num">2D Sinc RSSE</th>
              <th class="num">SCS RSSE</th>
              <th class="num">SCS-C3 Bias</th>
              <th class="num">SCS-C3 RSSE</th>
              <th class="num">CRLB</th>
              <th class="num">Total Gain</th>
              <th class="num">SCS-C3 Time</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>

      <div class="sub-head">
        <h3>B. Embedded / Edge Pointed Beam Budget at Equal Total Dwell Energy</h3>
        <span class="tag tag-blue">Physics Simulation · Fixed Total Energy = 25 dB</span>
      </div>
      <p>
        Comparing layouts fairly requires holding total dwell energy constant across sequential dwells so larger beam counts do not receive hidden SNR gain. Under equal energy on a shared aperture, eight concentric rings of 64 beams outperform both the ten-beam ring and the ten-thousand-beam dense grid while remaining practical for embedded DSP hardware.
      </p>
      <div class="table-meta">2×2 T1600 (Taylor 25 dB), exact element-level truth, SCS solver. Per-beam SNR = 25 − 10 log₁₀(K) dB. Dense 100×100 timing uses a separable O(√K·M + K) fast path unavailable to arbitrary ring geometries; simultaneous digital beams from 8 shared ADCs cannot exceed rank-8 noise degrees of freedom.</div>
      <div class="table-wrap">
        <table id="tableBeamBudget">
          <thead>
            <tr>
              <th>Pointed Beam Layout</th>
              <th class="num">Beams (K)</th>
              <th class="num">Per-Beam SNR</th>
              <th class="num">RSSE (% PTNBW)</th>
              <th class="num">CRLB (% PTNBW)</th>
              <th class="num">Solve Time</th>
              <th class="num">RAM Buffer</th>
              <th>Edge / FPGA Verdict</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>

      <div class="sub-head">
        <h3>C. Solver Initialization: Boresight (0, 0) vs. Max-Power Beam</h3>
        <span class="tag tag-blue">Physics Simulation · 11×11 Grid · 25 MC</span>
      </div>
      <p>
        Initializing Levenberg-Marquardt at boresight <code>(0, 0)</code> avoids noise-induced mis-initialization at 5 dB SNR while matching max-power beam initialization at high SNR. Notice that the uniform two-by-two array also shows elevated error at 15 dB due to vertical grating-lobe local minima under the coarse two-subarray split.
      </p>
      <div class="table-wrap">
        <table id="tableInit">
          <thead>
            <tr>
              <th>Configuration</th>
              <th class="num">Sumbeam SNR</th>
              <th class="num">Boresight (0, 0) RSSE</th>
              <th class="num">Max-Power Beam RSSE</th>
              <th class="num">CRLB</th>
              <th class="num">Delta (Bore − Max, pp)</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>
    </section>

    <!-- Section 5: Assumptions, Failure Regimes & Reproducibility Receipt -->
    <section class="section">
      <div class="sec-head">
        <h2>5. Assumptions, Failure Regimes &amp; Engineering Scope</h2>
        <div class="prov-row">
          <span class="tag tag-gray">Model Boundaries</span>
        </div>
      </div>

      <ul>
        <li><strong>Closing the residual subarray-factor asymptote (SCS → SCS-C3):</strong> First-order <code>SCS</code> collapses each subarray to a point phase center, leaving a ~6.7% PTNBW residual bias on coarse 20-wavelength vertical subarrays. Storing two additional taper-weighted moments per subarray (variance and skewness) in <code>SCS-C3</code> captures each subarray's directional roll-off and phase asymmetry, cutting residual bias below ~1.4% and restoring near-CRLB efficiency.</li>
        <li><strong>Post-taper SNR convention:</strong> All SNR curves hold post-taper single-beam peak SNR constant, excluding the physical aperture efficiency loss of tapering (0.86 dB for Taylor 25 dB and 1.85 dB for Taylor 35 dB).</li>
        <li><strong>Low-SNR threshold &amp; coarse grating lobes:</strong> Below roughly 5 dB SNR (and up to ~15 dB on uniform 2×2 subarrays), noise spikes can push estimates into sidelobe or array-factor grating-lobe local minima above the local CRLB.</li>
        <li><strong>Uncorrelated per-beam noise vs. simultaneous digital beams:</strong> This benchmark models independent complex Gaussian noise per pointed beam (sequential dwells). Simultaneous beams formed from shared subarray ADCs have rank-limited cross-beam noise covariance requiring pre-whitening; Plotly.js is loaded via CDN and requires internet access to render interactive charts.</li>
      </ul>

      <div class="receipt">
        <h3>Reproducibility Receipt</h3>
        <div class="receipt-grid" id="receiptGrid"></div>
      </div>
    </section>
  </div>

  <script id="metrics-data" type="application/json">${safeJson}</script>
  <script>
    const M = JSON.parse(document.getElementById('metrics-data').textContent);

    const SERIES = ['#1E4D8C', '#C84B28', '#157F5B', '#C48A14', '#7A4B94', '#5C6778'];
    const PARULA = [
      [0.0, '#352A87'],
      [0.2, '#0F6CD6'],
      [0.4, '#1AA0B2'],
      [0.6, '#6EBE74'],
      [0.8, '#F6C437'],
      [1.0, '#F9FB0E']
    ];
    const PLOT_CFG = { responsive: true, displaylogo: false, displayModeBar: false };
    const BASE = {
      paper_bgcolor: '#FFFFFF',
      plot_bgcolor: '#FFFFFF',
      font: { family: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif', color: '#161B22', size: 12 },
      xaxis: { gridcolor: '#E8E5DD', zerolinecolor: '#CBD5E1' },
      yaxis: { gridcolor: '#E8E5DD', zerolinecolor: '#CBD5E1' }
    };

    const b10 = M.tradeStudies.beamBudget[0];
    const b64 = M.tradeStudies.beamBudget[1];
    document.getElementById('kpiBudget64Sub').textContent =
      'vs. ' + b10.rssePct.toFixed(1) + '% (10-beam) · ' + b64.msPerSolve.toFixed(2) + ' ms/solve';

    // Figure 1: Single-Target 2D ML Likelihood Contour (Exact Element Truth -> Sinc vs SCS)
    function renderFig1Panel(divId, title, solObj, surfObj) {
      const st = M.heroSingleTarget;
      const traces = [
        {
          x: surfObj.uNorm, y: surfObj.vNorm, z: surfObj.zDb,
          type: 'contour', colorscale: PARULA, zmin: surfObj.zMin, zmax: surfObj.zMax,
          ncontours: 20, contours: { coloring: 'fill', showlines: true },
          line: { color: 'rgba(255,255,255,0.28)', width: 0.7 },
          colorbar: { title: 'ML (dB)', thickness: 11, len: 0.78, x: 1.02 },
          hovertemplate: 'u=%{x:.2f} PTNBW<br>v=%{y:.2f} PTNBW<br>L=%{z:.2f} dB<extra></extra>'
        },
        {
          x: [-1, 1, 1, -1, -1], y: [-1, -1, 1, 1, -1], mode: 'lines', name: '±1 PTNBW Null',
          line: { color: 'rgba(255,255,255,0.75)', dash: 'dot', width: 1.4 }, hoverinfo: 'skip'
        },
        {
          x: st.beamRingU, y: st.beamRingV, mode: 'markers', name: '10-Beam Ring',
          marker: { size: 7, symbol: 'circle-open', color: '#FFFFFF', line: { width: 1.8, color: '#FFFFFF' } }, hoverinfo: 'skip'
        },
        {
          x: solObj.uPathNorm, y: solObj.vPathNorm, mode: 'lines+markers', name: 'LM Steps (' + solObj.stepsUsed + ')',
          line: { color: '#FFFFFF', width: 2.4 },
          marker: { size: 5.5, color: '#161B22', line: { color: '#FFFFFF', width: 1.3 } }
        },
        {
          x: [0], y: [0], mode: 'markers', name: 'Init (0,0)',
          marker: { size: 9, symbol: 'square', color: '#C48A14', line: { color: '#FFFFFF', width: 1.4 } }
        },
        {
          x: [st.uTrueNorm], y: [st.vTrueNorm], mode: 'markers', name: 'Truth',
          marker: { size: 13, symbol: 'star', color: '#157F5B', line: { color: '#FFFFFF', width: 1.3 } }
        },
        {
          x: [solObj.uHatNorm], y: [solObj.vHatNorm], mode: 'markers', name: 'ML Estimate',
          marker: { size: 10, symbol: 'diamond', color: '#C84B28', line: { color: '#FFFFFF', width: 1.4 } }
        }
      ];

      Plotly.react(divId, traces, {
        ...BASE,
        title: { text: title + ' (Err: ' + solObj.errPctPtnbw.toFixed(1) + '% PTNBW)', font: { size: 13 } },
        xaxis: { ...BASE.xaxis, title: 'u / PTNBW<sub>u</sub>', range: [-1.35, 1.35] },
        yaxis: { ...BASE.yaxis, title: 'v / PTNBW<sub>v</sub>', range: [-1.35, 1.35], scaleanchor: 'x', scaleratio: 1 },
        legend: { orientation: 'h', y: -0.24, x: 0.5, xanchor: 'center', font: { size: 10.5 } },
        margin: { l: 52, r: 58, t: 40, b: 74 }
      }, PLOT_CFG);
    }

    renderFig1Panel('plotFig1Sinc', 'Before: 2D Sinc Solver', M.heroSingleTarget.sinc, M.heroSingleTarget.surfSinc);
    renderFig1Panel('plotFig1Scs', 'After: SCS Solver', M.heroSingleTarget.scs, M.heroSingleTarget.surfScs);

    // Figure 2A: Beam Cuts (2D Sinc vs Exact 80x80 Element vs SCS vs SCS-C3)
    const bc = M.heroBeamCutsAndAperture;
    Plotly.react('plotFig2Cuts', [
      { x: bc.uNorm, y: bc.sincUDb, mode: 'lines', name: '2D Sinc (λ/L)', line: { color: SERIES[0], width: 2.0 } },
      { x: bc.uNorm, y: bc.exactTay35UDb, mode: 'lines', name: 'Exact 80×80 Elem (Taylor 35 dB)', line: { color: '#161B22', width: 2.5 } },
      { x: bc.uNorm, y: bc.scs2Tay35UDb, mode: 'lines', name: 'SCS-C3 U-cut (3rd-Order)', line: { color: SERIES[2], width: 2.2, dash: 'dash' } },
      { x: bc.uNorm, y: bc.scsTay35UDb, mode: 'lines', name: 'SCS U-cut (1st-Order)', line: { color: SERIES[1], width: 1.9 } },
      { x: bc.uNorm, y: bc.scsUnifVDb, mode: 'lines', name: 'SCS V-cut AF (2 SA, Uniform)', line: { color: SERIES[3], width: 1.6, dash: 'dot' } }
    ], {
      ...BASE,
      title: { text: '2×2 T1600 Beam Cuts: Sinc vs. Exact vs. SCS', font: { size: 13 } },
      xaxis: { ...BASE.xaxis, title: 'Normalized Angle Offset (× PTNBW)', range: [-2.6, 2.6] },
      yaxis: { ...BASE.yaxis, title: 'Normalized Power Gain (dB)', range: [-48, 2] },
      shapes: [
        { type: 'line', x0: -1, x1: -1, y0: -48, y1: 2, line: { color: '#94A3B8', width: 1.1, dash: 'dot' } },
        { type: 'line', x0: 1, x1: 1, y0: -48, y1: 2, line: { color: '#94A3B8', width: 1.1, dash: 'dot' } },
        { type: 'line', x0: 0.75, x1: 0.75, y0: -48, y1: 2, line: { color: '#C48A14', width: 1.1, dash: 'dashdot' } }
      ],
      annotations: [
        { x: 2.0, y: 0.2, text: 'SCS AF Grating Lobe', showarrow: true, ax: -42, ay: 28, font: { size: 10.5, color: '#9A6B0A' } },
        { x: 0.75, y: -44, text: '0.75 Ring', showarrow: false, font: { size: 10, color: '#9A6B0A' }, xanchor: 'left' }
      ],
      legend: { orientation: 'h', y: -0.24, x: 0.5, xanchor: 'center', font: { size: 10.5 } },
      margin: { l: 54, r: 20, t: 40, b: 74 }
    }, PLOT_CFG);

    // Figure 2B: 2x2 T1600 Aperture Taper Heatmap + Centroid Shift
    const ap = bc.aperture;
    const saShapes = ap.subarrays.map((s) => ({
      type: 'rect', x0: s.xMin, x1: s.xMax, y0: s.yMin, y1: s.yMax,
      line: { color: '#FFFFFF', width: 2 }, fillcolor: 'rgba(0,0,0,0)'
    }));
    Plotly.react('plotFig2Aperture', [
      {
        x: ap.x, y: ap.y, z: ap.zTaylor35,
        type: 'heatmap', colorscale: PARULA, zmin: 0, zmax: 1,
        colorbar: { title: 'Taper', thickness: 11, len: 0.78, x: 1.02 }
      },
      {
        x: ap.subarrays.map((s) => s.cxGeom), y: ap.subarrays.map((s) => s.cyGeom),
        mode: 'markers', name: 'Geometric Centers',
        marker: { size: 9, symbol: 'circle-open', color: '#FFFFFF', line: { width: 2, color: '#FFFFFF' } }
      },
      {
        x: ap.subarrays.map((s) => s.cx), y: ap.subarrays.map((s) => s.cy),
        mode: 'markers', name: 'Taper Centroids (SCS)',
        marker: { size: 8, symbol: 'circle', color: '#C84B28', line: { width: 1.5, color: '#FFFFFF' } },
        text: ap.subarrays.map((s) => 'SA #' + s.index + ' | Gain ' + s.gain + '/' + s.numElems),
        hovertemplate: '%{text}<br>(%{x:.1f}λ, %{y:.1f}λ)<extra></extra>'
      }
    ], {
      ...BASE,
      title: { text: '2×2 T1600 (4×2 SA) Taylor 35 dB Centroid Shift', font: { size: 13 } },
      xaxis: { ...BASE.xaxis, title: 'x (wavelengths λ)', range: [-ap.Lx / 2, ap.Lx / 2] },
      yaxis: { ...BASE.yaxis, title: 'y (wavelengths λ)', range: [-ap.Ly / 2, ap.Ly / 2], scaleanchor: 'x', scaleratio: 1 },
      shapes: saShapes,
      legend: { orientation: 'h', y: -0.24, x: 0.5, xanchor: 'center', font: { size: 10.5 } },
      margin: { l: 52, r: 58, t: 40, b: 74 }
    }, PLOT_CFG);

    // Figure 3: Bias vs. Variance 2D Parula Contour Maps
    function robustMax(grid2D) {
      const flat = grid2D.flat().filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
      return flat[Math.floor(0.98 * (flat.length - 1))] || 1;
    }

    function renderFig3(taperKey) {
      const bv = M.heroBiasVarianceMaps[taperKey];
      const label = taperKey === 'taylor35' ? 'Taylor 35 dB' : 'Taylor 25 dB';
      document.getElementById('bvSummaryTag').textContent =
        '2×2 T1600 · ' + label + ' · ' + bv.snrDb + ' dB SNR · ' + bv.gridN + '×' + bv.gridN + ' Grid (' + bv.mcTrials + ' MC)';

      const ringU = [], ringV = [];
      for (let a = 0; a <= 64; a++) {
        const th = (2 * Math.PI * a) / 64;
        ringU.push(0.75 * Math.cos(th));
        ringV.push(0.75 * Math.sin(th));
      }

      const drawMap = (divId, title, zGrid, zmax) => {
        Plotly.react(divId, [
          {
            x: bv.axis, y: bv.axis, z: zGrid,
            type: 'contour', colorscale: PARULA, zmin: 0, zmax,
            ncontours: 16, contours: { coloring: 'fill', showlines: true },
            line: { color: 'rgba(255,255,255,0.28)', width: 0.65 },
            colorbar: { title: '% PTNBW', thickness: 11, len: 0.8 },
            hovertemplate: 'u=%{x:.2f}, v=%{y:.2f}<br>%{z:.2f}% PTNBW<extra></extra>'
          },
          {
            x: ringU, y: ringV, mode: 'lines', showlegend: false, hoverinfo: 'skip',
            line: { color: 'rgba(255,255,255,0.75)', width: 1.2, dash: 'dot' }
          }
        ], {
          ...BASE,
          title: { text: title, font: { size: 12.2 } },
          xaxis: { ...BASE.xaxis, title: 'Target u / PTNBW', range: [-0.9, 0.9] },
          yaxis: { ...BASE.yaxis, title: 'Target v / PTNBW', range: [-0.9, 0.9], scaleanchor: 'x', scaleratio: 1 },
          margin: { l: 48, r: 58, t: 38, b: 46 }
        }, PLOT_CFG);
      };

      const sincMax = robustMax(bv.sinc.biasGridPct);
      const scsMax = Math.max(robustMax(bv.scs.biasGridPct), robustMax(bv.scs2.biasGridPct));
      drawMap('plotFig3SincBias', '2D Sinc Bias (avg ' + bv.sinc.avgBiasPct.toFixed(1) + '%)', bv.sinc.biasGridPct, sincMax);
      drawMap('plotFig3ScsBias', 'SCS Bias (avg ' + bv.scs.avgBiasPct.toFixed(2) + '%)', bv.scs.biasGridPct, scsMax);
      drawMap('plotFig3ScsStd', 'SCS-C3 Bias (avg ' + bv.scs2.avgBiasPct.toFixed(2) + '%)', bv.scs2.biasGridPct, scsMax);
    }

    renderFig3('taylor35');
    document.getElementById('bvBtn35').addEventListener('click', () => {
      document.getElementById('bvBtn35').classList.add('active');
      document.getElementById('bvBtn25').classList.remove('active');
      renderFig3('taylor35');
    });
    document.getElementById('bvBtn25').addEventListener('click', () => {
      document.getElementById('bvBtn25').classList.add('active');
      document.getElementById('bvBtn35').classList.remove('active');
      renderFig3('taylor25');
    });

    // Figure 4: SNR 0-40 dB Performance Curve (2D Sinc -> SCS -> SCS-C3 vs CRLB)
    const snr = M.heroSnrCurves;
    Plotly.react('plotFig4Snr', [
      { x: snr.snrDb, y: snr.taylor35.sinc.rssePct, mode: 'lines+markers', name: '2D Sinc (Taylor 35 dB)', line: { color: SERIES[1], width: 2.3 }, marker: { size: 5 } },
      { x: snr.snrDb, y: snr.taylor35.scs.rssePct, mode: 'lines+markers', name: 'SCS 1st-Order (Taylor 35 dB)', line: { color: SERIES[3], width: 2.3 }, marker: { size: 5 } },
      { x: snr.snrDb, y: snr.taylor35.scs2.rssePct, mode: 'lines+markers', name: 'SCS-C3 3rd-Order (Taylor 35 dB)', line: { color: SERIES[0], width: 2.7 }, marker: { size: 6.5 } },
      { x: snr.snrDb, y: snr.taylor25.scs2.rssePct, mode: 'lines+markers', name: 'SCS-C3 3rd-Order (Taylor 25 dB)', line: { color: SERIES[2], width: 2.2 }, marker: { size: 5 } },
      { x: snr.snrDb, y: snr.taylor35.scs.crlbPct, mode: 'lines', name: 'Exact-Array CRLB (Taylor 35 dB)', line: { color: '#161B22', width: 1.9, dash: 'dash' } },
      { x: snr.snrDb, y: snr.taylor25.scs.crlbPct, mode: 'lines', name: 'Exact-Array CRLB (Taylor 25 dB)', line: { color: '#64748B', width: 1.6, dash: 'dot' } }
    ], {
      ...BASE,
      title: { text: '2D Sinc → SCS → SCS-C3 vs. Post-Taper Sumbeam SNR (2×2 T1600, Exact Truth)', font: { size: 13.5 } },
      xaxis: { ...BASE.xaxis, title: 'Post-Taper Sumbeam SNR (dB)', range: [-0.5, 40.5] },
      yaxis: { ...BASE.yaxis, title: 'Grid-Averaged Total U+V RSSE (% PTNBW)', type: 'log' },
      legend: { orientation: 'h', y: -0.22, x: 0.5, xanchor: 'center', font: { size: 11 } },
      margin: { l: 64, r: 24, t: 40, b: 74 }
    }, PLOT_CFG);

    // Table A: Cross-Array Scaling
    const tScale = document.querySelector('#tableScaling tbody');
    for (const r of M.tradeStudies.scaling) {
      const tr = document.createElement('tr');
      if (r.presetId === '2x2' && r.taper === 'Taylor 35 dB') tr.className = 'highlight-row';
      tr.innerHTML =
        '<td>' + r.label + '</td>' +
        '<td>' + r.subarrays + ' (' + r.subGrid + ')</td>' +
        '<td>' + r.taper + '</td>' +
        '<td class="num">' + r.sincRssePct.toFixed(1) + '%</td>' +
        '<td class="num">' + r.scsRssePct.toFixed(2) + '%</td>' +
        '<td class="num">' + r.scs2BiasPct.toFixed(2) + '%</td>' +
        '<td class="num">' + r.scs2RssePct.toFixed(2) + '%</td>' +
        '<td class="num">' + r.crlbPct.toFixed(2) + '%</td>' +
        '<td class="num"><span class="pill-ok">' + r.reductionRatio.toFixed(1) + '×</span></td>' +
        '<td class="num">' + r.scs2MsPerSolve.toFixed(3) + ' ms</td>';
      tScale.appendChild(tr);
    }

    // Table B: Equal-Total-Energy Beam Budget
    const tBudget = document.querySelector('#tableBeamBudget tbody');
    for (const r of M.tradeStudies.beamBudget) {
      const tr = document.createElement('tr');
      if (r.layoutType === 'rings64') tr.className = 'highlight-row';
      const badgeCls = r.layoutType === 'dense100' ? 'pill-warn' : 'pill-ok';
      tr.innerHTML =
        '<td>' + r.label + '</td>' +
        '<td class="num">' + r.numBeams.toLocaleString() + '</td>' +
        '<td class="num">' + r.perBeamSnrDb.toFixed(1) + ' dB</td>' +
        '<td class="num">' + r.rssePct.toFixed(2) + '%</td>' +
        '<td class="num">' + r.crlbPct.toFixed(2) + '%</td>' +
        '<td class="num">' + r.msPerSolve.toFixed(3) + ' ms</td>' +
        '<td class="num">' + r.workingMemKB.toFixed(2) + ' KB</td>' +
        '<td><span class="' + badgeCls + '">' + r.edgeFeasibility + '</span></td>';
      tBudget.appendChild(tr);
    }

    // Table C: Init Comparison
    const tInit = document.querySelector('#tableInit tbody');
    for (const r of M.tradeStudies.initComparison) {
      const tr = document.createElement('tr');
      if (r.snrDb === 5) tr.className = 'highlight-row';
      const deltaStr =
        r.deltaPp < -0.5
          ? '<span class="pill-ok">' + r.deltaPp.toFixed(1) + ' pp</span>'
          : (r.deltaPp >= 0 ? '+' : '') + r.deltaPp.toFixed(1) + ' pp';
      tr.innerHTML =
        '<td>' + r.config + '</td>' +
        '<td class="num">' + r.snrDb + ' dB</td>' +
        '<td class="num">' + r.boresightRssePct.toFixed(2) + '%</td>' +
        '<td class="num">' + r.maxBeamRssePct.toFixed(2) + '%</td>' +
        '<td class="num">' + r.crlbPct.toFixed(2) + '%</td>' +
        '<td class="num">' + deltaStr + '</td>';
      tInit.appendChild(tr);
    }

    // Reproducibility Receipt
    const rec = M.receipt;
    const recItems = [
      ['Generator Script', '<code>' + rec.script + '</code>'],
      ['Command', '<code>' + rec.command + '</code>'],
      ['Code Hash (Engine + Gen)', '<code>' + rec.code_hash + '</code> (Node ' + rec.nodeVersion + ')'],
      ['Host Hardware', rec.hardware],
      ['Generated UTC', rec.timestamp],
      ['Fixed Seeds', '<code>' + JSON.stringify(rec.seeds) + '</code>'],
      ['Ground-Truth Model', rec.truthForwardModel],
      ['Provenance', rec.provenance]
    ];
    const recEl = document.getElementById('receiptGrid');
    for (const [k, v] of recItems) {
      const div = document.createElement('div');
      div.innerHTML = '<strong>' + k + ':</strong> ' + v;
      recEl.appendChild(div);
    }
  </script>
</body>
</html>
`;

fs.writeFileSync(outHtmlPath, html);
console.log(`Built standalone report: ${outHtmlPath} (${(fs.statSync(outHtmlPath).size / 1024).toFixed(1)} KB)`);
