import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppError } from './errors.js';
import type { CaptureScript, CaptureStep, InspectionResult, OutputProfile, ProfileName, SectionTarget, StillCaptureConfig, StillFocalPosition, StillImageFormat, StillSlideConfig, StudioEndingConfig, ViewportConfig } from './types.js';
import { withInspectionTargets } from './section-targets.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(message: string): never {
  throw new AppError('invalid_script', message, 'Check the capture script structure and try again.');
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') invalid(`${field} must be a non-empty string.`);
  return value;
}

function numberValue(value: unknown, field: string, options: { min?: number; integer?: boolean } = {}): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(`${field} must be a finite number.`);
  if (options.min !== undefined && value < options.min) invalid(`${field} must be at least ${options.min}.`);
  if (options.integer && !Number.isInteger(value)) invalid(`${field} must be an integer.`);
  return value;
}

function optionalNumber(value: unknown, field: string, min = 0): number | undefined {
  if (value === undefined) return undefined;
  return numberValue(value, field, { min });
}

export function validateViewport(value: unknown): ViewportConfig {
  if (!isRecord(value)) invalid('viewport must be an object.');
  const viewport: ViewportConfig = {
    width: numberValue(value.width, 'viewport.width', { min: 1, integer: true }),
    height: numberValue(value.height, 'viewport.height', { min: 1, integer: true }),
    deviceScaleFactor: numberValue(value.deviceScaleFactor, 'viewport.deviceScaleFactor', { min: 0.1 }),
  };
  if (value.isMobile !== undefined) {
    if (typeof value.isMobile !== 'boolean') invalid('viewport.isMobile must be a boolean.');
    viewport.isMobile = value.isMobile;
  }
  if (value.hasTouch !== undefined) {
    if (typeof value.hasTouch !== 'boolean') invalid('viewport.hasTouch must be a boolean.');
    viewport.hasTouch = value.hasTouch;
  }
  return viewport;
}

function validateStep(value: unknown, index: number): CaptureStep {
  if (!isRecord(value)) invalid(`steps[${index}] must be an object.`);
  const id = requiredString(value.id, `steps[${index}].id`);
  if (value.reason !== undefined && typeof value.reason !== 'string') invalid(`steps[${index}].reason must be a string.`);
  const base = { id, ...(value.reason !== undefined ? { reason: value.reason as string } : {}) };

  if (value.wait !== undefined) {
    return { ...base, wait: numberValue(value.wait, `steps[${index}].wait`, { min: 0 }) };
  }
  if (value.scrollTo !== undefined) {
    if (typeof value.scrollTo !== 'string' && typeof value.scrollTo !== 'number') invalid(`steps[${index}].scrollTo must be a selector or number.`);
    const easing = value.easing ?? 'easeInOut';
    if (!['linear', 'easeIn', 'easeOut', 'easeInOut'].includes(easing as string)) invalid(`steps[${index}].easing is invalid.`);
    return {
      ...base,
      scrollTo: value.scrollTo,
      ...(value.duration !== undefined ? { duration: numberValue(value.duration, `steps[${index}].duration`, { min: 1 }) } : {}),
      easing: easing as 'linear' | 'easeIn' | 'easeOut' | 'easeInOut',
    };
  }
  if (value.scrollBy !== undefined) {
    const easing = value.easing ?? 'easeInOut';
    if (!['linear', 'easeIn', 'easeOut', 'easeInOut'].includes(easing as string)) invalid(`steps[${index}].easing is invalid.`);
    return {
      ...base,
      scrollBy: numberValue(value.scrollBy, `steps[${index}].scrollBy`),
      ...(value.duration !== undefined ? { duration: numberValue(value.duration, `steps[${index}].duration`, { min: 1 }) } : {}),
      easing: easing as 'linear' | 'easeIn' | 'easeOut' | 'easeInOut',
    };
  }
  for (const key of ['hover', 'click', 'tap'] as const) {
    if (value[key] !== undefined) {
      return {
        ...base,
        [key]: requiredString(value[key], `steps[${index}].${key}`),
        ...(value.waitAfter !== undefined ? { waitAfter: numberValue(value.waitAfter, `steps[${index}].waitAfter`, { min: 0 }) } : {}),
      } as CaptureStep;
    }
  }
  if (value.waitForSelector !== undefined) {
    return {
      ...base,
      waitForSelector: requiredString(value.waitForSelector, `steps[${index}].waitForSelector`),
      ...(value.duration !== undefined ? { duration: numberValue(value.duration, `steps[${index}].duration`, { min: 1 }) } : {}),
    };
  }
  return invalid(`steps[${index}] has no supported action.`);
}

