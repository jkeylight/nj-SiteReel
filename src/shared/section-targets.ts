import type { Locator, Page } from 'playwright';
import { AppError } from './errors.js';
import type { CaptureScript, SectionInspection } from './types.js';

export interface ResolveSectionOptions {
  expectedFingerprint?: string;
  stepId?: string;
  allowMissing?: boolean;
}

/**
 * Return stable identity details for an inspected section.
 *
 * Playwright serializes this function into the browser. Keep its body
 * self-contained: imported helpers and module variables are not available
 * inside the page.
 */
export function sectionTargetDetails(element: Element): SectionInspection {
  const document = element.ownerDocument;
  const normalize = (value: string | null) => (value ?? '').trim().replace(/\s+/g, ' ');
  const signature = JSON.stringify({
    tag: element.tagName.toLowerCase(),
    id: element.id || null,
    dataReel: element.getAttribute('data-reel'),
    dataSection: element.getAttribute('data-section'),
    dataCapture: element.getAttribute('data-capture'),
    text: normalize(element.textContent),
  });
  let firstHash = 2166136261;
  let secondHash = 2246822519;
  for (let index = 0; index < signature.length; index += 1) {
    const code = signature.charCodeAt(index);
    firstHash = Math.imul(firstHash ^ code, 16777619);
    secondHash = Math.imul(secondHash ^ code, 2246822519);
  }
  const fingerprint = `${(firstHash >>> 0).toString(16).padStart(8, '0')}${(secondHash >>> 0).toString(16).padStart(8, '0')}-${signature.length}`;

  const pathParts: string[] = [];
  let current: Element | null = element;
  while (current) {
    const tag = current.tagName.toLowerCase();
    const parent: Element | null = current.parentElement;
    if (!parent) {
      pathParts.unshift(tag);
      break;
    }
    const siblings = [...parent.children].filter((sibling) => sibling.tagName === current!.tagName);
    const index = siblings.indexOf(current) + 1;
    pathParts.unshift(`${tag}:nth-of-type(${index})`);
    current = parent;
  }
  const structuralPath = pathParts.join(' > ');
  const candidates: string[] = [];
  for (const attribute of ['data-reel', 'data-section', 'data-capture']) {
    const value = element.getAttribute(attribute);
    if (value) candidates.push(`[${attribute}=${JSON.stringify(value)}]`);
  }
  if (element.id) candidates.push(`#${CSS.escape(element.id)}`);
  candidates.push(element.tagName.toLowerCase(), structuralPath);

  let selector = structuralPath;
  for (const candidate of candidates) {
    try {
      const matches = document.querySelectorAll(candidate);
      if (matches.length === 1 && matches[0] === element) {
        selector = candidate;
        break;
      }
    } catch {
      // Try the next stable candidate; the structural path is the fallback.
    }
  }
  const matches = document.querySelectorAll(selector);
  if (matches.length !== 1 || matches[0] !== element) {
    throw new Error(`Could not create a unique selector for ${element.tagName.toLowerCase()} at ${structuralPath} (id: ${element.id || 'none'}).`);
  }

  const box = element.getBoundingClientRect();
  return {
    tag: element.tagName.toLowerCase(),
    id: element.id || null,
    selector,
    fingerprint,
    top: Math.round(box.top + window.scrollY),
    height: Math.round(box.height),
    width: Math.round(box.width),
    text: normalize(element.textContent).slice(0, 120),
  };
}

function selectorError(error: unknown, selector: string, stepId?: string): AppError {
  return new AppError(
    'invalid_selector',
    `Could not resolve selector ${selector}: ${error instanceof Error ? error.message : String(error)}`,
    'Use a valid CSS or Playwright selector and re-inspect the page.',
    stepId,
  );
}

/** Resolve exactly one target and optionally verify its inspected identity. */
export async function resolveSectionElement(
  page: Page,
  selector: string,
  options: ResolveSectionOptions = {},
): Promise<Locator | undefined> {
  let locator: Locator;
  try {
    locator = page.locator(selector);
  } catch (error) {
    throw selectorError(error, selector, options.stepId);
  }

  let count: number;
  try {
    count = await locator.count();
  } catch (error) {
    throw selectorError(error, selector, options.stepId);
  }
  if (count === 0) {
    if (options.allowMissing) return undefined;
    throw new AppError(
      'missing_selector',
      `Section target did not match: ${selector}`,
      'Re-inspect the page and update the capture script; refusing to capture another section.',
      options.stepId,
    );
  }
  if (count !== 1) {
    throw new AppError(
      'ambiguous_selector',
      `Section target matched ${count} elements: ${selector}`,
      'Re-inspect the page and choose a unique section selector; refusing to choose the first match.',
      options.stepId,
    );
  }

  let details: SectionInspection;
  try {
    details = await locator.evaluate(sectionTargetDetails);
  } catch (error) {
    throw selectorError(error, selector, options.stepId);
  }
  if (options.expectedFingerprint && details.fingerprint !== options.expectedFingerprint) {
    throw new AppError(
      'stale_selector',
      `Section target changed since inspection: ${selector}`,
      'Re-inspect the page and review the section before capturing; the previous target is not safe to use.',
      options.stepId,
    );
  }
  return locator;
}

export function scriptSelectors(script: CaptureScript): Set<string> {
  const selectors = new Set<string>();
  for (const step of script.steps) {
    if ('scrollTo' in step && typeof step.scrollTo === 'string') selectors.add(step.scrollTo);
    if ('hover' in step) selectors.add(step.hover);
    if ('click' in step) selectors.add(step.click);
    if ('tap' in step) selectors.add(step.tap);
    if ('waitForSelector' in step) selectors.add(step.waitForSelector);
  }
  for (const slide of script.stills?.slides ?? []) {
    if (slide.selector) selectors.add(slide.selector);
  }
  return selectors;
}

export function withInspectionTargets(script: CaptureScript, sections: SectionInspection[] = []): CaptureScript {
  const existing = new Set((script.sectionTargets ?? []).map((target) => target.selector));
  const additions = [...scriptSelectors(script)]
    .filter((selector) => !existing.has(selector))
    .map((selector) => sections.find((section) => section.selector === selector && section.fingerprint))
    .filter((section): section is SectionInspection => Boolean(section))
    .map((section) => ({ selector: section.selector, fingerprint: section.fingerprint }));
  return additions.length > 0
    ? { ...script, sectionTargets: [...(script.sectionTargets ?? []), ...additions] }
    : script;
}

/** Rebase matching targets only after an explicit inspection refresh. */
export function rebaseInspectionTargets(script: CaptureScript, sections: SectionInspection[] = []): CaptureScript {
  const current = new Map(sections.filter((section) => section.fingerprint).map((section) => [section.selector, section.fingerprint]));
  const rebased: CaptureScript = script.sectionTargets
    ? {
        ...script,
        sectionTargets: script.sectionTargets.map((target) => ({
          ...target,
          fingerprint: current.get(target.selector) ?? target.fingerprint,
        })),
      }
    : script;
  return withInspectionTargets(rebased, sections);
}
