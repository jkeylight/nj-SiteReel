import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
const page = await context.newPage();
await page.goto('https://empathy-studio.vercel.app/', { waitUntil: 'domcontentloaded' });
const inspect = async (label) => {
  const state = await page.evaluate(() => ({
    label: null,
    scrollY: Math.round(window.scrollY),
    readyState: document.readyState,
    topElement: (() => {
      const element = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      return element ? `${element.tagName}.${element.className}` : null;
    })(),
    loaders: [...document.querySelectorAll('[class*="loader"], [class*="curtain"]')].map((element) => ({
      tag: element.tagName,
      classes: element.className,
      opacity: getComputedStyle(element).opacity,
      visibility: getComputedStyle(element).visibility,
      display: getComputedStyle(element).display,
      position: getComputedStyle(element).position,
      pointerEvents: getComputedStyle(element).pointerEvents,
      clipPath: getComputedStyle(element).clipPath,
      zIndex: getComputedStyle(element).zIndex,
      rect: (() => { const box = element.getBoundingClientRect(); return { top: box.top, left: box.left, width: box.width, height: box.height }; })(),
      transform: getComputedStyle(element).transform,
      text: (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 100),
      animations: element.getAnimations().map((animation) => ({ playState: animation.playState, currentTime: animation.currentTime })),
    })),
  }));
  state.label = label;
  console.log(JSON.stringify(state, null, 2));
};
await page.waitForTimeout(10000);
await inspect('after 5 seconds');
await page.locator('section').nth(1).scrollIntoViewIfNeeded();
await page.waitForTimeout(10000);
await inspect('after scrolling');
await browser.close();
