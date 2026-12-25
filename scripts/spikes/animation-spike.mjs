import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const url = 'https://empathy-studio.vercel.app/';
const outputDirectory = 'out/spikes/animation';
await mkdir(outputDirectory, { recursive: true });

const browser = await chromium.launch({ headless: true });
const result = { url, errors: [], stops: [] };
let context;
let page;
let video;

async function scrollToStop(targetPage, index, durationMs = 1200) {
  await targetPage.evaluate(async ({ index: stopIndex, duration }) => {
    const elements = document.querySelectorAll('section, footer');
    const element = elements[stopIndex];
    if (!element) throw new Error(`Missing section/footer at index ${stopIndex}`);
    const startY = window.scrollY;
    const endY = Math.round(element.getBoundingClientRect().top + window.scrollY);
    const start = performance.now();
    const ease = (value) => value < 0.5
      ? 2 * value * value
      : 1 - Math.pow(-2 * value + 2, 2) / 2;
    await new Promise((resolve) => {
      const frame = (now) => {
        const progress = Math.min((now - start) / duration, 1);
        window.scrollTo(0, startY + (endY - startY) * ease(progress));
        if (progress < 1) requestAnimationFrame(frame);
        else resolve();
      };
      requestAnimationFrame(frame);
    });
  }, { index, duration: durationMs });
}

try {
  context = await browser.newContext({
    viewport: { width: 360, height: 640 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    recordVideo: { dir: outputDirectory, size: { width: 360, height: 640 } },
  });
  page = await context.newPage();
  page.on('pageerror', (error) => result.errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') result.errors.push(`console: ${message.text()}`);
  });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForFunction(() => {
    const loader = document.querySelector('[class*="loader"]');
    return !loader || getComputedStyle(loader).display === 'none';
  }, null, { timeout: 20_000 }).catch(() => {});

  const stopCount = await page.locator('section, footer').count();
  result.stopCount = stopCount;
  for (let index = 0; index < stopCount; index += 1) {
    if (index > 0) await scrollToStop(page, index);
    await page.waitForTimeout(250);
    const metadata = await page.evaluate((stopIndex) => {
      const element = document.querySelectorAll('section, footer')[stopIndex];
      const box = element.getBoundingClientRect();
      return {
        index: stopIndex,
        tag: element.tagName.toLowerCase(),
        text: (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 180),
        scrollY: Math.round(window.scrollY),
        top: Math.round(box.top + window.scrollY),
        height: Math.round(box.height),
      };
    }, index);
    const beforePath = `${outputDirectory}/section-${String(index).padStart(2, '0')}-before.png`;
    const afterPath = `${outputDirectory}/section-${String(index).padStart(2, '0')}-after.png`;
    await page.screenshot({ path: beforePath, fullPage: false, scale: 'css' });
    await page.waitForTimeout(1800);
    await page.screenshot({ path: afterPath, fullPage: false, scale: 'css' });
    result.stops.push({ ...metadata, beforePath, afterPath });
    await writeFile(`${outputDirectory}/result.json`, JSON.stringify(result, null, 2));
  }
  await page.waitForTimeout(2000);
} catch (error) {
  result.error = error.message;
} finally {
  if (page) video = page.video();
  if (context) await context.close();
  if (video) result.videoPath = await video.path();
  await browser.close();
  await writeFile(`${outputDirectory}/result.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
