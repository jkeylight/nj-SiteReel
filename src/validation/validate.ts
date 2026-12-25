import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { probeImage, runProcess } from '../export/ffmpeg.js';
import { AppError } from '../shared/errors.js';
import type { OutputProfile, StillImageFormat, ValidationResult } from '../shared/types.js';

interface ProbeStream {
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  color_range?: string;
  color_space?: string;
  color_transfer?: string;
  color_primaries?: string;
}

interface ProbeResult {
  streams?: ProbeStream[];
  format?: { duration?: string; size?: string };
}

export interface ExpectedVideo {
  profile: OutputProfile;
  durationSeconds?: number;
}

function frameRateValue(value: string | undefined): number {
  if (!value) return 0;
  const [numerator, denominator] = value.split('/').map(Number);
  return denominator ? numerator / denominator : numerator;
}

function check(name: string, passed: boolean, expected: string, actual: string) {
  return { name, passed, expected, actual };
}

export async function validateVideo(inputPath: string, expected: ExpectedVideo): Promise<ValidationResult> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const checks: ValidationResult['checks'] = [];
  let probe: ProbeResult;
  try {
    const result = await runProcess('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,color_range,color_space,color_transfer,color_primaries',
      '-show_entries', 'format=duration,size', '-of', 'json', inputPath,
    ], 'ffprobe_unavailable');
    probe = JSON.parse(result.stdout) as ProbeResult;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      input: inputPath,
      valid: false,
      status: 'failed',
      checks,
      warnings,
      errors: [message],
    };
  }

  const stream = probe.streams?.[0];
  if (!stream) {
    return { input: inputPath, valid: false, status: 'failed', checks, warnings, errors: ['No video stream found.'] };
  }
  const actualFps = frameRateValue(stream.avg_frame_rate || stream.r_frame_rate);
  const expectedFps = expected.profile.fps;
  const actualDuration = Number(probe.format?.duration ?? 0);
  const tolerance = 1 / expectedFps;

  checks.push(check('codec', stream.codec_name === 'h264', 'h264', stream.codec_name ?? 'missing'));
  checks.push(check('dimensions', stream.width === expected.profile.width && stream.height === expected.profile.height, `${expected.profile.width}×${expected.profile.height}`, `${stream.width ?? '?'}×${stream.height ?? '?'}`));
  checks.push(check('pixel format', stream.pix_fmt === 'yuv420p', 'yuv420p', stream.pix_fmt ?? 'missing'));
  checks.push(check('frame rate', Math.abs(actualFps - expectedFps) <= 0.01, String(expectedFps), String(actualFps)));
  if (expected.durationSeconds !== undefined) {
    checks.push(check('duration', Math.abs(actualDuration - expected.durationSeconds) <= tolerance, `${expected.durationSeconds.toFixed(3)}s ±${tolerance.toFixed(3)}s`, `${actualDuration.toFixed(3)}s`));
  }
  for (const [name, actual] of [
    ['color range', stream.color_range],
    ['color matrix', stream.color_space],
    ['color transfer', stream.color_transfer],
    ['color primaries', stream.color_primaries],
  ] as const) {
    const expectedValue = name === 'color range' ? 'tv or limited' : 'bt709';
    const passed = name === 'color range' ? actual === 'tv' || actual === 'limited' : actual === 'bt709';
    checks.push(check(name, passed, expectedValue, actual ?? 'unknown'));
  }

  try {
    await runProcess('ffmpeg', ['-v', 'error', '-i', inputPath, '-f', 'null', '-']);
    checks.push(check('decode', true, 'decodes without errors', 'passed'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    checks.push(check('decode', false, 'decodes without errors', message));
    errors.push(message);
  }

  const valid = checks.every((item) => item.passed);
  if (!valid) {
    errors.push(...checks.filter((item) => !item.passed).map((item) => `${item.name}: expected ${item.expected}, got ${item.actual}`));
  }
  return {
    input: inputPath,
    valid,
    status: valid ? 'passed' : 'failed',
    checks,
    warnings,
    errors,
  };
}

export interface ExpectedImage {
  profile: OutputProfile;
  dimensions?: { width: number; height: number };
  format?: StillImageFormat;
}

export async function validateImage(inputPath: string, expected: ExpectedImage): Promise<ValidationResult> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const checks: ValidationResult['checks'] = [];
  let probe: Awaited<ReturnType<typeof probeImage>>;
  try {
    probe = await probeImage(inputPath);
  } catch (error) {
    return {
      input: inputPath,
      valid: false,
      status: 'failed',
      checks,
      warnings,
      errors: [error instanceof Error ? error.message : String(error)],
    };
  }
  const expectedFormat = expected.format ?? (expected.profile.format === 'mp4' ? undefined : expected.profile.format);
  if (expectedFormat) {
    checks.push(check('format', probe.format === expectedFormat, expectedFormat, probe.format));
  }
  if (expected.dimensions) {
    const passed = probe.width === expected.dimensions.width && probe.height === expected.dimensions.height;
    checks.push(check('dimensions', passed, `${expected.dimensions.width}×${expected.dimensions.height}`, `${probe.width}×${probe.height}`));
  }
  try {
    await runProcess('ffmpeg', ['-v', 'error', '-i', inputPath, '-f', 'null', '-']);
    checks.push(check('decode', true, 'decodes without errors', 'passed'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    checks.push(check('decode', false, 'decodes without errors', message));
    errors.push(message);
  }
  const valid = checks.every((item) => item.passed);
  if (!valid) errors.push(...checks.filter((item) => !item.passed).map((item) => `${item.name}: expected ${item.expected}, got ${item.actual}`));
  return { input: inputPath, valid, status: valid ? 'passed' : 'failed', checks, warnings, errors };
}

async function collectImageFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === '.tmp') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectImageFiles(path));
    } else if (entry.isFile() && /\.(png|jpe?g)$/i.test(entry.name) && entry.name !== 'contact-sheet.jpg') {
      files.push(path);
    }
  }
  return files;
}

export async function validateDirectory(inputPath: string, expected: ExpectedVideo | ExpectedImage): Promise<ValidationResult[]> {
  if (expected.profile.format === 'mp4') {
    const entries = await readdir(inputPath, { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.mp4')).map((entry) => join(inputPath, entry.name));
    return Promise.all(files.map((file) => validateVideo(file, expected as ExpectedVideo)));
  }
  const files = await collectImageFiles(inputPath);
  const imageExpected = expected as ExpectedImage;
  return Promise.all(files.map((file) => validateImage(file, {
    ...imageExpected,
    format: imageExpected.format ?? (/\.jpe?g$/i.test(file) ? 'jpeg' : 'png'),
  })));
}

export function assertValidation(result: ValidationResult): void {
  if (!result.valid) {
    throw new AppError('validation_failed', `Validation failed for ${result.input}: ${result.errors.join('; ') || 'one or more checks failed'}`);
  }
}
