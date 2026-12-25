import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';

const targets = [
  { name: 'vercel', url: 'https://empathy-studio.vercel.app/' },
  { name: 'canonical', url: 'https://www.empathystudios.com/' },
];
const profiles = [
  { name: 'mobile', viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true },
  { name: 'desktop', viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false },
];

await mkdir('out/spikes', { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];

for (const target of targets) {
  for (const profile of profiles) {
    const key = `${target.name}-${profile.name}`;
    const context = await browser.newContext({
      viewport: profile.viewport,
      deviceScaleFactor: 1,
      isMobile: profile.isMobile,
      hasTouch: profile.hasTouch,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });
    page.on('requestfailed', (request) => {
      errors.push(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`);
    });

    const result = { target: target.url, profile: profile.name, errors };
    try {
      const response = await page.goto(target.url, {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
      result.httpStatus = response?.status() ?? null;
      await page.waitForTimeout(2500);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      result.inspection = await page.evaluate(() => {
        const rect = (element) => {
          const box = element.getBoundingClientRect();
          return {
            top: Math.round(box.top + window.scrollY),
            height: Math.round(box.height),
            width: Math.round(box.width),
          };
        };
        const sections = [...document.querySelectorAll('section, header, footer')]
          .slice(0, 40)
          .map((element) => ({
            tag: element.tagName.toLowerCase(),
            id: element.id || null,
            classes: typeof element.className === 'string' ? element.className.split(/\s+/).filter(Boolean).slice(0, 5) : [],
            dataReel: element.getAttribute('data-reel'),
            dataSection: element.getAttribute('data-section'),
            ...rect(element),
            text: (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 100),
          }));
        const images = [...document.images];
        const fixedOrSticky = [...document.querySelectorAll('body *')]
          .filter((element) => ['fixed', 'sticky'].includes(getComputedStyle(element).position))
          .slice(0, 30)
          .map((element) => ({
            tag: element.tagName.toLowerCase(),
            id: element.id || null,
            position: getComputedStyle(element).position,
            ...rect(element),
          }));
        return {
          title: document.title,
          finalUrl: location.href,
          viewport: { width: innerWidth, height: innerHeight },
          document: {
            scrollWidth: document.documentElement.scrollWidth,
            scrollHeight: document.documentElement.scrollHeight,
          },
          sections,
          fonts: {
            size: document.fonts.size,
            status: document.fonts.status,
            families: [...new Set([...document.fonts].map((font) => font.family))],
          },
          images: {
            count: images.length,
            loaded: images.filter((image) => image.complete && image.naturalWidth > 0).length,
            failed: images.filter((image) => image.complete && image.naturalWidth === 0).map((image) => image.currentSrc || image.src),
          },
          media: {
            videos: document.querySelectorAll('video').length,
            canvases: document.querySelectorAll('canvas').length,
          },
          animations: {
            count: document.getAnimations().length,
            names: [...new Set(document.getAnimations().map((animation) => animation.animationName).filter(Boolean))].slice(0, 30),
          },
          fixedOrSticky,
          capabilities: {
            reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
            gsap: typeof window.gsap !== 'undefined' ? 'present' : 'not detected',
            lenis: typeof window.Lenis !== 'undefined' || typeof window.lenis !== 'undefined' ? 'present' : 'not detected',
          },
          bodyText: (document.body.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 500),
        };
      });
      await page.screenshot({ path: `out/spikes/inspection-${key}.png`, fullPage: false });
      result.screenshot = `out/spikes/inspection-${key}.png`;
    } catch (error) {
      result.error = error.message;
    }
    results.push(result);
    await writeFile('out/spikes/inspection.json', JSON.stringify(results, null, 2));
    await context.close();
  }
}

await browser.close();
console.log(JSON.stringify(results.map((result) => ({
  key: `${result.target} ${result.profile}`,
  status: result.httpStatus,
  error: result.error,
  title: result.inspection?.title,
  finalUrl: result.inspection?.finalUrl,
  document: result.inspection?.document,
  sections: result.inspection?.sections?.length,
  fonts: result.inspection?.fonts,
  images: result.inspection?.images,
  media: result.inspection?.media,
  animations: result.inspection?.animations,
  errors: result.errors?.slice(0, 5),
})), null, 2));
