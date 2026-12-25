import type { Page } from 'playwright';
import { AppError } from '../shared/errors.js';

declare global {
  interface Window {
    __njNativeRAF?: (callback: () => void) => void;
  }
}

export async function prepareVirtualClockNavigation(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__njNativeRAF = window.requestAnimationFrame.bind(window);
  });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
}

async function advanceCssAnimations(page: Page, deltaMs: number): Promise<void> {
  await page.evaluate((delta) => {
    for (const animation of document.getAnimations()) {
      if (animation.playState === 'running') animation.pause();
      const currentTime = typeof animation.currentTime === 'number' ? animation.currentTime : 0;
      animation.currentTime = currentTime + delta;
    }
  }, deltaMs);
}

export async function startVirtualClock(page: Page): Promise<string[]> {
  const warnings: string[] = [];
  try {
    await page.waitForFunction(() => {
      const loader = [...document.querySelectorAll('[class*="loader"]')].find((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        return style.position === 'fixed' && box.width >= innerWidth * 0.8 && box.height >= innerHeight * 0.8;
      });
      if (!loader) return true;
      const style = getComputedStyle(loader);
      return style.display === 'none'
        || style.visibility === 'hidden'
        || style.opacity === '0'
        || style.clipPath === 'inset(0px 0px 100%)'
        || style.clipPath === 'inset(0% 0px 100%)';
    }, null, { timeout: 20_000 });
  } catch {
    throw new AppError(
      'asset_loading_failed',
      'The intro loader did not reach a hidden state within 20 seconds.',
      'Adjust the page readiness strategy or capture script; refusing to capture a masked preloader.',
    );
  }

  try {
    const pausedAt = await page.evaluate(() => Date.now() + 10_000);
    await page.clock.pauseAt(pausedAt);
  } catch {
    const pausedAt = await page.evaluate(() => Date.now() + 60_000);
    await page.clock.pauseAt(pausedAt);
  }
  await advanceCssAnimations(page, 0);
  return warnings;
}

export async function advanceVirtualTime(page: Page, deltaMs: number): Promise<void> {
  let remaining = deltaMs;
  while (remaining > 0) {
    const chunk = Math.min(remaining, 100);
    await page.clock.runFor(chunk);
    await advanceCssAnimations(page, chunk);
    remaining -= chunk;
  }
}

export async function waitForPaint(page: Page): Promise<void> {
  try {
    await page.evaluate(() => new Promise<void>((resolve) => {
      const nativeRaf = window.__njNativeRAF;
      if (!nativeRaf) {
        resolve();
        return;
      }
      nativeRaf(() => nativeRaf(() => resolve()));
    }));
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export async function captureScreenshot(page: Page, path: string): Promise<Buffer> {
  try {
    return await page.screenshot({ path, fullPage: false });
  } catch (error) {
    throw new AppError(
      'frame_capture_failed',
      `Could not capture frame ${path}: ${error instanceof Error ? error.message : String(error)}`,
      'Check browser stability and available disk space.',
    );
  }
}