function validateStillFormat(value: unknown, field: string): StillImageFormat | undefined {
  if (value === undefined) return undefined;
  if (value !== 'png' && value !== 'jpeg') invalid(`${field} must be png or jpeg.`);
  return value;
}

export function validateFocal(value: unknown, field: string): StillFocalPosition {
  if (typeof value === 'string') {
    if (!['top', 'center', 'bottom', 'left', 'right'].includes(value)) invalid(`${field} is invalid.`);
    return value as StillFocalPosition;
  }
  if (!isRecord(value)) invalid(`${field} must be a focal anchor or an object with x and y coordinates.`);
  const x = numberValue(value.x, `${field}.x`, { min: 0 });
  const y = numberValue(value.y, `${field}.y`, { min: 0 });
  if (x > 1 || y > 1) invalid(`${field} coordinates must be between 0 and 1.`);
  return { x, y };
}

function validateStills(value: unknown, stepIds: Set<string>): StillCaptureConfig {
  if (!isRecord(value)) invalid('stills must be an object.');
  const result: StillCaptureConfig = {};
  if (value.slides !== undefined) {
    if (!Array.isArray(value.slides) || value.slides.length === 0) invalid('stills.slides must be a non-empty array.');
    const slideIds = new Set<string>();
    result.slides = value.slides.map((slide, index) => {
      if (!isRecord(slide)) invalid(`stills.slides[${index}] must be an object.`);
      const id = requiredString(slide.id, `stills.slides[${index}].id`);
      if (slideIds.has(id)) invalid(`Duplicate still slide id: ${id}`);
      slideIds.add(id);
      const atStep = requiredString(slide.atStep, `stills.slides[${index}].atStep`);
      if (!stepIds.has(atStep)) invalid(`stills.slides[${index}].atStep references unknown step: ${atStep}`);
      const parsed: StillSlideConfig = { id, atStep };
      if (slide.selector !== undefined) parsed.selector = requiredString(slide.selector, `stills.slides[${index}].selector`);
      if (slide.focal !== undefined) parsed.focal = validateFocal(slide.focal, `stills.slides[${index}].focal`);
      const format = validateStillFormat(slide.format, `stills.slides[${index}].format`);
      if (format) parsed.format = format;
      return parsed;
    });
  }
  if (value.fullPage !== undefined) {
    if (!isRecord(value.fullPage)) invalid('stills.fullPage must be an object.');
    const fullPage: NonNullable<StillCaptureConfig['fullPage']> = {};
    if (value.fullPage.atStep !== undefined) {
      const atStep = requiredString(value.fullPage.atStep, 'stills.fullPage.atStep');
      if (!stepIds.has(atStep)) invalid(`stills.fullPage.atStep references unknown step: ${atStep}`);
      fullPage.atStep = atStep;
    }
    if (value.fullPage.sliceHeight !== undefined) {
      fullPage.sliceHeight = numberValue(value.fullPage.sliceHeight, 'stills.fullPage.sliceHeight', { min: 1, integer: true });
    }
    if (value.fullPage.overlap !== undefined) {
      fullPage.overlap = numberValue(value.fullPage.overlap, 'stills.fullPage.overlap', { min: 0, integer: true });
    }
    if (fullPage.sliceHeight !== undefined && fullPage.overlap !== undefined && fullPage.overlap >= fullPage.sliceHeight) {
      invalid('stills.fullPage.overlap must be smaller than sliceHeight.');
    }
    const format = validateStillFormat(value.fullPage.format, 'stills.fullPage.format');
    if (format) fullPage.format = format;
    if (value.fullPage.settleMs !== undefined) {
      fullPage.settleMs = numberValue(value.fullPage.settleMs, 'stills.fullPage.settleMs', { min: 0 });
    }
    result.fullPage = fullPage;
  }
  if (value.hideSelectors !== undefined) {
    if (!Array.isArray(value.hideSelectors) || value.hideSelectors.some((selector) => typeof selector !== 'string' || selector.trim() === '')) {
      invalid('stills.hideSelectors must be an array of non-empty CSS selectors.');
    }
    result.hideSelectors = value.hideSelectors.map((selector) => requiredString(selector, 'stills.hideSelectors'));
  }
  if (!result.slides && !result.fullPage) invalid('stills must configure at least one slide or fullPage capture.');
  return result;
}

