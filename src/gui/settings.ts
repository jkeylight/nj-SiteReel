import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { chromium } from 'playwright';
import { AppError } from '../shared/errors.js';
import type { GuiDetection, GuiSettings, GuiToolStatus } from './types.js';

export const DEFAULT_SETTINGS: GuiSettings = {
  projectDirectory: 'projects',
  outputRoot: 'projects',
  defaultFps: 30,
  defaultViewport: 'mobile',
  logLevel: 'info',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateSettings(value: unknown): GuiSettings {
  if (!isRecord(value)) throw new AppError('invalid_script', 'Settings must be a JSON object.');
  const projectDirectory = value.projectDirectory;
  const outputRoot = value.outputRoot;
  const defaultFps = value.defaultFps;
  const defaultViewport = value.defaultViewport;
  const logLevel = value.logLevel;
  if (typeof projectDirectory !== 'string' || !projectDirectory.trim()) throw new AppError('invalid_script', 'projectDirectory must be a non-empty path.');
  if (typeof outputRoot !== 'string' || !outputRoot.trim()) throw new AppError('invalid_script', 'outputRoot must be a non-empty path.');
  if (typeof defaultFps !== 'number' || !Number.isFinite(defaultFps) || defaultFps <= 0) throw new AppError('invalid_script', 'defaultFps must be a positive number.');
  if (defaultViewport !== 'mobile' && defaultViewport !== 'desktop') throw new AppError('invalid_script', 'defaultViewport must be mobile or desktop.');
  if (logLevel !== 'info' && logLevel !== 'debug') throw new AppError('invalid_script', 'logLevel must be info or debug.');
  return {
    projectDirectory,
    outputRoot,
    defaultFps,
    defaultViewport,
    logLevel,
    ...(typeof value.lastProjectId === 'string' && value.lastProjectId ? { lastProjectId: value.lastProjectId } : {}),
  };
}

export async function loadSettings(path: string): Promise<GuiSettings> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULT_SETTINGS };
    throw new AppError('invalid_script', `Could not read GUI settings: ${path}`);
  }
  try {
    return validateSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(text) });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('invalid_script', `GUI settings are not valid JSON: ${path}`);
  }
}

export async function saveSettings(path: string, value: unknown): Promise<GuiSettings> {
  const settings = validateSettings(value);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  await rename(temporary, path);
  return settings;
}

function commandStatus(command: 'ffmpeg' | 'ffprobe'): GuiToolStatus {
  const result = spawnSync(command, ['-version'], { encoding: 'utf8', timeout: 5000 });
  if (result.error || result.status !== 0) {
    return { available: false, path: command, error: result.error?.message ?? `Could not run ${command}.` };
  }
  const version = result.stdout.split('\n')[0] || `${command} detected`;
  return { available: true, version, path: command };
}

function browserStatus(): GuiToolStatus {
  const path = chromium.executablePath();
  const available = existsSync(path);
  return available
    ? { available: true, path, version: 'Playwright Chromium executable found' }
    : { available: false, path, error: 'Run npx playwright install chromium.' };
}

export function detectTools(): GuiDetection {
  return {
    ffmpeg: commandStatus('ffmpeg'),
    ffprobe: commandStatus('ffprobe'),
    browser: browserStatus(),
  };
}
