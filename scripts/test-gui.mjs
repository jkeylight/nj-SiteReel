import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { startGuiServer } from '../dist/gui/server.js';
import { getOutputProfile } from '../dist/shared/config.js';
import { validateImage, validateVideo } from '../dist/validation/validate.js';

const temporary = await mkdtemp(join(tmpdir(), 'nj-reels-gui-'));
const settingsPath = join(temporary, 'settings.json');
const projectRoot = join(temporary, 'projects');
const outputRoot = join(temporary, 'outputs');
await writeFile(settingsPath, JSON.stringify({
  projectDirectory: projectRoot,
  outputRoot,
  defaultFps: 30,
  defaultViewport: 'mobile',
  logLevel: 'debug',
}, null, 2));

const target = createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>GUI Test Site</title></head><body>
    <section class="repeat"><h1>GUI Test Site</h1><p>Real local browser capture</p></section>
    <section class="repeat" style="height:1000px"><h2>Details</h2><p>Scroll target</p></section>
    <footer>Local footer</footer>
  </body></html>`);
});
await new Promise((resolveListen) => target.listen(0, '127.0.0.1', resolveListen));
const targetAddress = target.address();
assert.ok(targetAddress && typeof targetAddress === 'object');
const targetUrl = `http://127.0.0.1:${targetAddress.port}/`;
const gui = await startGuiServer({ rootDir: resolve('.'), port: 0, settingsPath });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const browserErrors = [];
page.on('pageerror', (error) => browserErrors.push(error.message));
page.on('console', (message) => { if (message.type() === 'error') browserErrors.push(message.text()); });

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${gui.url}${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(payload)}`);
  return payload;
}

async function createProject(name) {
  return api('/api/projects/inspect', {
    method: 'POST',
    body: { name, url: targetUrl, viewport: { width: 360, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true } },
  });
}

async function openProject(id) {
  await page.goto(gui.url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#activity-detail')?.textContent.includes('Connected'));
  await page.locator('[data-view="new"]').click();
  const response = page.waitForResponse((item) => item.url().endsWith(`/api/projects/${id}`) && item.request().method() === 'GET');
  await page.locator('#project-selector').selectOption(id);
  await response;
  await page.locator('#inspection-panel').waitFor({ state: 'visible' });
}

async function configure(id, profile, script, mode) {
  await openProject(id);
  await page.locator('#setup-button').click();
  await page.locator('#profile').selectOption(profile);
  if (mode) await page.locator('#mode').selectOption(mode);
  await page.locator('#script-editor').fill(JSON.stringify(script, null, 2));
  await saveConfigurationThroughGUI();
}

async function saveConfigurationThroughGUI() {
  const response = page.waitForResponse((item) => item.url().endsWith('/configuration') && item.request().method() === 'PUT');
  await page.locator('#save-configuration').click();
  await response;
  await page.waitForFunction(() => document.querySelector('#config-status')?.textContent === 'Saved locally.');
}

async function previewAndStart(id) {
  await page.locator('#preview-button').click();
  await page.locator('#preview-panel').waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForFunction(() => document.querySelector('#preview-image')?.naturalWidth > 0, null, { timeout: 30_000 });
  const response = page.waitForResponse((item) => item.url().endsWith(`/api/projects/${id}/captures`) && item.request().method() === 'POST');
  await page.locator('#run-button').click();
  const captureResponse = await response;
  const run = await captureResponse.json();
  assert.equal(run.status, 'running');
  return run;
}

async function waitForResults() {
  await page.locator('#results-panel').waitFor({ state: 'visible', timeout: 60_000 });
  return page.request.get(`${gui.url}/api/runs/${(await page.evaluate(() => state.run.runId))}`).then((response) => response.json());
}

const viewport = { width: 360, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const baseScript = (steps, stills) => ({ url: targetUrl, viewport, fps: 30, steps, ...(stills ? { stills } : {}) });

try {
  // Create the first project through the actual GUI, then run a real Reel.
  await page.goto(gui.url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#activity-detail')?.textContent.includes('Connected'));
  await page.locator('[data-view="new"]').click();
  await page.locator('#project-selector').selectOption('');
  await page.locator('#project').fill('GUI Automated Reel');
  await page.locator('#url').fill(targetUrl);
  await page.locator('#inspect-button').click();
  await page.waitForFunction(() => document.querySelector('#activity-title')?.textContent === 'Inspection ready', null, { timeout: 30_000 });
  const reelProject = await page.locator('#project-selector').inputValue();
  await page.locator('#setup-button').click();
  assert.match(await page.locator('#timeline-status').innerText(), /10\.0 seconds/);
  const defaultTimeline = await page.evaluate(() => {
    const script = JSON.parse(document.querySelector('#script-editor').value);
    return {
      duration: script.steps.reduce((total, step) => total + (step.wait ?? step.duration ?? 0), 0),
      steps: script.steps,
    };
  });
  assert.equal(defaultTimeline.duration, 10000);
  assert.ok(defaultTimeline.steps.some((step) => typeof step.scrollBy === 'number' && step.scrollBy > 0));
  await page.locator('#apply-mode').click();
  const templateScrollDistances = await page.evaluate(() => {
    const script = JSON.parse(document.querySelector('#script-editor').value);
    return script.steps.filter((step) => typeof step.scrollBy === 'number').map((step) => step.scrollBy);
  });
  assert.equal(templateScrollDistances.length, 3);
  assert.ok(templateScrollDistances.every((distance) => distance > 0));
  await configure(reelProject, 'instagram-reel', baseScript([{ id: 'settle', wait: 100 }]));
  assert.match(await page.locator('#timeline-status').innerText(), /short timeline/);
  const reelStart = await previewAndStart(reelProject);
  const reelRun = await waitForResults();
  assert.ok(['completed', 'completed_with_warnings'].includes(reelRun.status));
  const reelOutput = reelRun.result.manifest.output;
  assert.equal(reelOutput.width, 1080);
  assert.equal(reelOutput.height, 1920);
  assert.equal((await validateVideo(reelOutput.file, { profile: getOutputProfile('instagram-reel'), durationSeconds: 0.1 })).valid, true);

  // Select an ID-less section in the GUI and verify the same target reaches preview and capture.
  await openProject(reelProject);
  await page.locator('#section-select').selectOption('1');
  const selectedSelector = await page.evaluate(() => state.inspection.sections[1].selector);
  const selectedFingerprint = await page.evaluate(() => state.inspection.sections[1].fingerprint);
  await page.locator('#setup-button').click();
  await page.locator('#mode').selectOption('Single section');
  await page.locator('#profile').selectOption('instagram-carousel');
  await page.locator('#apply-mode').click();
  const template = await page.evaluate(() => {
    const script = JSON.parse(document.querySelector('#script-editor').value);
    return { scrollTo: script.steps[0].scrollTo, slideSelector: script.stills.slides[0].selector };
  });
  assert.equal(template.scrollTo, selectedSelector);
  assert.equal(template.slideSelector, selectedSelector);
  await saveConfigurationThroughGUI();
  const savedSectionProject = await page.request.get(`${gui.url}/api/projects/${reelProject}`).then((response) => response.json());
  assert.equal(savedSectionProject.script.sectionTargets.find((target) => target.selector === selectedSelector)?.fingerprint, selectedFingerprint);
  await previewAndStart(reelProject);
  const sectionRun = await waitForResults();
  assert.ok(['completed', 'completed_with_warnings'].includes(sectionRun.status));
  assert.equal(sectionRun.result.manifest.outputs[0].width, 1080);
  assert.equal(sectionRun.result.manifest.outputs[0].height, 1350);

  const carouselProject = await createProject('GUI Automated Carousel');
  await configure(carouselProject.project.id, 'instagram-carousel', baseScript([{ id: 'settle', wait: 100 }], { slides: [{ id: 'opening', atStep: 'settle', focal: 'center' }] }));
  await previewAndStart(carouselProject.project.id);
  const carouselRun = await waitForResults();
  const carouselOutput = carouselRun.result.manifest.outputs[0];
  assert.equal(carouselOutput.width, 1080);
  assert.equal(carouselOutput.height, 1350);
  assert.equal((await validateImage(carouselOutput.file, { profile: getOutputProfile('instagram-carousel'), dimensions: { width: 1080, height: 1350 }, format: 'jpeg' })).valid, true);

  const endingProject = await createProject('GUI Studio Ending');
  await writeFile(join(projectRoot, endingProject.project.id, 'ending.json'), JSON.stringify({
    name: 'Empathy Studio',
    website: 'www.empathystudios.com',
    email: 'info@empathystudios.com',
    phones: ['+91 9833274306', '+91 9833274305'],
  }, null, 2));
  await configure(endingProject.project.id, 'instagram-carousel', baseScript([{ id: 'settle', wait: 100 }], { slides: [{ id: 'opening', atStep: 'settle', focal: 'center' }] }));
  await page.locator('#studio-ending').selectOption('empathy-studio');
  await saveConfigurationThroughGUI();
  const endingSaved = await page.request.get(`${gui.url}/api/projects/${endingProject.project.id}`).then((response) => response.json());
  assert.equal(endingSaved.script.studioEnding.enabled, true);
  assert.equal(endingSaved.script.studioEnding.profile, './ending.json');
  await previewAndStart(endingProject.project.id);
  const endingCarouselRun = await waitForResults();
  if (!endingCarouselRun.result) console.log('Ending carousel diagnostic:', JSON.stringify(endingCarouselRun, null, 2));
  assert.equal(endingCarouselRun.result.manifest.outputs.at(-1).role, 'studio-contact');
  assert.equal(endingCarouselRun.result.manifest.studioEnding.type, 'carousel-contact');
  await openProject(endingProject.project.id);
  await page.locator('#setup-button').click();
  await page.locator('#profile').selectOption('instagram-reel');
  await saveConfigurationThroughGUI();
  await previewAndStart(endingProject.project.id);
  const endingReelRun = await waitForResults();
  assert.equal(endingReelRun.result.manifest.studioEnding.type, 'reel-end-card');
  assert.equal(endingReelRun.result.manifest.endingValidation.valid, true);
  assert.ok(Math.abs(endingReelRun.result.manifest.output.durationSeconds - 1.6) <= 1 / 30);

  const fullscreenProject = await createProject('GUI Automated Fullscreen');
  await configure(fullscreenProject.project.id, 'full-screen', baseScript([{ id: 'settle', wait: 100 }], {
    slides: [{ id: 'opening', atStep: 'settle', focal: 'center' }],
    fullPage: { atStep: 'settle', sliceHeight: 640, overlap: 100, settleMs: 0 },
  }), 'Full-page still capture');
  await previewAndStart(fullscreenProject.project.id);
  const fullscreenRun = await waitForResults();
  if (!fullscreenRun.result) console.log('Fullscreen run diagnostic:', JSON.stringify(fullscreenRun, null, 2));
  const fullPage = fullscreenRun.result.manifest.outputs.find((output) => output.kind === 'full-page');
  assert.equal(fullPage.method, 'viewport-tiles');
  assert.ok(fullPage.tileCount >= 2);
  assert.equal(fullPage.tiles.length, fullPage.tileCount);
  for (const tile of fullPage.tiles) await readFile(tile.file);

  const cancellationProject = await createProject('GUI Automated Cancellation');
  await configure(cancellationProject.project.id, 'instagram-reel', baseScript([{ id: 'hold', wait: 5000 }]));
  const cancellationStart = await previewAndStart(cancellationProject.project.id);
  const deadline = Date.now() + 30_000;
  let cancellationRun = cancellationStart;
  while (Date.now() < deadline && (cancellationRun.framesCaptured ?? 0) < 2) {
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 100));
    cancellationRun = await page.request.get(`${gui.url}/api/runs/${cancellationStart.runId}`).then((response) => response.json());
  }
  assert.ok((cancellationRun.framesCaptured ?? 0) >= 2, 'Cancellation test must capture frames before cancelling.');
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#cancel-button').click();
  await page.locator('#results-panel').waitFor({ state: 'visible', timeout: 30_000 });
  cancellationRun = await page.request.get(`${gui.url}/api/runs/${cancellationStart.runId}`).then((response) => response.json());
  assert.ok(['cancelled', 'partial'].includes(cancellationRun.status));
  assert.equal(cancellationRun.partial, true);
  const cancellationReport = JSON.parse(await readFile(join(cancellationRun.outputDirectory, 'capture-report.json'), 'utf8'));
  assert.equal(cancellationReport.status, 'partial');
  assert.equal(cancellationReport.error.code, 'cancelled');
  assert.ok((await readdir(cancellationRun.outputDirectory)).every((file) => !file.endsWith('.mp4')));

  const failureProject = await createProject('GUI Automated Failure');
  await configure(failureProject.project.id, 'instagram-carousel', baseScript([{ id: 'settle', wait: 100 }], { slides: [{ id: 'missing', atStep: 'settle', selector: '#missing' }] }));
  await previewAndStart(failureProject.project.id);
  const failureRun = await waitForResults();
  assert.ok(['failed', 'partial'].includes(failureRun.status));
  assert.equal(failureRun.error.code, 'missing_selector');
  assert.ok((await readFile(join(failureRun.outputDirectory, 'capture-report.json'), 'utf8')).includes('missing_selector'));

  await page.locator('[data-view="exports"]').click();
  await page.locator('#export-list .export-row').first().waitFor({ state: 'visible' });
  await page.locator('#export-search').fill('GUI Automated');
  assert.ok(await page.locator('#export-list .export-row').count() > 0);
  await page.locator('#export-list .export-row').first().click();
  await page.locator('#export-details').waitFor({ state: 'visible' });

  await page.locator('[data-view="settings"]').click();
  await page.locator('#save-settings').click();
  await page.waitForFunction(() => document.querySelector('#settings-status')?.textContent.includes('saved'));
  assert.match(await page.locator('#diagnostic-log').innerText(), /Started|Inspection|Capture/);
  await page.evaluate(() => showError(new Error('GUI recovery visibility check')));
  await page.locator('#view-new.active').waitFor({ state: 'visible' });
  await page.locator('#error-panel').waitFor({ state: 'visible' });
  await page.locator('#error-dismiss').click();
  await page.setViewportSize({ width: 700, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
  assert.deepEqual(browserErrors, []);
  console.log('GUI integration tests passed: real inspection/configuration/preview, Reel, carousel, full-page tiles, cancellation, failure recovery, exports, settings, and responsive layout.');
  console.log(`Temporary GUI artifacts: ${temporary}`);
} finally {
  await browser.close();
  await gui.close();
  await new Promise((resolveClose) => target.close(resolveClose));
  await rm(temporary, { recursive: true, force: true });
}