export function validateCaptureScript(value: unknown): CaptureScript {
  if (!isRecord(value)) invalid('Capture script must be a JSON object.');
  let url: URL;
  try {
    url = new URL(requiredString(value.url, 'url'));
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('invalid_url', 'Capture script url is not a valid URL.', 'Use an absolute http:// or https:// URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new AppError('invalid_url', 'Only http:// and https:// capture URLs are supported.');
  }
  if (!Array.isArray(value.steps) || value.steps.length === 0) invalid('steps must be a non-empty array.');
  const steps = value.steps.map(validateStep);
  const ids = new Set<string>();
  for (const step of steps) {
    if (ids.has(step.id)) invalid(`Duplicate step id: ${step.id}`);
    ids.add(step.id);
  }
  const script: CaptureScript = {
    url: url.toString(),
    viewport: validateViewport(value.viewport),
    fps: numberValue(value.fps, 'fps', { min: 1 }),
    steps,
  };
  if (value.cover !== undefined) {
    if (!isRecord(value.cover)) invalid('cover must be an object.');
    const atStep = requiredString(value.cover.atStep, 'cover.atStep');
    if (!ids.has(atStep)) invalid(`cover.atStep references unknown step: ${atStep}`);
    script.cover = { atStep, output: requiredString(value.cover.output, 'cover.output') };
  }
  if (value.stills !== undefined) script.stills = validateStills(value.stills, ids);
  if (value.sectionTargets !== undefined) script.sectionTargets = validateSectionTargets(value.sectionTargets);
  if (value.studioEnding !== undefined) script.studioEnding = validateStudioEnding(value.studioEnding);
  return script;
}

function validateSectionTargets(value: unknown): SectionTarget[] {
  if (!Array.isArray(value)) invalid('sectionTargets must be an array.');
  const selectors = new Set<string>();
  return value.map((target, index) => {
    if (!isRecord(target)) invalid(`sectionTargets[${index}] must be an object.`);
    const selector = requiredString(target.selector, `sectionTargets[${index}].selector`);
    const fingerprint = requiredString(target.fingerprint, `sectionTargets[${index}].fingerprint`);
    if (selectors.has(selector)) invalid(`Duplicate section target selector: ${selector}`);
    selectors.add(selector);
    return { selector, fingerprint };
  });
}

function validateStudioEnding(value: unknown): StudioEndingConfig {
  if (!isRecord(value)) invalid('studioEnding must be an object.');
  if (typeof value.enabled !== 'boolean') invalid('studioEnding.enabled must be a boolean.');
  const result: StudioEndingConfig = { enabled: value.enabled };
  if (value.profile !== undefined) result.profile = requiredString(value.profile, 'studioEnding.profile');
  if (value.carousel !== undefined) {
    if (typeof value.carousel !== 'boolean') invalid('studioEnding.carousel must be a boolean.');
    result.carousel = value.carousel;
  }
  if (value.reel !== undefined) {
    if (typeof value.reel !== 'boolean') invalid('studioEnding.reel must be a boolean.');
    result.reel = value.reel;
  }
  if (value.durationSeconds !== undefined) {
    result.durationSeconds = numberValue(value.durationSeconds, 'studioEnding.durationSeconds', { min: 0.1 });
    if (result.durationSeconds > 60) invalid('studioEnding.durationSeconds must not exceed 60 seconds.');
  }
  if (result.enabled && !result.profile) invalid('studioEnding.profile is required when studioEnding is enabled.');
  return result;
}

export async function loadCaptureScript(path: string): Promise<CaptureScript> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new AppError('invalid_script', `Cannot read capture script: ${path}`, 'Provide an existing JSON capture script.');
  }
  try {
    const script = validateCaptureScript(JSON.parse(text));
    try {
      const inspection = JSON.parse(await readFile(join(dirname(path), 'inspection.json'), 'utf8')) as InspectionResult;
      if (inspection.url === script.url && Array.isArray(inspection.sections)) {
        return withInspectionTargets(script, inspection.sections);
      }
    } catch {
      // Inspection metadata is optional; strict selector resolution still applies.
    }
    return script;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('invalid_script', `Capture script is not valid JSON: ${path}`);
  }
}

export function getOutputProfile(name: ProfileName): OutputProfile {
  switch (name) {
    case 'instagram-reel':
      return { name, width: 1080, height: 1920, fps: 30, format: 'mp4' };
    case 'instagram-carousel':
      return { name, width: 1080, height: 1350, fps: 30, format: 'jpeg' };
    case 'full-screen':
      return { name, width: 360, height: 640, fps: 30, format: 'png' };
  }
}
