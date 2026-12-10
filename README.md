# ML / NLLS Phased-Array Angle-of-Arrival (AoA) Estimator Workbench & Reports

Standalone client-side phased-array AoA estimation workbench and technical reports comparing **`2D Sinc (λ/L)`**, **`Subarray Centroid Sum (SCS)`**, and **`SCS + Subarray Cumulant (SCS-C3)`** against independent full-element ground truth (`exact_elem`) on multi-tile `T1600` (40×40 element) arrays.

## Live Pages (GitHub Pages)
- **Interactive AoA Workbench:** https://gheorgheorghe.github.io/aoa-ml-estimator-demo/
- **RF/DSP Technical Report (`2D Sinc → SCS → SCS-C3`):** https://gheorgheorghe.github.io/aoa-ml-estimator-demo/report/aoa_sinc_to_scs_report.html
- **Inverse Crime & Subarray Off-Boresight Loss Proof Deck:** https://gheorgheorghe.github.io/aoa-ml-estimator-demo/report/inverse_crime_demo.html

## Quick Start (Local)
```bash
# Run numerical verification suite (10/10 tests)
node tests/verify_engine.mjs

# Regenerate deterministic data manifests & standalone HTML reports
node scripts/generate_report_data.mjs
node scripts/build_report.mjs
node scripts/generate_inverse_crime_demo.mjs
node scripts/build_inverse_crime_demo.mjs

# Serve locally
python3 -m http.server 8080
```
