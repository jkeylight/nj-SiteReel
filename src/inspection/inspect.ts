import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { AppError } from '../shared/errors.js';
import { closePage, launchChromium, openPage } from '../shared/browser.js';
import { resolveSectionElement, sectionTargetDetails } from '../shared/section-targets.js';
import type { InspectionResult, SectionInspection, ViewportConfig } from '../shared/types.js';

const DEFAULT_VIEWPORT = { width: 360, height: 640, deviceScaleFactor: 3, isMobile: true, hasTouch: true } as const;
// Semantic sections and explicit capture attributes are preferred. Div candidates
// are limited to likely content containers; decorative/layout wrappers are filtered below.
const SECTION_DISCOVERY_SELECTOR = [
  'section',
  'header',
  'footer',
  '[data-reel]',
  '[data-section]',
  '[data-capture]',
  'div.section',
  'div[class*="section" i]',
  'div[id]',
  'main > div',
  'body > div',
  'div[role="region"]',
  'div[aria-label]',
].join(',');

export interface InspectionOptions {
  viewport?: ViewportConfig;
  screenshotPath?: string;
  selector?: string;
  expectedFingerprint?: string;
  waitForLoader?: boolean;
}

export async function inspectWebsite(url: string, outputPath?: string, options: InspectionOptions = {}): Promise<InspectionResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new AppError('invalid_url', `Invalid inspection URL: ${url}`, 'Use an absolute http:// or https:// URL.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new AppError('invalid_url', 'Only http:// and https:// inspection URLs are supported.');
  }

  const browser = await launchChromium();
  let session: Awaited<ReturnType<typeof openPage>> | undefined;
  const errors: string[] = [];
  try {
    session = await openPage(browser, options.viewport ?? DEFAULT_VIEWPORT);
    const { page } = session;
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });
    page.on('requestfailed', (request) => errors.push(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`));

    let response;
    try {
      response = await page.goto(parsed.toString(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
    } catch (error) {
      throw new AppError('navigation_failed', `Could not navigate to ${parsed}: ${error instanceof Error ? error.message : String(error)}`, 'Check the URL and network connection.');
    }
    await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 10_000 }).catch((error) => {
      errors.push(`font readiness: ${error instanceof Error ? error.message : String(error)}`);
    });
    if (options.waitForLoader) {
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
          || style.clipPath === 'inset(0% 0% 100%)';
      }, null, { timeout: 20_000 }).catch((error) => {
        throw new AppError('asset_loading_failed', `The intro loader did not reach a hidden state for preview: ${error instanceof Error ? error.message : String(error)}`, 'Wait for the source intro to finish before previewing or capturing.');
      });
    }
    await page.waitForTimeout(2500);

    const sectionHandles = await page.$$(SECTION_DISCOVERY_SELECTOR);
    const sections: SectionInspection[] = [];
    let skippedShadowSections = 0;
    for (const handle of sectionHandles) {
      if (sections.length >= 60) {
        await handle.dispose();
        continue;
      }
      try {
        const disposition = await handle.evaluate((element) => {
          if (element.getRootNode() !== element.ownerDocument) return 'shadow';
          const explicit = element.matches('[data-reel],[data-section],[data-capture],div.section,div[class*="section" i],div[id],div[role="region"],div[aria-label]');
          if (element.tagName.toLowerCase() === 'div' && !explicit && element.querySelector('section,header,footer')) return 'wrapper';
          if (element.tagName.toLowerCase() === 'div' && !explicit && !(element.textContent ?? '').trim() && !element.querySelector('img,svg,canvas,video,picture')) return 'decorative';
          return 'include';
        });
        if (disposition === 'shadow') {
          skippedShadowSections += 1;
          continue;
        }
        if (disposition === 'wrapper' || disposition === 'decorative') continue;
        sections.push(await handle.evaluate(sectionTargetDetails));
      } catch (error) {
        throw new AppError(
          'invalid_selector',
          `Could not create a unique inspected section selector: ${error instanceof Error ? error.message : String(error)}`,
          'Review the page structure and provide a stable capture attribute or ID.',
        );
      } finally {
        await handle.dispose();
      }
    }

    const inspection = await page.evaluate(() => {
      const images = [...document.images];
      const fixedOrSticky = [...document.querySelectorAll('body *')]
        .filter((element) => ['fixed', 'sticky'].includes(getComputedStyle(element).position))
        .slice(0, 40)
        .map((element) => {
          const box = element.getBoundingClientRect();
          return {
            tag: element.tagName.toLowerCase(),
            id: element.id || null,
            position: getComputedStyle(element).position,
            top: Math.round(box.top + window.scrollY),
            height: Math.round(box.height),
            width: Math.round(box.width),
          };
        });
      return {
        title: document.title,
        finalUrl: location.href,
        viewport: { width: innerWidth, height: innerHeight },
        document: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
        fonts: {
          status: document.fonts.status,
          families: [...new Set([...document.fonts].map((font) => font.family))],
        },
        images: {
          count: images.length,
          loaded: images.filter((image) => image.complete && image.naturalWidth > 0).length,
          failed: images.filter((image) => image.complete && image.naturalWidth === 0).map((image) => image.currentSrc || image.src),
        },
        media: { videos: document.querySelectorAll('video').length, canvases: document.querySelectorAll('canvas').length },
        fixedOrSticky,
      };
    });

    const previewLocator = options.selector
      ? await resolveSectionElement(page, options.selector, { expectedFingerprint: options.expectedFingerprint })
      : undefined;
    if (options.screenshotPath) {
      await mkdir(dirname(options.screenshotPath), { recursive: true });
      try {
        if (options.selector) {
          if (!previewLocator) throw new AppError('missing_selector', `Preview selector did not match: ${options.selector}`);
          await previewLocator.screenshot({ path: options.screenshotPath, type: 'png', timeout: 10_000 });
        } else {
          await page.screenshot({ path: options.screenshotPath, type: 'png', fullPage: false });
        }
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError('frame_capture_failed', `Could not capture preview: ${error instanceof Error ? error.message : String(error)}`, 'Check the selector, browser stability, and available disk space.');
      }
    }

    const warnings: string[] = [];
    if (inspection.document.scrollWidth > inspection.viewport.width) warnings.push('Horizontal overflow detected; review framing before capture.');
    if (inspection.images.failed.length > 0) warnings.push(`${inspection.images.failed.length} image(s) failed to load during inspection.`);
    if (errors.length > 0) warnings.push(`${errors.length} browser/network error entr${errors.length === 1 ? 'y' : 'ies'} recorded; review before capture.`);
    if (skippedShadowSections > 0) warnings.push(`${skippedShadowSections} shadow-DOM candidate(s) skipped because document selectors cannot reliably target them.`);
    warnings.push('Inspection detection is advisory and does not guarantee capture success.');

    const result: InspectionResult = {
      url: parsed.toString(),
      finalUrl: inspection.finalUrl,
      title: inspection.title,
      httpStatus: response?.status() ?? null,
      inspectedAt: new Date().toISOString(),
      viewport: inspection.viewport,
      document: inspection.document,
      sections,
      fonts: inspection.fonts,
      images: inspection.images,
      media: inspection.media,
      fixedOrSticky: inspection.fixedOrSticky,
      warnings,
      errors,
    };
    if (outputPath) {
      await mkdir(dirname(outputPath), { recursive: true });
      await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    }
    return result;
  } finally {
    if (session) await closePage(session);
    await browser.close();
  }
}
