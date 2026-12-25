import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Page } from 'playwright';
import { AppError, toAppError } from '../shared/errors.js';
import { browserMetadata, closePage, launchChromium, openPage } from '../shared/browser.js';
import type { CaptureScript, CaptureStep, CaptureResult, FullPageStillConfig, ScrollByStep, ScrollToStep, SectionTarget, StillCaptureOutput, StillCaptureResult, StillSlideConfig, StillTileCapture, ViewportConfig } from '../shared/types.js';
import { resolveSectionElement } from '../shared/section-targets.js';
import { emitProgress, type ProgressCallback } from '../shared/progress.js';
import {
  advanceVirtualTime,
  captureScreenshot,
  prepareVirtualClockNavigation,
  startVirtualClock,
  waitForPaint,
} from './virtual-clock.js';

interface TimedStep {
  step: CaptureStep;
  startMs: number;
  durationMs: number;
  executed: boolean;
  initialized: boolean;
  finalized: boolean;
  from?: number;
  to?: number;
}

export interface CaptureControllerOptions {
  framesDirectory: string;
  coverOutput?: string;
  onProgress?: ProgressCallback;
}

function isScrollStep(step: CaptureStep): step is ScrollToStep | ScrollByStep {
  return 'scrollTo' in step || 'scrollBy' in step;
}

function isInteractionStep(step: CaptureStep): step is Extract<CaptureStep, { hover: string } | { click: string } | { tap: string }> {
  return 'hover' in step || 'click' in step || 'tap' in step;
}

function expectedFingerprint(sectionTargets: SectionTarget[] | undefined, selector: string): string | undefined {
  return sectionTargets?.find((target) => target.selector === selector)?.fingerprint;
}

function stepDuration(step: CaptureStep): number {
  if ('wait' in step) return step.wait;
  if (isScrollStep(step)) return step.duration ?? 1000;
  if ('waitForSelector' in step) return step.duration ?? 1000;
  return step.waitAfter ?? 0;
}

function buildTimeline(steps: CaptureStep[]): TimedStep[] {
  let cursor = 0;
  return steps.map((step) => {
    const durationMs = stepDuration(step);
    const timed: TimedStep = {
      step,
      startMs: cursor,
      durationMs,
      executed: false,
      initialized: false,
      finalized: false,
    };
    cursor += durationMs;
    return timed;
  });
}

function timelineDuration(timeline: TimedStep[]): number {
  return timeline.reduce((total, item) => total + item.durationMs, 0);
}

function currentStepAt(timeline: TimedStep[], targetMs: number): string | undefined {
  let current: string | undefined;
  for (const timed of timeline) {
    if (targetMs >= timed.startMs) current = timed.step.id;
  }
  return current;
}

function easingValue(value: number, easing: ScrollToStep['easing']): number {
  const t = Math.max(0, Math.min(1, value));
  switch (easing) {
    case 'linear': return t;
    case 'easeIn': return t * t;
    case 'easeOut': return 1 - (1 - t) * (1 - t);
    case 'easeInOut': return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    default: return t;
  }
}

async function setScroll(page: Page, y: number): Promise<void> {
  await page.evaluate((nextY) => window.scrollTo(0, nextY), y);
}

async function resolveScrollTarget(page: Page, step: ScrollToStep | ScrollByStep, currentY: number, sectionTargets?: SectionTarget[]): Promise<number> {
  if ('scrollBy' in step) return currentY + step.scrollBy;
  if (typeof step.scrollTo === 'number') return step.scrollTo;
  const locator = await resolveSectionElement(page, step.scrollTo, {
    expectedFingerprint: expectedFingerprint(sectionTargets, step.scrollTo),
    stepId: step.id,
  });
  if (!locator) throw new AppError('missing_selector', `Scroll selector did not match: ${step.scrollTo}`, 'Update the capture script with a stable selector.', step.id);
  return locator.evaluate((element) => Math.round(element.getBoundingClientRect().top + window.scrollY));
}

