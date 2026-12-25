import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const method = process.argv[2] ?? 'screenshots';
if (!['screenshots', 'video', 'virtual'].includes(method)) {
  throw new Error('Usage: node scripts/spikes/capture-method-spike.mjs screenshots|video|virtual');
}

const url = 'https://empathy-studio.vercel.app/';
const durationMs = Number(process.env.DURATION_MS ?? 20_000);
const fps = Number(process.env.FPS ?? 30);
const frameInterval = 1000 / fps;
const frameCount = Math.round((durationMs / 1000) * fps);
const outputDirectory = `out/spikes/capture-${method}`;
const framesDirectory = `${outputDirectory}/frames`;
const videoRecordWidth = Number(process.env.VIDEO_RECORD_WIDTH ?? 1080);
const videoRecordHeight = Number(process.env.VIDEO_RECORD_HEIGHT ?? 1920);
await mkdir(framesDirectory, { recursive: true });

const browser = await chromium.launch({ headless: true });
const result = {
  method,
  url,
  durationMs,
  fps,
  frameCount,
  viewport: { width: 360, height: 640, deviceScaleFactor: 3 },
  videoRecord: method === 'video' ? { width: videoRecordWidth, height: videoRecordHeight } : null,
  errors: [],
  frameStates: [],
};
let context;
let page;
let video;

async function advanceCssAnimations(targetPage, deltaMs) {
  await targetPage.evaluate((delta) => {
    for (const animation of document.getAnimations()) {
      if (animation.playState === 'running') animation.pause();
      const currentTime = typeof animation.currentTime === 'number' ? animation.currentTime : 0;
      animation.currentTime = currentTime + delta;
    }
  }, deltaMs);
}

async function startScrollSequence(targetPage) {
  await targetPage.evaluate((duration) => {
    const sections = [...document.querySelectorAll('section')];
    const targetFor = (index) => {
      const section = sections[index];
      return section ? Math.round(section.getBoundingClientRect().top + window.scrollY) : window.scrollY;
    };
    const targets = [0, targetFor(1), targetFor(4), targetFor(7)];
    const start = performance.now();
    const ease = (value) => value < 0.5
      ? 2 * value * value
      : 1 - Math.pow(-2 * value + 2, 2) / 2;
    const frame = (now) => {
      const progress = Math.min((now - start) / duration, 1);
      const scaled = progress * (targets.length - 1);
      const index = Math.min(Math.floor(scaled), targets.length - 2);
      const local = scaled - index;
      const y = targets[index] + (targets[index + 1] - targets[index]) * ease(local);
      window.scrollTo(0, y);
      if (progress < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, durationMs);
}

async function waitForNativePaint(targetPage) {
  await targetPage.evaluate(() => new Promise((resolve) => {
    window.__njNativeRAF(() => window.__njNativeRAF(resolve));
  }));
}

try {
  context = await browser.newContext({
    viewport: { width: 360, height: 640 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    ...(method === 'video' ? {
      recordVideo: { dir: outputDirectory, size: { width: videoRecordWidth, height: videoRecordHeight } },
    } : {}),
  });
  page = await context.newPage();
  page.on('pageerror', (error) => result.errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') result.errors.push(`console: ${message.text()}`);
  });

  if (method === 'virtual') {
    await page.addInitScript(() => {
      window.__njNativeRAF = window.requestAnimationFrame.bind(window);
    });
  }
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready.then(() => true));

  if (method === 'virtual') {
    await page.waitForFunction(() => {
      const loader = document.querySelector('[class*="loader"]');
      return !loader || getComputedStyle(loader).display === 'none';
    }, null, { timeout: 20_000 }).catch(() => {});
    result.loader = await page.evaluate(() => {
      const loader = document.querySelector('[class*="loader"]');
      return loader ? { display: getComputedStyle(loader).display, clipPath: getComputedStyle(loader).clipPath } : null;
    });
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    const pausedAt = await page.evaluate(() => Date.now() + 10_000);
    await page.clock.pauseAt(pausedAt);
    await advanceCssAnimations(page, 0);
  } else {
    await page.waitForTimeout(5000);
  }
  result.ready = await page.evaluate(() => ({
    title: document.title,
    scrollY: Math.round(window.scrollY),
    scrollHeight: document.documentElement.scrollHeight,
    fonts: document.fonts.status,
    animations: document.getAnimations().length,
  }));

  await startScrollSequence(page);
  const startedAt = Date.now();
  result.frameDurationsMs = [];

  if (method === 'video') {
    await page.waitForTimeout(durationMs + 1000);
  } else {
    for (let index = 0; index < frameCount; index += 1) {
      if (method === 'virtual') {
        await page.clock.runFor(frameInterval);
        await advanceCssAnimations(page, frameInterval);
        const state = await page.evaluate(() => ({
          scrollY: Math.round(window.scrollY),
          performanceNow: Math.round(performance.now()),
          dateNow: Date.now(),
        }));
        result.frameStates.push({ index, ...state });
        await waitForNativePaint(page);
      }
      const frameStartedAt = Date.now();
      const path = `${framesDirectory}/frame-${String(index).padStart(5, '0')}.png`;
      await page.screenshot({ path, fullPage: false });
      result.frameDurationsMs.push(Date.now() - frameStartedAt);
      if (method === 'screenshots') {
        const elapsed = Date.now() - frameStartedAt;
        if (elapsed < frameInterval) await page.waitForTimeout(frameInterval - elapsed);
      }
    }
  }
  result.wallDurationMs = Date.now() - startedAt;
  result.finalScrollY = await page.evaluate(() => Math.round(window.scrollY));
  if (result.frameDurationsMs.length > 0) {
    result.frameStats = {
      averageMs: result.frameDurationsMs.reduce((sum, value) => sum + value, 0) / result.frameDurationsMs.length,
      maxMs: Math.max(...result.frameDurationsMs),
      minMs: Math.min(...result.frameDurationsMs),
    };
  }
} catch (error) {
  result.error = error.message;
} finally {
  if (method === 'video' && page) video = page.video();
  if (context) await context.close();
  if (video) result.videoPath = await video.path();
  await browser.close();
  await writeFile(`${outputDirectory}/result.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
