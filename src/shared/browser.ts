import { createRequire } from 'node:module';
import { chromium, devices, type Browser, type BrowserContext, type Page } from 'playwright';
import { AppError } from './errors.js';
import type { ViewportConfig } from './types.js';

const require = createRequire(import.meta.url);
const playwrightPackage = require('playwright/package.json') as { version: string };

export interface BrowserPage {
  browser: Browser;
  context: BrowserContext;
  page: Page;
}

export async function launchChromium(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    throw new AppError(
      'browser_unavailable',
      `Chromium could not be launched: ${error instanceof Error ? error.message : String(error)}`,
      'Run npx playwright install chromium and check the Playwright installation.',
    );
  }
}

export async function openPage(browser: Browser, viewport: ViewportConfig): Promise<BrowserPage> {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    isMobile: viewport.isMobile ?? false,
    hasTouch: viewport.hasTouch ?? false,
    ...(viewport.isMobile ? { userAgent: devices['Pixel 7'].userAgent } : {}),
  });
  const page = await context.newPage();
  return { browser, context, page };
}

export async function closePage(session: BrowserPage): Promise<void> {
  await session.context.close();
}

export function browserMetadata(browser: Browser): { name: string; version: string; playwright: string } {
  return { name: 'chromium', version: browser.version(), playwright: playwrightPackage.version };
}
