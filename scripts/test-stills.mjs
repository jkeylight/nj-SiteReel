import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { getOutputProfile, validateCaptureScript } from '../dist/shared/config.js';
import { createImageContactSheet, convertStill, exportCarouselSlide, sliceFullPage, stitchFullPageTiles } from '../dist/export/stills.js';
import { probeImage, runProcess } from '../dist/export/ffmpeg.js';
import { validateDirectory, validateImage } from '../dist/validation/validate.js';

const output = resolve('out/still-test');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const wide = resolve(output, 'wide.png');
const tall = resolve(output, 'tall.png');
await runProcess('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=1440x900', '-frames:v', '1', wide]);
await runProcess('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=120x500', '-frames:v', '1', tall]);

const script = validateCaptureScript({
  url: 'https://example.com/',
  viewport: { width: 360, height: 640, deviceScaleFactor: 3 },
  fps: 30,
  steps: [{ id: 'wait', wait: 100 }, { id: 'scroll', scrollTo: 'main', duration: 100 }],
  stills: {
    slides: [{ id: 'opening', atStep: 'wait', focal: { x: 0.5, y: 0 } }],
    fullPage: { atStep: 'scroll', sliceHeight: 200, overlap: 50, settleMs: 100 },
  },
});
assert.equal(script.stills?.slides?.[0].id, 'opening');
assert.equal(script.stills?.fullPage?.overlap, 50);
assert.equal(script.stills?.fullPage?.settleMs, 100);
assert.throws(
  () => validateCaptureScript({
    url: 'https://example.com/', viewport: script.viewport, fps: 30, steps: script.steps,
    stills: { slides: [{ id: 'bad', atStep: 'missing' }] },
  }),
  /unknown step/,
);
assert.throws(
  () => validateCaptureScript({
    url: 'https://example.com/', viewport: script.viewport, fps: 30, steps: script.steps,
    stills: { fullPage: { sliceHeight: 200, overlap: 200 } },
  }),
  /overlap/,
);

const profile = getOutputProfile('instagram-carousel');
const carousel = resolve(output, 'carousel/slide-001.jpg');
await exportCarouselSlide(wide, carousel, profile, { x: 0.5, y: 0 }, 'jpeg');
const carouselProbe = await probeImage(carousel);
assert.equal(carouselProbe.width, 1080);
assert.equal(carouselProbe.height, 1350);
assert.equal(carouselProbe.format, 'jpeg');
assert.equal((await validateImage(carousel, { profile, dimensions: { width: 1080, height: 1350 }, format: 'jpeg' })).valid, true);

// Use a tall, non-uniform source to prove that a nonzero focal y value selects
// the calculated crop instead of being clamped to the top edge.
const focalSource = resolve(output, 'focal-source.png');
await runProcess('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=120x500:rate=1', '-frames:v', '1', focalSource]);
const focalProfile = { ...profile, width: 120, height: 135, format: 'png' };
const focalOutput = resolve(output, 'carousel/focal-y.png');
const focalExpected = resolve(output, 'carousel/focal-y-expected.png');
await exportCarouselSlide(focalSource, focalOutput, focalProfile, { x: 0.5, y: 0.2 }, 'png');
// (500 - 135) * 0.2 = 73; the source needs no scaling at this geometry.
await runProcess('ffmpeg', ['-y', '-loglevel', 'error', '-i', focalSource, '-vf', 'crop=120:135:0:73', '-frames:v', '1', focalExpected]);
const focalPsnr = await runProcess('ffmpeg', ['-i', focalOutput, '-i', focalExpected, '-filter_complex', 'psnr', '-f', 'null', '-']);
assert.match(focalPsnr.stderr, /inf/);
assert.equal((await probeImage(focalOutput)).height, 135);