async function performInteraction(page: Page, step: CaptureStep, viewport: ViewportConfig, sectionTargets?: SectionTarget[]): Promise<void> {
  if (!isInteractionStep(step)) return;
  const key = 'hover' in step ? 'hover' : 'click' in step ? 'click' : 'tap';
  const selector = 'hover' in step ? step.hover : 'click' in step ? step.click : step.tap;
  const locator = await resolveSectionElement(page, selector, {
    expectedFingerprint: expectedFingerprint(sectionTargets, selector),
    stepId: step.id,
  });
  if (!locator) throw new AppError('missing_selector', `${key} selector did not match: ${selector}`, 'Update the capture script with a stable selector.', step.id);
  try {
    if (key === 'hover') await locator.hover({ timeout: 5000 });
    else if (key === 'click') await locator.click({ timeout: 5000, noWaitAfter: true });
    else if (viewport.hasTouch === true) {
      await locator.tap({ timeout: 5000 });
    } else {
      await locator.click({ timeout: 5000, noWaitAfter: true });
    }
  } catch (error) {
    throw new AppError(
      'unsupported_interaction',
      `Could not perform ${key} on ${selector}: ${error instanceof Error ? error.message : String(error)}`,
      'Check that the element is visible, stable, and supported by the selected viewport.',
      step.id,
    );
  }
}

async function selectorIsVisible(page: Page, selector: string, stepId: string | undefined, sectionTargets?: SectionTarget[]): Promise<boolean> {
  try {
    const locator = await resolveSectionElement(page, selector, {
      allowMissing: true,
      expectedFingerprint: expectedFingerprint(sectionTargets, selector),
      stepId,
    });
    return locator ? await locator.isVisible() : false;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      'invalid_selector',
      `Invalid selector ${selector}: ${error instanceof Error ? error.message : String(error)}`,
      'Check the capture script selector syntax.',
      stepId,
    );
  }
}

interface StillRequest {
  kind: 'slide' | 'full-page';
  stepIndex: number;
  order: number;
  slideIndex?: number;
  slide?: StillSlideConfig;
  fullPage?: FullPageStillConfig;
}

function checkStillCancellation(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new AppError('cancelled', 'Capture cancelled by the user.', 'Partial stills were preserved for diagnosis; no final export was validated.');
  }
}

async function advanceStillTime(page: Page, durationMs: number, signal?: AbortSignal): Promise<void> {
  let remaining = durationMs;
  while (remaining > 0) {
    checkStillCancellation(signal);
    const chunk = Math.min(100, remaining);
    await advanceVirtualTime(page, chunk);
    remaining -= chunk;
  }
}

async function executeStillStep(page: Page, step: CaptureStep, viewport: ViewportConfig, signal?: AbortSignal, sectionTargets?: SectionTarget[]): Promise<void> {
  checkStillCancellation(signal);
  if ('wait' in step) {
    await advanceStillTime(page, step.wait, signal);
    return;
  }
  if (isScrollStep(step)) {
    const from = await page.evaluate(() => Math.round(window.scrollY));
    const to = await resolveScrollTarget(page, step, from, sectionTargets);
    const durationMs = step.duration ?? 1000;
    let elapsedMs = 0;
    while (elapsedMs < durationMs) {
      checkStillCancellation(signal);
      const chunk = Math.min(100, durationMs - elapsedMs);
      await advanceVirtualTime(page, chunk);
      elapsedMs += chunk;
      const progress = elapsedMs / durationMs;
      await setScroll(page, from + (to - from) * easingValue(progress, step.easing));
    }
    await setScroll(page, to);
    return;
  }
  if (isInteractionStep(step)) {
    await performInteraction(page, step, viewport, sectionTargets);
    await advanceStillTime(page, step.waitAfter ?? 0, signal);
    return;
  }
  if ('waitForSelector' in step) {
    const durationMs = step.duration ?? 1000;
    let elapsedMs = 0;
    let visible = false;
    while (elapsedMs < durationMs) {
      checkStillCancellation(signal);
      const chunk = Math.min(100, durationMs - elapsedMs);
      await advanceVirtualTime(page, chunk);
      elapsedMs += chunk;
      visible = visible || await selectorIsVisible(page, step.waitForSelector, step.id, sectionTargets);
    }
    if (!visible) {
      throw new AppError(
        'missing_selector',
        `Selector did not become visible within step ${step.id}: ${step.waitForSelector}`,
        'Check the selector and the scripted wait duration.',
        step.id,
      );
    }
    return;
  }
  throw new AppError('invalid_script', 'Unsupported still step.');
}

async function setScrollImmediate(page: Page, y: number): Promise<void> {
  await page.evaluate((nextY) => {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, nextY);
    root.style.scrollBehavior = previous;
  }, y);
}

