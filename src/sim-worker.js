/**
 * Web Worker for background UV-Grid and SNR-Sweep Monte Carlo simulations.
 */
import {
  buildArrayModel,
  generateBeamLayout,
  runUvGridSweep,
  runSnrSweep
} from './aoa-engine.js';

self.onmessage = (event) => {
  const { jobId, type, config } = event.data;

  try {
    const arrayModel = buildArrayModel(config.presetId, config.taperType);
    const beams = generateBeamLayout(config.layoutType, arrayModel, {
      includeCenter: config.includeCenter
    });

    if (type === 'uvGrid') {
      const result = runUvGridSweep(
        {
          arrayModel,
          beams,
          truthModelType: config.truthModelType,
          solverModelType: config.solverModelType,
          snrDb: config.gridSnrDb,
          gridN: config.gridN,
          mcTrials: config.gridMcTrials,
          initMode: config.initMode,
          seed: config.seed
        },
        (progress) => {
          self.postMessage({ jobId, type: 'progress', task: 'uvGrid', progress });
        }
      );
      self.postMessage({ jobId, type: 'result', task: 'uvGrid', result });
    } else if (type === 'snrSweep') {
      const result = runSnrSweep(
        {
          arrayModel,
          beams,
          truthModelType: config.truthModelType,
          solverModelType: config.solverModelType,
          snrMin: 0,
          snrMax: 40,
          snrStep: config.snrStep,
          gridN: config.snrGridN,
          mcTrials: config.snrMcTrials,
          initMode: config.initMode,
          seed: config.seed + 5000
        },
        (progress) => {
          self.postMessage({ jobId, type: 'progress', task: 'snrSweep', progress });
        }
      );
      self.postMessage({ jobId, type: 'result', task: 'snrSweep', result });
    }
  } catch (err) {
    self.postMessage({
      jobId,
      type: 'error',
      message: err?.message || String(err)
    });
  }
};
