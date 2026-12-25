import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { closePage, launchChromium, openPage } from '../shared/browser.js';
import { AppError } from '../shared/errors.js';
import type { CaptureScript, StudioEndingConfig, StudioIdentity } from '../shared/types.js';

export interface ResolvedStudioEnding extends StudioEndingConfig {
  identity: StudioIdentity;
  carousel: boolean;
  reel: boolean;
  durationSeconds: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function identityFrom(value: unknown, path: string): StudioIdentity {
  if (!isRecord(value)) throw new AppError('invalid_script', `Studio identity profile must be a JSON object: ${path}`);
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  const website = typeof value.website === 'string' ? value.website.trim() : '';
  const email = typeof value.email === 'string' ? value.email.trim() : '';
  const phones = Array.isArray(value.phones) ? value.phones.filter((phone): phone is string => typeof phone === 'string' && phone.trim().length > 0).map((phone) => phone.trim()) : [];
  if (!name || !website || !email || phones.length === 0) {
    throw new AppError('invalid_script', `Studio identity profile requires name, website, email, and phones: ${path}`, 'Copy the approved identity fields from the project ending profile.');
  }
  return { name, website, email, phones };
}

export async function loadStudioEnding(script: CaptureScript, scriptPath: string): Promise<ResolvedStudioEnding | undefined> {
  const config = script.studioEnding;
  if (!config?.enabled) return undefined;
  if (!config.profile) throw new AppError('invalid_script', 'studioEnding.profile is required when studioEnding is enabled.');
  const profilePath = resolve(dirname(scriptPath), config.profile);
  let value: unknown;
  try {
    value = JSON.parse(await readFile(profilePath, 'utf8'));
  } catch {
    throw new AppError('invalid_script', `Could not read studio identity profile: ${profilePath}`, 'Check the profile path relative to the capture script.');
  }
  return {
    ...config,
    identity: identityFrom(value, profilePath),
    carousel: config.carousel ?? true,
    reel: config.reel ?? true,
    durationSeconds: config.durationSeconds ?? 1.5,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

export function studioEndingHtml(identity: StudioIdentity, dimensions: { width: number; height: number } = { width: 1080, height: 1920 }): string {
  const titleSize = Math.round(dimensions.height * 0.075);
  const contactSize = Math.max(24, Math.round(dimensions.height * 0.025));
  const smallSize = Math.max(18, Math.round(dimensions.height * 0.018));
  const phones = identity.phones.map((phone) => `<p>${escapeHtml(phone)}</p>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}
    body{background:#f3efe7;color:#20211f;font-family:Arial,Helvetica,sans-serif}
    main{height:100%;padding:9% 10%;display:flex;flex-direction:column;justify-content:space-between}
    .eyebrow{margin:0 0 ${smallSize}px;font-size:${smallSize}px;letter-spacing:.22em;text-transform:uppercase;color:#6d6a61}
    h1{margin:0;font-family:Georgia,'Times New Roman',serif;font-size:${titleSize}px;font-weight:400;line-height:1.05;letter-spacing:-.03em}
    .rule{width:18%;height:2px;margin:${smallSize * 1.5}px 0;background:#8b7d68}
    .contact{font-size:${contactSize}px;line-height:1.45;letter-spacing:.01em}
    .contact p{margin:0 0 ${smallSize * .45}px}.phones{display:flex;flex-wrap:wrap;gap:0 ${contactSize}px;margin-top:${smallSize}px}
    .footer{margin:0;font-size:${smallSize}px;letter-spacing:.12em;text-transform:uppercase;color:#6d6a61}
  </style></head><body><main><div><p class="eyebrow">Studio contact</p><h1>${escapeHtml(identity.name)}</h1><div class="rule"></div></div><div class="contact"><p>${escapeHtml(identity.website)}</p><p>${escapeHtml(identity.email)}</p><div class="phones">${phones}</div></div><p class="footer">${escapeHtml(identity.name)} · Contact</p></main></body></html>`;
}

export async function renderStudioEnding(
  identity: StudioIdentity,
  outputPath: string,
  dimensions: { width: number; height: number },
): Promise<{ file: string; width: number; height: number; format: 'png' }> {
  const browser = await launchChromium();
  let session: Awaited<ReturnType<typeof openPage>> | undefined;
  try {
    session = await openPage(browser, { ...dimensions, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
    const { page } = session;
    await page.setContent(studioEndingHtml(identity, dimensions), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await mkdir(dirname(outputPath), { recursive: true });
    await page.screenshot({ path: outputPath, type: 'png', fullPage: false });
    return { file: outputPath, ...dimensions, format: 'png' };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('frame_capture_failed', `Could not render studio ending: ${error instanceof Error ? error.message : String(error)}`, 'Check the local identity profile and browser availability.');
  } finally {
    if (session) await closePage(session).catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}