async function captureFullPageTiles(page: Page, path: string, signal?: AbortSignal): Promise<StillTileCapture> {
  const metrics = await page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    documentHeight: document.documentElement.scrollHeight,
    viewportWidth: innerWidth,
    viewportHeight: innerHeight,
    scale: devicePixelRatio,
  }));
  if (metrics.documentWidth > metrics.viewportWidth) {
    throw new AppError('unsupported_dimensions', 'Full-page tile capture requires the document to fit the viewport width.', 'Resolve horizontal overflow or choose a wider viewport before capturing.');
  }
  const previousScroll = await page.evaluate(() => Math.round(window.scrollY));
  const overlap = Math.min(100, metrics.viewportHeight / 4);
  const step = Math.max(1, metrics.viewportHeight - overlap);
  const maxScroll = Math.max(0, metrics.documentHeight - metrics.viewportHeight);
  const positions: number[] = [];
  if (maxScroll === 0) {
    positions.push(0);
  } else {
    for (let y = 0; y < maxScroll; y += step) positions.push(y);
    if (positions[positions.length - 1] !== maxScroll) positions.push(maxScroll);
  }
  const tiles: StillTileCapture['tiles'] = [];
  try {
    for (let index = 0; index < positions.length; index += 1) {
      checkStillCancellation(signal);
      await setScrollImmediate(page, positions[index]);
      await advanceVirtualTime(page, 100);
      await waitForPaint(page);
      const actualTop = await page.evaluate(() => Math.round(window.scrollY));
      const tilePath = join(dirname(path), `tile-${String(index + 1).padStart(3, '0')}.png`);
      await page.screenshot({ path: tilePath, type: 'png', fullPage: false });
      tiles.push({ file: tilePath, top: actualTop });
    }
  } finally {
    await setScrollImmediate(page, previousScroll).catch(() => undefined);
  }
  return {
    tiles,
    documentWidth: metrics.documentWidth,
    documentHeight: metrics.documentHeight,
    viewportWidth: metrics.viewportWidth,
    viewportHeight: metrics.viewportHeight,
    scale: metrics.scale,
    overlap,
  };
}

