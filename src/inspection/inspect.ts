import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { AppError } from '../shared/errors.js';
import { closePage, launchChromium, openPage } from '../shared/browser.js';
import type { InspectionResult, SectionInspection } from '../shared/types.js';

const DEFAULT_VIEWPORT = { width: 360, height: 640, deviceScaleFactor: 3, isMobile: true, hasTouch: true } as const;

export async function inspectWebsite(url: string, outputPath?: string): Promise<InspectionResult> {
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
    session = await openPage(browser, DEFAULT_VIEWPORT);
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
    await page.waitForTimeout(2500);

    const inspection = await page.evaluate(() => {
      const sections: Array<{
        tag: string;
        id: string | null;
        selector: string;
        top: number;
        height: number;
        width: number;
        text: string;
      }> = [];
      for (const element of [...document.querySelectorAll('section, header, footer')].slice(0, 60)) {
        const box = element.getBoundingClientRect();
        const id = element.id || null;
        const dataReel = element.getAttribute('data-reel');
        const dataSection = element.getAttribute('data-section');
        const selector = id
          ? `#${CSS.escape(id)}`
          : dataReel
            ? `[data-reel="${dataReel}"]`
            : dataSection
              ? `[data-section="${dataSection}"]`
              : element.tagName.toLowerCase();
        sections.push({
          tag: element.tagName.toLowerCase(),
          id,
          selector,
          top: Math.round(box.top + window.scrollY),
          height: Math.round(box.height),
          width: Math.round(box.width),
          text: (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 120),
        });
      }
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
        sections,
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

    const warnings: string[] = [];
    if (inspection.document.scrollWidth > inspection.viewport.width) warnings.push('Horizontal overflow detected; review framing before capture.');
    if (inspection.images.failed.length > 0) warnings.push(`${inspection.images.failed.length} image(s) failed to load during inspection.`);
    if (errors.length > 0) warnings.push(`${errors.length} browser/network error entr${errors.length === 1 ? 'y' : 'ies'} recorded; review before capture.`);
    warnings.push('Inspection detection is advisory and does not guarantee capture success.');

    const result: InspectionResult = {
      url: parsed.toString(),
      finalUrl: inspection.finalUrl,
      title: inspection.title,
      httpStatus: response?.status() ?? null,
      inspectedAt: new Date().toISOString(),
      viewport: inspection.viewport,
      document: inspection.document,
      sections: inspection.sections satisfies SectionInspection[],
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
