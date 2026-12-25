import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { CaptureController } from '../dist/capture/controller.js';
import { probeImage } from '../dist/export/ffmpeg.js';
import { inspectWebsite } from '../dist/inspection/inspect.js';
import { loadCaptureScript } from '../dist/shared/config.js';
import { rebaseInspectionTargets } from '../dist/shared/section-targets.js';

const output = resolve('out/selector-test');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

const fullHtml = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Selector fixtures</title></head><body>
  <header data-testid="header" style="height:90px">Header</header>
  <main>
    <section id="target" data-testid="section-a" class="repeat" style="height:120px">Section A</section>
    <section data-testid="section-b" class="repeat" style="height:140px">Section B</section>
    <div data-testid="div-a" style="height:110px">Plain div A</div>
    <div data-testid="div-b" style="height:130px">Plain div B</div>
    <section data-testid="outer" class="repeat" style="height:220px">Outer<section data-testid="inner" class="repeat" style="height:80px">Inner</section></section>
    <div data-testid="div-section-a" class="section repeat" style="height:150px">Div section A</div>
    <div data-testid="div-section-b" class="section repeat" style="height:170px">Div section B</div>
  </main>
  <footer data-testid="footer" style="height:100px">Footer</footer>
</body></html>`;
const pages = {
  '/full': fullHtml,
  '/missing': '<!doctype html><html><body><main><div>No target here</div></main></body></html>',
  '/changed': '<!doctype html><html><body><main><section id="target">Changed target</section></main></body></html>',
  '/duplicate': '<!doctype html><html><body><main><section id="target">First duplicate</section><section id="target">Second duplicate</section></main></body></html>',
};
const server = createServer((request, response) => {
  const html = pages[request.url] ?? pages['/missing'];
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end(html);
});
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const address = server.address();
assert.ok(address && typeof address === 'object');
const baseUrl = `http://127.0.0.1:${address.port}`;
const viewport = { width: 800, height: 600, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
let browser;

try {
  const inspection = await inspectWebsite(`${baseUrl}/full`, join(output, 'inspection.json'), { viewport });
  assert.ok(inspection.sections.length >= 10, 'The fixture must include sections, divs, nested sections, and header/footer.');
  assert.equal(new Set(inspection.sections.map((section) => section.selector)).size, inspection.sections.length, 'Every inspected section needs a unique selector.');
  assert.ok(inspection.sections.every((section) => section.fingerprint), 'Every inspected section needs a target fingerprint.');

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  await page.goto(`${baseUrl}/full`);
  const expectedIds = ['header', 'section-a', 'section-b', 'div-a', 'div-b', 'outer', 'inner', 'div-section-a', 'div-section-b', 'footer'];
  const actualIds = [];
  for (const section of inspection.sections) {
    const locator = page.locator(section.selector);
    assert.equal(await locator.count(), 1, `Selector must resolve exactly once: ${section.selector}`);
    actualIds.push(await locator.getAttribute('data-testid'));
  }
  assert.deepEqual(actualIds, expectedIds, 'Selectors must identify the intended elements, not merely the first tag match.');
  await browser.close();
  browser = undefined;

  const script = {
    url: `${baseUrl}/full`,
    viewport,
    fps: 30,
    steps: [{ id: 'hold', wait: 100 }],
    stills: {
      slides: inspection.sections.map((section, index) => ({ id: `slide-${index + 1}`, atStep: 'hold', selector: section.selector })),
    },
    sectionTargets: inspection.sections.map((section) => ({ selector: section.selector, fingerprint: section.fingerprint })),
  };
  const scriptWithoutTargets = { ...script };
  delete scriptWithoutTargets.sectionTargets;
  const scriptPath = join(output, 'capture.json');
  await writeFile(scriptPath, JSON.stringify(scriptWithoutTargets, null, 2));
  const loadedScript = await loadCaptureScript(scriptPath);
  assert.equal(loadedScript.sectionTargets?.length, inspection.sections.length, 'CLI loading must restore inspection fingerprints automatically.');
  const captured = await new CaptureController(loadedScript, { framesDirectory: join(output, 'raw') }).runStill();
  assert.equal(captured.outputs.length, inspection.sections.length);
  for (const [index, capturedOutput] of captured.outputs.entries()) {
    const probe = await probeImage(capturedOutput.file);
    assert.equal(probe.height, inspection.sections[index].height, `Captured height must match inspected section ${index + 1}.`);
  }

  const target = inspection.sections.find((section) => section.id === 'target');
  assert.ok(target);
  const targetScript = (url) => ({
    url,
    viewport,
    fps: 30,
    steps: [{ id: 'hold', wait: 100 }],
    stills: { slides: [{ id: 'target', atStep: 'hold', selector: target.selector }] },
    sectionTargets: [{ selector: target.selector, fingerprint: target.fingerprint }],
  });
  const rebased = rebaseInspectionTargets(
    { ...targetScript(`${baseUrl}/full`), sectionTargets: [{ selector: target.selector, fingerprint: 'old' }] },
    [{ ...target, fingerprint: 'new' }],
  );
  assert.equal(rebased.sectionTargets[0].fingerprint, 'new', 'An explicit inspection refresh must rebase matching targets.');
  await assert.rejects(
    () => new CaptureController(targetScript(`${baseUrl}/missing`), { framesDirectory: join(output, 'missing') }).runStill(),
    (error) => error.code === 'missing_selector',
    'A removed target must fail instead of capturing another section.',
  );
  await assert.rejects(
    () => new CaptureController(targetScript(`${baseUrl}/changed`), { framesDirectory: join(output, 'changed') }).runStill(),
    (error) => error.code === 'stale_selector',
    'Changed target content must fail fingerprint verification.',
  );
  await assert.rejects(
    () => new CaptureController(targetScript(`${baseUrl}/duplicate`), { framesDirectory: join(output, 'duplicate') }).runStill(),
    (error) => error.code === 'ambiguous_selector',
    'A selector that becomes ambiguous must not choose the first match.',
  );
  await assert.rejects(
    () => inspectWebsite(`${baseUrl}/changed`, undefined, { viewport, selector: target.selector, expectedFingerprint: target.fingerprint }),
    (error) => error.code === 'stale_selector',
    'Preview must reject the same stale target as capture.',
  );

  console.log(`Selector regression tests passed: ${inspection.sections.length} exact section captures, unique selectors, nested/repeated/header/footer targets, and stale/missing/ambiguous errors.`);
  console.log(`Diagnostics: ${output}`);
} finally {
  if (browser) await browser.close();
  await new Promise((resolveClose) => server.close(resolveClose));
}
