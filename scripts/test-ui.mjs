import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const outputDirectory = resolve('out/ui-test');
await mkdir(outputDirectory, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});

try {
  await page.goto(pathToFileURL(resolve('ui/demo/index.html')).href);
  assert.match(await page.title(), /nj-reels/);
  assert.equal(await page.locator('#view-overview').isVisible(), true);
  assert.match(await page.locator('.demo-banner').innerText(), /Standalone prototype/);
  await page.screenshot({ path: resolve(outputDirectory, 'overview-desktop.png'), fullPage: true });

  await page.locator('[data-view="new"]').click();
  assert.equal(await page.locator('#view-new').isVisible(), true);
  await page.locator('#url').fill('ftp://example.com/');
  await page.locator('#inspect-button').click();
  assert.equal(await page.locator('#activity-title').innerText(), 'Invalid URL');

  await page.locator('#url').fill('https://example.com/');
  await page.locator('#project').fill('UI Test Project');
  await page.locator('#inspect-button').click();
  assert.equal(await page.locator('#inspection-panel').isVisible(), true);
  assert.equal(await page.locator('#inspection-title').innerText(), 'UI Test Project');
  assert.equal(await page.locator('#inspection-url').innerText(), 'https://example.com/');

  await page.locator('#setup-button').click();
  await page.locator('#mode').selectOption({ label: 'Single section' });
  assert.match(await page.locator('#mode-description').innerText(), /Frame one website section/);
  await page.locator('#profile').selectOption('carousel');
  await page.locator('#preview-button').click();
  assert.equal(await page.locator('#preview-panel').isVisible(), true);
  assert.equal(await page.locator('#preview-canvas').evaluate((element) => element.classList.contains('show-safe-zones')), true);
  await page.locator('#safe-zones').uncheck();
  assert.equal(await page.locator('#preview-canvas').evaluate((element) => element.classList.contains('show-safe-zones')), false);
  await page.locator('#safe-zones').check();

  await page.locator('#run-button').click();
  assert.equal(await page.locator('#cancel-button').isVisible(), true);
  await page.locator('#cancel-button').click();
  assert.match(await page.locator('#activity-title').innerText(), /Cancelled/);
  assert.match(await page.locator('#activity-detail').innerText(), /not a final export/);

  await page.locator('#run-button').click();
  await page.locator('#results-panel').waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await page.locator('#results-panel').innerText(), /prototype result, not a real export/);
  assert.match(await page.locator('#activity-title').innerText(), /Completed with warnings · demo/);

  await page.locator('[data-view="exports"]').click();
  await page.locator('#export-search').fill('carousel');
  assert.equal(await page.locator('.export-row:visible').count(), 1);
  assert.match(await page.locator('.export-row:visible').innerText(), /Carousel/);
  await page.locator('#export-search').fill('no-such-export');
  assert.equal(await page.locator('.export-row:visible').count(), 0);
  await page.locator('#export-search').fill('');

  await page.locator('[data-view="settings"]').click();
  await page.locator('#save-settings').click();
  assert.match(await page.locator('#settings-status').innerText(), /no file was written/);

  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator('[data-view="overview"]').click();
  await page.screenshot({ path: resolve(outputDirectory, 'overview-laptop.png'), fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);

  await page.setViewportSize({ width: 700, height: 900 });
  await page.screenshot({ path: resolve(outputDirectory, 'overview-narrow.png'), fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
  assert.equal(await page.locator('.nav').isVisible(), true);

  assert.deepEqual(errors, []);
  console.log('UI prototype browser checks passed: navigation, validation, setup, preview, demo run/cancel, exports, settings, and responsive layouts.');
  console.log(`Screenshots: ${outputDirectory}`);
} finally {
  await browser.close();
}
