import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const url = 'https://empathy-studio.vercel.app/';
const outputDirectory = 'out/spikes/framing';
await mkdir(outputDirectory, { recursive: true });

const profiles = [
  {
    name: 'mobile-360x640-dsf3',
    context: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
    crop: null,
  },
  {
    name: 'desktop-tall-1080x1920',
    context: { viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
    crop: null,
  },
  {
    name: 'desktop-crop-1440x900-dsf2',
    context: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, isMobile: false, hasTouch: false },
    crop: { width: 1012, height: 1800, x: '(in_w-1012)/2', y: 0, outputWidth: 1080, outputHeight: 1920 },
  },
];
const stops = [
  { name: 'hero', section: 0, wait: 5000 },
  { name: 'philosophy', section: 1, wait: 2500 },
  { name: 'showcase', section: 4, wait: 3500 },
];

const browser = await chromium.launch({ headless: true });
const results = [];

for (const profile of profiles) {
  const context = await browser.newContext(profile.context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const profileResult = { profile: profile.name, context: profile.context, crop: profile.crop, errors, captures: [] };
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    for (const stop of stops) {
      if (stop.section > 0) {
        await page.locator('section').nth(stop.section).scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(stop.wait);
      const path = `${outputDirectory}/${profile.name}-${stop.name}.png`;
      const buffer = await page.screenshot({ path, fullPage: false });
      const capture = {
        stop: stop.name,
        section: stop.section,
        path,
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
        scrollY: await page.evaluate(() => Math.round(window.scrollY)),
        animations: await page.evaluate(() => document.getAnimations().length),
      };
      profileResult.captures.push(capture);
    }
    profileResult.document = await page.evaluate(() => ({
      title: document.title,
      finalUrl: location.href,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      viewport: { width: innerWidth, height: innerHeight },
    }));
  } catch (error) {
    profileResult.error = error.message;
  }
  results.push(profileResult);
  await writeFile(`${outputDirectory}/framing.json`, JSON.stringify(results, null, 2));
  await context.close();
}

await browser.close();
console.log(JSON.stringify(results, null, 2));
