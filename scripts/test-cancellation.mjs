import assert from 'node:assert/strict';
import { readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { CaptureController } from '../dist/capture/controller.js';

const output = resolve('out/cancellation-test');
const framesDirectory = resolve(output, 'frames');
await rm(output, { recursive: true, force: true });
const controller = new CaptureController({
  url: 'https://empathy-studio.vercel.app/',
  viewport: { width: 360, height: 640, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  fps: 30,
  steps: [{ id: 'hold', wait: 5000 }],
}, { framesDirectory });
const abortController = new AbortController();
let settled = false;
const outcome = controller.run(abortController.signal).then(
  (value) => { settled = true; return { value }; },
  (error) => { settled = true; return { error }; },
);
let frames = 0;
const deadline = Date.now() + 90_000;
try {
  while (Date.now() < deadline && !settled) {
    try {
      frames = (await readdir(framesDirectory)).filter((name) => /^frame-\d+\.png$/.test(name)).length;
    } catch {
      frames = 0;
    }
    if (frames >= 2) {
      abortController.abort();
      break;
    }
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 100));
  }
} finally {
  if (!settled) abortController.abort();
}
const result = await outcome;
assert.ok(result.error, 'The active capture should end with cancellation, not success.');
assert.equal(result.error.code, 'cancelled');
assert.ok(frames >= 2, `Expected at least two frames before cancellation, got ${frames}.`);
const preserved = (await readdir(framesDirectory)).filter((name) => /^frame-\d+\.png$/.test(name)).length;
assert.ok(preserved >= 2, 'Partial frames must be preserved after cancellation.');
console.log(`Mid-capture cancellation passed: ${preserved} partial frames preserved; no final export was produced.`);
console.log(`Diagnostics: ${output}`);