const slices = await sliceFullPage(tall, resolve(output, 'slices'), { sliceHeight: 200, overlap: 50, format: 'png' });
assert.equal(slices.length, 3);
assert.deepEqual(slices.map((slice) => slice.top), [0, 150, 300]);
assert.equal((await probeImage(slices[0].file)).height, 200);
assert.equal((await validateImage(slices[0].file, { profile: getOutputProfile('full-screen'), format: 'png' })).valid, true);

const stitched = resolve(output, 'stitched.png');
const tileCapture = {
  tiles: slices.map((slice) => ({ file: slice.file, top: slice.top })),
  documentWidth: 120,
  documentHeight: 500,
  viewportWidth: 120,
  viewportHeight: 200,
  scale: 1,
  overlap: 50,
};
await stitchFullPageTiles({ id: 'full-page', kind: 'full-page', stepId: 'scroll', tileCapture }, stitched, 'png');
assert.equal((await probeImage(stitched)).width, 120);
assert.equal((await probeImage(stitched)).height, 500);
const psnr = await runProcess('ffmpeg', ['-i', stitched, '-i', tall, '-filter_complex', 'psnr', '-f', 'null', '-']);
assert.match(psnr.stderr, /inf/);
await assert.rejects(
  () => stitchFullPageTiles({
    id: 'full-page', kind: 'full-page', stepId: 'scroll',
    tileCapture: { ...tileCapture, tiles: [{ file: slices[0].file, top: 0 }, { file: slices[2].file, top: 300 }] },
  }, resolve(output, 'gap.png'), 'png'),
  /gap|cover/,
);

const converted = resolve(output, 'tall.jpg');
await convertStill(tall, converted, 'jpeg');
assert.equal((await probeImage(converted)).format, 'jpeg');
const mixedDirectory = resolve(output, 'mixed-formats');
await mkdir(mixedDirectory, { recursive: true });
await copyFile(converted, resolve(mixedDirectory, 'slide.jpg'));
await copyFile(tall, resolve(mixedDirectory, 'tile.png'));
const mixedResults = await validateDirectory(mixedDirectory, { profile: getOutputProfile('full-screen') });
assert.equal(mixedResults.length, 2);
assert.ok(mixedResults.every((result) => result.valid), 'Directory validation must allow mixed PNG and JPEG still outputs.');
const contactSheet = resolve(output, 'contact-sheet.jpg');
await createImageContactSheet([carousel, ...slices.map((slice) => slice.file)], contactSheet);
assert.equal((await probeImage(contactSheet)).format, 'jpeg');
assert.equal((await validateImage(contactSheet, { profile: getOutputProfile('full-screen'), format: 'jpeg' })).valid, true);

const wrongProfile = await validateImage(wide, { profile, dimensions: { width: 1080, height: 1350 }, format: 'png' });
assert.equal(wrongProfile.valid, false);
assert.equal(wrongProfile.checks.find((item) => item.name === 'dimensions')?.passed, false);
const invalidPath = resolve(output, 'invalid.png');
await writeFile(invalidPath, 'not an image');
const invalidResult = await validateImage(invalidPath, { profile: getOutputProfile('full-screen'), format: 'png' });
assert.equal(invalidResult.valid, false);
assert.equal(await readFile(invalidPath, 'utf8'), 'not an image');
const failedDirectory = resolve(output, 'failed-validation');
await mkdir(failedDirectory, { recursive: true });
const failedPartial = resolve(failedDirectory, 'partial.png');
await writeFile(failedPartial, 'not an image');
const failedDirectoryResults = await validateDirectory(failedDirectory, { profile: getOutputProfile('full-screen') });
assert.ok(failedDirectoryResults.some((result) => !result.valid));
assert.equal(await readFile(failedPartial, 'utf8'), 'not an image', 'Failed validation must preserve partial output for diagnosis.');

console.log('Still export tests passed: validation, nonzero focal crop, mixed-format directories, 4:5 crop, full-page slices, conversion, contact sheet, image decode, and failure preservation.');
console.log(`Artifacts: ${output}`);
