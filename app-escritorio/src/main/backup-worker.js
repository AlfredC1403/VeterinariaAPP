import { parentPort, workerData } from 'node:worker_threads';
import { checkCopy } from './backup.js';

parentPort.postMessage(checkCopy(workerData.file, workerData.expectedMigrations));
