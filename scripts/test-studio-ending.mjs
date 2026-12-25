import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runReelCapture } from '../dist/cli/reel.js';
import { runStillCapture } from '../dist/cli/stills.js';
import { extractCover, probeImage, runProcess } from '../dist/export/ffmpeg.js';
import { studioEndingHtml } from '../dist/export/studio-ending.js';
import { loadCaptureScript, getOutputProfile } from '../dist/shared/config.js';
import { validateDirectory, validateVideo } from '../dist/validation/validate.js';

const output = resolve('out/studio-ending-test');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const identity = {
  name: 'Empathy Studio',
  website: 'www.empathystudios.com',
  email: 'info@empathystudios.com',
  phones: ['+91 9833274306', '+91 9833274305'],
};
await writeFile(join(output, 'ending.json'), JSON.stringify(identity, null, 2));
const html = studioEndingHtml(identity);
for (const value of [identity.name, identity.website, identity.email, ...identity.phones]) assert.ok(html.includes(value), `Ending component must include ${value}`);
assert.ok(!html.includes('https://'), 'The native ending must not load an external contact website.');

const server = createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main><section style="height:900px;background:#e8e0d2"><h1>Local capture</h1><p>Original website content</p></section></main></body></html>');
});
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const address = server.address();
assert.ok(address && typeof address === 'object');
const url = `http://127.0.0.1:${address.port}/`;
const viewport = { width: 360, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const base = {
  url,
  viewport,
  fps: 30,
  steps: [{ id: 'hold', wait: 200 }],
  stills: { slides: [{ id: 'opening', atStep: 'hold', focal: 'center' }] },
};

async function script(name, studioEnding) {
  const path = join(output, name);
  await writeFile(path, JSON.stringify({ ...base, studioEnding }, null, 2));
  return { scriptPath: path, script: await loadCaptureScript(path) };
}

try {
  const reelInput = await script('reel.json', { enabled: true, profile: './ending.json', carousel: false, reel: true, durationSeconds: 1.5 });
  const reel = await runReelCapture({ ...reelInput, outPath: join(output, 'reel-enabled'), setExitCode: false, log: () => undefined });
  assert.ok(['completed', 'completed_with_warnings'].includes(reel.status));
  assert.equal(reel.manifest.studioEnding?.type, 'reel-end-card');
  assert.equal(reel.manifest.studioEnding?.durationSeconds, 1.5);
  assert.equal(reel.manifest.endingValidation?.valid, true);
  assert.equal(reel.validation.valid, true);
  assert.equal((await probeImage(reel.manifest.studioEnding.file)).width, 1080);
  assert.equal((await probeImage(reel.manifest.studioEnding.file)).height, 1920);
  assert.ok(Math.abs(reel.manifest.output.durationSeconds - 1.7) <= 1 / 30, `Expected combined duration near 1.7s, got ${reel.manifest.output.durationSeconds}`);
  assert.equal((await validateVideo(reel.outputFile, { profile: getOutputProfile('instagram-reel'), durationSeconds: 1.7 })).valid, true);
  const endFrame = join(output, 'reel-end-frame.png');
  await extractCover(reel.outputFile, endFrame, 30);
  const psnr = await runProcess('ffmpeg', ['-i', reel.manifest.studioEnding.file, '-i', endFrame, '-filter_complex', 'psnr', '-f', 'null', '-']);
  const psnrMatch = /average:([0-9.]+)/.exec(psnr.stderr);
  assert.ok(psnrMatch && Number(psnrMatch[1]) > 30, 'The appended video segment must contain the generated end-card, not another website frame.');
  const reelManifest = JSON.parse(await readFile(reel.manifestPath, 'utf8'));
  assert.equal(reelManifest.studioEnding.type, 'reel-end-card');

  const carouselInput = await script('carousel.json', { enabled: true, profile: './ending.json', carousel: true, reel: false, durationSeconds: 1.5 });
  const carousel = await runStillCapture({ ...carouselInput, outPath: join(output, 'carousel-enabled'), profileName: 'instagram-carousel', setExitCode: false, log: () => undefined });
  assert.ok(['completed', 'completed_with_warnings'].includes(carousel.status));
  assert.equal(carousel.manifest.outputs.length, 2);
  const contact = carousel.manifest.outputs.at(-1);
  assert.equal(contact.id, 'studio-contact');
  assert.equal(contact.role, 'studio-contact');
  assert.equal(contact.width, 1080);
  assert.equal(contact.height, 1350);
  assert.equal(contact.format, 'jpeg');
  assert.equal(carousel.manifest.studioEnding?.type, 'carousel-contact');
  assert.equal((await probeImage(carousel.manifest.studioEnding.sourceFile)).format, 'png');
  assert.ok(carousel.validation.every((result) => result.valid));
  assert.equal((await validateDirectory(carousel.outputDirectory, { profile: getOutputProfile('instagram-carousel'), dimensions: { width: 1080, height: 1350 } })).every((result) => result.valid), true);
  const beforeProtected = await readFile(carousel.manifestPath, 'utf8');
  await assert.rejects(
    () => runStillCapture({ ...carouselInput, outPath: join(output, 'carousel-enabled'), profileName: 'instagram-carousel', setExitCode: false, log: () => undefined }),
    (error) => error.code === 'invalid_script',
  );
  assert.equal(await readFile(carousel.manifestPath, 'utf8'), beforeProtected);

  const disabledInput = await script('disabled.json', { enabled: false });
  const disabledCarousel = await runStillCapture({ ...disabledInput, outPath: join(output, 'carousel-disabled'), profileName: 'instagram-carousel', setExitCode: false, log: () => undefined });
  assert.equal(disabledCarousel.manifest.outputs.length, 1);
  assert.equal(disabledCarousel.manifest.studioEnding, undefined);
  await assert.rejects(() => access(join(disabledCarousel.outputDirectory, 'ending')));
  const disabledReel = await runReelCapture({ ...disabledInput, outPath: join(output, 'reel-disabled'), setExitCode: false, log: () => undefined });
  assert.equal(disabledReel.manifest.studioEnding, undefined);
  assert.equal(disabledReel.manifest.endingValidation, undefined);
  assert.ok(Math.abs(disabledReel.manifest.output.durationSeconds - 0.2) <= 1 / 30);
  await assert.rejects(() => access(join(disabledReel.outputDirectory, 'ending')));

  console.log('Studio ending tests passed: native contact slide, appended Reel end-card, exact details, combined validation, disabled branding, and output protection.');
  console.log(`Diagnostics: ${output}`);
} finally {
  await new Promise((resolveClose) => server.close(resolveClose));
}