async function openFreshPageForFullPage(page: Page, script: CaptureScript, hiddenSelectors: string[], warnings: string[]): Promise<{ page: Page; close: () => Promise<void> }> {
  const browser = page.context().browser();
  if (!browser) throw new AppError('browser_unavailable', 'Could not create an independent full-page browser context.');
  const session = await openPage(browser, script.viewport);
  const freshPage = session.page;
  try {
    await freshPage.bringToFront();
    freshPage.on('pageerror', (error) => warnings.push(`pageerror: ${error.message}`));
    freshPage.on('requestfailed', (request) => warnings.push(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`));
    freshPage.on('console', (message) => {
      if (message.type() === 'error') warnings.push(`console: ${message.text()}`);
    });
    await prepareVirtualClockNavigation(freshPage);
    try {
      await freshPage.goto(script.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    } catch (error) {
      throw new AppError('navigation_failed', `Could not open ${script.url} for full-page capture: ${error instanceof Error ? error.message : String(error)}`, 'Check the URL and network connection.');
    }
    await freshPage.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 10_000 }).catch((error) => {
      throw new AppError('asset_loading_failed', `Fonts did not become ready for full-page capture: ${error instanceof Error ? error.message : String(error)}`, 'Check font requests and network stability before capturing.');
    });
    warnings.push(...await startVirtualClock(freshPage));
    const settleMs = script.stills?.fullPage?.settleMs ?? 0;
    if (settleMs > 0) await advanceVirtualTime(freshPage, settleMs);
    await waitForPaint(freshPage);
    await hideStillSelectors(freshPage, hiddenSelectors);
    return { page: freshPage, close: () => closePage(session) };
  } catch (error) {
    await closePage(session).catch(() => undefined);
    throw error;
  }
}

async function captureStillRequest(
  page: Page,
  request: StillRequest,
  path: string,
  signal?: AbortSignal,
  reset?: () => Promise<{ page: Page; close: () => Promise<void> }>,
  sectionTargets?: SectionTarget[],
): Promise<StillTileCapture | undefined> {
  try {
    if (request.kind === 'full-page') {
      if (!reset) return await captureFullPageTiles(page, path, signal);
      const fresh = await reset();
      try {
        return await captureFullPageTiles(fresh.page, path, signal);
      } finally {
        await fresh.close().catch(() => undefined);
      }
    }
    const slide = request.slide;
    if (!slide) throw new AppError('invalid_script', 'Still slide configuration is missing.');
    if (!slide.selector) {
      await page.screenshot({ path, type: 'png', fullPage: false });
      return undefined;
    }
    const locator = await resolveSectionElement(page, slide.selector, {
      expectedFingerprint: expectedFingerprint(sectionTargets, slide.selector),
      stepId: slide.atStep,
    });
    if (!locator) throw new AppError('missing_selector', `Still selector did not match: ${slide.selector}`, 'Update the capture script with a stable selector.', slide.atStep);
    await locator.screenshot({ path, type: 'png', timeout: 10_000 });
    return undefined;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      'frame_capture_failed',
      `Could not capture still ${path}: ${error instanceof Error ? error.message : String(error)}`,
      'Check the selector, browser stability, and available disk space.',
      request.slide?.atStep,
    );
  }
}

async function hideStillSelectors(page: Page, selectors: string[]): Promise<void> {
  for (const selector of selectors) {
    try {
      await page.locator(selector).count();
    } catch (error) {
      throw new AppError('invalid_selector', `Invalid still hide selector ${selector}: ${error instanceof Error ? error.message : String(error)}`, 'Use valid CSS selectors in stills.hideSelectors.');
    }
  }
  if (selectors.length > 0) {
    await page.addStyleTag({ content: selectors.map((selector) => `${selector} { visibility: hidden !important; }`).join('\n') });
  }
}

export class CaptureController {
  constructor(private readonly script: CaptureScript, private readonly options: CaptureControllerOptions) {}

  async run(signal?: AbortSignal): Promise<CaptureResult> {
    if (signal?.aborted) throw new AppError('cancelled', 'Capture cancelled before browser launch.');
    await emitProgress(this.options.onProgress, { stage: 'preparing', message: 'Preparing the browser capture.' });
    const browser = await launchChromium();
    const metadata = browserMetadata(browser);
    let session: Awaited<ReturnType<typeof openPage>> | undefined;
    const warnings: string[] = [];
    try {
      session = await openPage(browser, this.script.viewport);
      const { page } = session;
      page.on('pageerror', (error) => warnings.push(`pageerror: ${error.message}`));
      page.on('requestfailed', (request) => warnings.push(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`));
      page.on('console', (message) => {
        if (message.type() === 'error') warnings.push(`console: ${message.text()}`);
      });

      await prepareVirtualClockNavigation(page);
      try {
        await page.goto(this.script.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      } catch (error) {
        throw new AppError('navigation_failed', `Could not navigate to ${this.script.url}: ${error instanceof Error ? error.message : String(error)}`, 'Check the URL and network connection.');
      }
      await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 10_000 }).catch((error) => {
        throw new AppError(
          'asset_loading_failed',
          `Fonts did not become ready: ${error instanceof Error ? error.message : String(error)}`,
          'Check font requests and network stability before capturing.',
        );
      });
      warnings.push(...await startVirtualClock(page));

      const timeline = buildTimeline(this.script.steps);
      const durationMs = timelineDuration(timeline);
      const frameInterval = 1000 / this.script.fps;
      const frameCount = Math.max(1, Math.round((durationMs / 1000) * this.script.fps));
      await emitProgress(this.options.onProgress, {
        stage: 'capturing',
        message: 'Capturing deterministic frames.',
        framesCaptured: 0,
        framesExpected: frameCount,
      });
      await mkdir(this.options.framesDirectory, { recursive: true });
      if (this.options.coverOutput) await mkdir(dirname(this.options.coverOutput), { recursive: true });

      let elapsedMs = 0;
      let coverWritten = false;
      let coverFrameIndex: number | undefined;
      for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
        if (signal?.aborted) {
          throw new AppError('cancelled', 'Capture cancelled by the user.', 'Partial frames were preserved for diagnosis; no final export was validated.');
        }
        const targetMs = frameIndex * frameInterval;

        for (const timed of timeline) {
          if (timed.executed || targetMs < timed.startMs) continue;
          if (isInteractionStep(timed.step)) {
            await performInteraction(page, timed.step, this.script.viewport, this.script.sectionTargets);
            timed.executed = true;
          }
        }

        if (targetMs > elapsedMs) {
          await advanceVirtualTime(page, targetMs - elapsedMs);
          elapsedMs = targetMs;
        }

        for (const timed of timeline) {
          if (!isScrollStep(timed.step) || targetMs < timed.startMs) continue;
          if (!timed.initialized) {
            timed.from = await page.evaluate(() => Math.round(window.scrollY));
            timed.to = await resolveScrollTarget(page, timed.step, timed.from, this.script.sectionTargets);
            timed.initialized = true;
          }
          const endMs = timed.startMs + timed.durationMs;
          if (targetMs >= endMs) {
            if (!timed.finalized) {
              await setScroll(page, timed.to!);
              timed.finalized = true;
            }
            continue;
          }
          const progress = timed.durationMs === 0 ? 1 : (targetMs - timed.startMs) / timed.durationMs;
          const eased = easingValue(progress, timed.step.easing);
          await setScroll(page, timed.from! + (timed.to! - timed.from!) * eased);
        }

        for (const timed of timeline) {
          if (!('waitForSelector' in timed.step) || targetMs < timed.startMs) continue;
          const visible = await selectorIsVisible(page, timed.step.waitForSelector, timed.step.id, this.script.sectionTargets);
          if (visible) {
            timed.executed = true;
          } else if (targetMs >= timed.startMs + timed.durationMs) {
            throw new AppError(
              'missing_selector',
              `Selector did not become visible within step ${timed.step.id}: ${timed.step.waitForSelector}`,
              'Check the selector and the scripted wait duration.',
              timed.step.id,
            );
          }
        }

        await waitForPaint(page);
        const framePath = `${this.options.framesDirectory}/frame-${String(frameIndex).padStart(5, '0')}.png`;
        await captureScreenshot(page, framePath);
        if (this.script.cover && this.options.coverOutput && !coverWritten) {
          const coverStep = timeline.find((item) => item.step.id === this.script.cover?.atStep);
          if (coverStep && targetMs >= coverStep.startMs + coverStep.durationMs) {
            const isJpeg = /\.jpe?g$/i.test(this.options.coverOutput);
            await page.screenshot({
              path: this.options.coverOutput,
              type: isJpeg ? 'jpeg' : 'png',
              ...(isJpeg ? { quality: 90 } : {}),
            });
            coverWritten = true;
            coverFrameIndex = frameIndex;
          }
        }
        await emitProgress(this.options.onProgress, {
          stage: 'capturing',
          message: 'Frame captured.',
          currentStep: currentStepAt(timeline, targetMs),
          framesCaptured: frameIndex + 1,
          framesExpected: frameCount,
        });
      }

      for (const timed of timeline) {
        if (!('waitForSelector' in timed.step) || timed.executed) continue;
        const visible = await selectorIsVisible(page, timed.step.waitForSelector, timed.step.id, this.script.sectionTargets);
        if (!visible) {
          throw new AppError(
            'missing_selector',
            `Selector did not become visible within step ${timed.step.id}: ${timed.step.waitForSelector}`,
            'Check the selector and the scripted wait duration.',
            timed.step.id,
          );
        }
      }

      return {
        framesDirectory: this.options.framesDirectory,
        frameCount,
        durationMs,
        fps: this.script.fps,
        finalUrl: page.url(),
        warnings,
        browser: metadata,
        coverFrameIndex,
      };
    } catch (error) {
      throw toAppError(error, 'frame_capture_failed');
    } finally {
      if (session) await closePage(session).catch(() => undefined);
      await browser.close().catch(() => undefined);
    }
  }

  async runStill(signal?: AbortSignal): Promise<StillCaptureResult> {
    checkStillCancellation(signal);
    await emitProgress(this.options.onProgress, { stage: 'preparing', message: 'Preparing the still capture.' });
    const stills = this.script.stills;
    if (!stills) {
      throw new AppError('invalid_script', 'Capture script has no stills configuration.', 'Add stills.slides or stills.fullPage to the capture script.');
    }
    const browser = await launchChromium();
    const metadata = browserMetadata(browser);
    let session: Awaited<ReturnType<typeof openPage>> | undefined;
    const warnings: string[] = [];
    try {
      session = await openPage(browser, this.script.viewport);
      const { page } = session;
      page.on('pageerror', (error) => warnings.push(`pageerror: ${error.message}`));
      page.on('requestfailed', (request) => warnings.push(`requestfailed: ${request.url()} ${request.failure()?.errorText ?? ''}`));
      page.on('console', (message) => {
        if (message.type() === 'error') warnings.push(`console: ${message.text()}`);
      });

      await prepareVirtualClockNavigation(page);
      try {
        await page.goto(this.script.url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      } catch (error) {
        throw new AppError('navigation_failed', `Could not navigate to ${this.script.url}: ${error instanceof Error ? error.message : String(error)}`, 'Check the URL and network connection.');
      }
      await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 10_000 }).catch((error) => {
        throw new AppError(
          'asset_loading_failed',
          `Fonts did not become ready: ${error instanceof Error ? error.message : String(error)}`,
          'Check font requests and network stability before capturing.',
        );
      });
      warnings.push(...await startVirtualClock(page));
      const hiddenSelectors = stills.hideSelectors ?? [];
      await hideStillSelectors(page, hiddenSelectors);
      await mkdir(this.options.framesDirectory, { recursive: true });

      const timeline = buildTimeline(this.script.steps);
      const requests: StillRequest[] = [];
      let order = 0;
      for (const [slideIndex, slide] of (stills.slides ?? []).entries()) {
        const stepIndex = timeline.findIndex((item) => item.step.id === slide.atStep);
        if (stepIndex < 0) throw new AppError('invalid_script', `Still slide ${slide.id} references unknown step: ${slide.atStep}`);
        requests.push({ kind: 'slide', stepIndex, order: order++, slideIndex, slide });
      }
      if (stills.fullPage) {
        const stepIndex = stills.fullPage.atStep
          ? timeline.findIndex((item) => item.step.id === stills.fullPage?.atStep)
          : timeline.length - 1;
        if (stepIndex < 0) throw new AppError('invalid_script', `Full-page capture references unknown step: ${stills.fullPage.atStep}`);
        if (stepIndex !== timeline.length - 1) {
          throw new AppError('invalid_script', 'Full-page tile capture requires fullPage to be the final scripted step.', 'Move stills.fullPage.atStep to the last step so lazy-loading tiles cannot shift later capture timing.');
        }
        requests.push({ kind: 'full-page', stepIndex, order: order++, fullPage: stills.fullPage });
      }
      requests.sort((left, right) => left.stepIndex - right.stepIndex || left.order - right.order);
      await emitProgress(this.options.onProgress, {
        stage: 'capturing',
        message: 'Capturing configured stills.',
        outputsCaptured: 0,
        outputsExpected: requests.length,
      });

      const outputs: StillCaptureOutput[] = [];
      let requestIndex = 0;
      for (let stepIndex = 0; stepIndex < timeline.length; stepIndex += 1) {
        checkStillCancellation(signal);
        const timed = timeline[stepIndex];
        await executeStillStep(page, timed.step, this.script.viewport, signal, this.script.sectionTargets);
        await waitForPaint(page);
        await emitProgress(this.options.onProgress, {
          stage: 'capturing',
          message: `Completed step ${timed.step.id}.`,
          currentStep: timed.step.id,
          outputsCaptured: outputs.length,
          outputsExpected: requests.length,
        });
        while (requestIndex < requests.length && requests[requestIndex].stepIndex === stepIndex) {
          const request = requests[requestIndex];
          const path = request.kind === 'slide'
            ? join(this.options.framesDirectory, `slide-${String((request.slideIndex ?? 0) + 1).padStart(3, '0')}.png`)
            : join(this.options.framesDirectory, 'full-page.png');
          const tileCapture = await captureStillRequest(
            page,
            request,
            path,
            signal,
            request.kind === 'full-page' ? () => openFreshPageForFullPage(page, this.script, hiddenSelectors, warnings) : undefined,
            this.script.sectionTargets,
          );
          outputs.push({
            id: request.kind === 'slide' ? request.slide!.id : 'full-page',
            ...(request.kind === 'slide' ? { file: path } : {}),
            kind: request.kind,
            stepId: timed.step.id,
            ...(request.slide?.selector ? { selector: request.slide.selector } : {}),
            ...(request.slide?.focal ? { focal: request.slide.focal } : {}),
            ...(tileCapture ? { tileCapture } : {}),
          });
          requestIndex += 1;
          await emitProgress(this.options.onProgress, {
            stage: 'capturing',
            message: `Captured ${outputs.length} of ${requests.length} still outputs.`,
            currentStep: timed.step.id,
            outputsCaptured: outputs.length,
            outputsExpected: requests.length,
          });
        }
      }
      if (requestIndex !== requests.length) throw new AppError('invalid_script', 'Not all configured still captures could be executed.');
      return {
        finalUrl: page.url(),
        durationMs: timelineDuration(timeline),
        warnings,
        browser: metadata,
        outputs,
        ...(hiddenSelectors.length > 0 ? { hiddenSelectors } : {}),
      };
    } catch (error) {
      throw toAppError(error, 'frame_capture_failed');
    } finally {
      if (session) await closePage(session).catch(() => undefined);
      await browser.close().catch(() => undefined);
    }
  }
}
