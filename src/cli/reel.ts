import { randomUUID } from 'node:crypto';
import { access, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { CaptureController } from '../capture/controller.js';
import { appendStudioEndCard, createContactSheet, encodeReel } from '../export/ffmpeg.js';
import { loadStudioEnding, renderStudioEnding } from '../export/studio-ending.js';
import { getOutputProfile } from '../shared/config.js';
import { AppError } from '../shared/errors.js';
import { emitProgress, type ProgressCallback } from '../shared/progress.js';
import type { CaptureResult, CaptureScript, ExportManifest, StudioEndingManifest, ValidationResult } from '../shared/types.js';
import { validateImage, validateVideo } from '../validation/validate.js';
import { writeFailureReport } from './failure-report.js';

export interface ReelCaptureOptions {
  scriptPath: string;
  script: CaptureScript;
  outPath: string;
  overwrite?: boolean;
  runId?: string;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
  log?: (message: string) => void;
  setExitCode?: boolean;
}

export interface ReelCaptureRunResult {
  runId: string;
  status: ExportManifest['status'];
  outputDirectory: string;
  outputFile: string;
  manifestPath: string;
  captureReportPath: string;
  contactSheetPath: string;
  manifest: ExportManifest;
  capture: CaptureResult;
  validation: ValidationResult;
  studioEnding?: StudioEndingManifest;
  endingValidation?: ValidationResult;
  warnings: string[];
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function actualCheck(validation: ValidationResult, name: string): string {
  return validation.checks.find((item) => item.name === name)?.actual ?? 'unknown';
}

export async function runReelCapture(options: ReelCaptureOptions): Promise<ReelCaptureRunResult> {
  const {
    script,
    scriptPath,
    overwrite = false,
    runId: providedRunId,
    signal: externalSignal,
    onProgress,
    log = (message) => console.log(message),
    setExitCode = true,
  } = options;
  const profile = { ...getOutputProfile('instagram-reel'), fps: script.fps };
  const outPath = resolve(options.outPath);
  const outIsFile = options.outPath.toLowerCase().endsWith('.mp4');
  const outputDirectory = outIsFile ? dirname(outPath) : outPath;
  const hostname = new URL(script.url).hostname.replace(/[^a-z0-9.-]/gi, '-');
  const outputFile = outIsFile ? outPath : join(outputDirectory, `${hostname}-reel.mp4`);
  const studioEnding = await loadStudioEnding(script, scriptPath);
  const endCardFile = join(outputDirectory, 'ending', 'studio-end-card.png');
  if (await exists(outputFile) && !overwrite) {
    throw new AppError('invalid_script', `Output already exists: ${outputFile}`, 'Choose another output path or pass --overwrite explicitly.');
  }
  if (!overwrite && (await exists(join(outputDirectory, 'manifest.json')) || await exists(join(outputDirectory, 'capture-report.json')) || await exists(join(outputDirectory, 'contact-sheet.jpg')) || (studioEnding?.reel && await exists(endCardFile)))) {
    throw new AppError('invalid_script', `Output already exists: ${outputDirectory}`, 'Choose another output directory or pass --overwrite explicitly.');
  }
  await mkdir(outputDirectory, { recursive: true });

  const runId = providedRunId ?? randomUUID();
  const framesDirectory = join(outputDirectory, '.tmp', runId, 'frames');
  const coverOutput = script.cover ? resolve(dirname(scriptPath), script.cover.output) : undefined;
  const abortController = new AbortController();
  const cancel = () => abortController.abort();
  const externalCancel = () => cancel();
  if (externalSignal?.aborted) cancel();
  else externalSignal?.addEventListener('abort', externalCancel, { once: true });
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  const capture = await new CaptureController(script, { framesDirectory, coverOutput, onProgress })
    .run(abortController.signal)
    .catch(async (error) => {
      try {
        await writeFailureReport({ outputDirectory, rawDirectory: framesDirectory, runId, script, scriptPath, profile, error });
      } catch (reportError) {
        log(`Could not write failure report: ${reportError instanceof Error ? reportError.message : String(reportError)}`);
      }
      throw error;
    })
    .finally(() => {
      externalSignal?.removeEventListener('abort', externalCancel);
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
    });

  const baseOutputFile = studioEnding?.reel ? join(outputDirectory, '.tmp', runId, 'capture-without-ending.mp4') : outputFile;
  const expectedDurationSeconds = capture.durationMs / 1000 + (studioEnding?.reel ? studioEnding.durationSeconds : 0);
  let endingValidation: ValidationResult | undefined;
  let studioEndingManifest: StudioEndingManifest | undefined;
  await emitProgress(onProgress, { stage: 'encoding', message: 'Encoding Reel with FFmpeg.' });
  await encodeReel(capture.framesDirectory, baseOutputFile, capture.fps, profile);
  if (studioEnding?.reel) {
    const source = await renderStudioEnding(studioEnding.identity, endCardFile, { width: profile.width, height: profile.height });
    await appendStudioEndCard(baseOutputFile, source.file, outputFile, profile, capture.fps, studioEnding.durationSeconds);
    endingValidation = await validateImage(source.file, {
      profile,
      dimensions: { width: profile.width, height: profile.height },
      format: 'png',
    });
    studioEndingManifest = {
      type: 'reel-end-card',
      file: source.file,
      width: profile.width,
      height: profile.height,
      durationSeconds: studioEnding.durationSeconds,
    };
  }
  await emitProgress(onProgress, { stage: 'validating', message: 'Validating Reel metadata and decode.' });
  const validation = await validateVideo(outputFile, { profile, durationSeconds: expectedDurationSeconds });
  const contactSheet = join(outputDirectory, 'contact-sheet.jpg');
  await createContactSheet(outputFile, contactSheet, expectedDurationSeconds, capture.fps);
  const outputStat = await stat(outputFile);
  const runWarnings = [...capture.warnings, ...validation.warnings, ...(endingValidation?.warnings ?? [])];
  const valid = validation.valid && (!endingValidation || endingValidation.valid);
  const runStatus = !valid ? 'failed' : runWarnings.length > 0 ? 'completed_with_warnings' : 'completed';
  const manifest: ExportManifest = {
    project: hostname,
    runId,
    status: runStatus,
    sourceUrl: script.url,
    finalUrl: capture.finalUrl,
    captureScript: scriptPath,
    captureMethod: 'VirtualClockSource',
    createdAt: new Date().toISOString(),
    browser: capture.browser,
    viewport: script.viewport,
    profile,
    output: {
      file: outputFile,
      width: Number.parseInt(actualCheck(validation, 'dimensions').split('×')[0], 10) || profile.width,
      height: Number.parseInt(actualCheck(validation, 'dimensions').split('×')[1], 10) || profile.height,
      durationSeconds: Number.parseFloat(actualCheck(validation, 'duration')) || expectedDurationSeconds,
      frameRate: actualCheck(validation, 'frame rate'),
      codec: actualCheck(validation, 'codec'),
      pixelFormat: actualCheck(validation, 'pixel format'),
      color: {
        range: actualCheck(validation, 'color range'),
        matrix: actualCheck(validation, 'color matrix'),
        transfer: actualCheck(validation, 'color transfer'),
        primaries: actualCheck(validation, 'color primaries'),
      },
      bytes: outputStat.size,
    },
    validation,
    ...(studioEndingManifest ? { studioEnding: studioEndingManifest } : {}),
    ...(endingValidation ? { endingValidation } : {}),
    warnings: runWarnings,
  };
  const manifestPath = join(outputDirectory, 'manifest.json');
  const captureReportPath = join(outputDirectory, 'capture-report.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(captureReportPath, `${JSON.stringify({ runId, status: runStatus, capture, validation, ...(studioEndingManifest ? { studioEnding: studioEndingManifest } : {}), ...(endingValidation ? { endingValidation } : {}), warnings: runWarnings }, null, 2)}\n`, 'utf8');
  if (valid) await rm(join(outputDirectory, '.tmp', runId), { recursive: true, force: true });
  log(runStatus === 'failed' ? `Capture failed validation: ${outputFile}` : runStatus === 'completed_with_warnings' ? `Capture complete with warnings: ${outputFile}` : `Capture complete: ${outputFile}`);
  log(`Validation: ${validation.status}`);
  log(`Contact sheet: ${contactSheet}`);
  log(`Manifest: ${manifestPath}`);
  if (!valid && setExitCode) process.exitCode = 1;
  await emitProgress(onProgress, {
    stage: valid ? 'completed' : 'failed',
    message: valid ? `Reel export ${runStatus}.` : 'Reel export failed validation.',
  });
  return {
    runId,
    status: runStatus,
    outputDirectory,
    outputFile,
    manifestPath,
    captureReportPath,
    contactSheetPath: contactSheet,
    manifest,
    capture,
    validation,
    ...(studioEndingManifest ? { studioEnding: studioEndingManifest } : {}),
    ...(endingValidation ? { endingValidation } : {}),
    warnings: runWarnings,
  };
}
