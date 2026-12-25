import assert from 'node:assert/strict';
import { getOutputProfile, validateCaptureScript } from '../dist/shared/config.js';
import { AppError } from '../dist/shared/errors.js';
import { CaptureController } from '../dist/capture/controller.js';

const valid = validateCaptureScript({
  url: 'https://example.com/',
  viewport: { width: 360, height: 640, deviceScaleFactor: 3 },
  fps: 30,
  steps: [
    { id: 'wait', wait: 100 },
    { id: 'scroll', scrollTo: 'main', duration: 1000, easing: 'easeInOut' },
  ],
});
assert.equal(valid.steps.length, 2);
assert.equal(getOutputProfile('instagram-reel').width, 1080);
assert.equal(getOutputProfile('instagram-carousel').height, 1350);

assert.throws(
  () => validateCaptureScript({ url: 'file:///tmp/test', viewport: valid.viewport, fps: 30, steps: valid.steps }),
  (error) => error instanceof AppError && error.code === 'invalid_url',
);
assert.throws(
  () => validateCaptureScript({ url: 'https://example.com/', viewport: valid.viewport, fps: 30, steps: [{ id: 'same', wait: 1 }, { id: 'same', wait: 1 }] }),
  (error) => error instanceof AppError && error.code === 'invalid_script',
);
assert.throws(
  () => validateCaptureScript({ url: 'https://example.com/', viewport: valid.viewport, fps: 30, steps: [{ wait: 1 }] }),
  (error) => error instanceof AppError && error.code === 'invalid_script',
);

await assert.rejects(
  () => new CaptureController(valid, { framesDirectory: 'out/abort-test' }).run(AbortSignal.abort()),
  (error) => error instanceof AppError && error.code === 'cancelled',
);

console.log('Configuration and cancellation tests passed.');
