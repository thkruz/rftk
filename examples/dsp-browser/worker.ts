import { runWorker, type WorkerPort } from '../../packages/dsp/src/transport/worker-core.js';

runWorker(self as unknown as WorkerPort, self.crossOriginIsolated);
