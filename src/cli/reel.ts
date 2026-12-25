import { randomUUID } from 'node:crypto';
import { access, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { CaptureController } from '../capture/controller.js';
import { createContactSheet, encodeReel } from '../export/ffmpeg.js';
import { getOutputProfile } from '../shared/config.js';
import { AppError } from '../shared/errors.js';
import { emitProgress, type ProgressCallback } from '../shared/progress.js';
import type { CaptureResult, CaptureScript, ExportManifest, ValidationResult } from '../shared/types.js';
import { validateVideo } from '../validation/validate.js';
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
  if (await exists(outputFile) && !overwrite) {
    throw new AppError('invalid_script', `Output already exists: ${outputFile}`, 'Choose another output path or pass --overwrite explicitly.');
  }
  if (!overwrite && (await exists(join(outputDirectory, 'manifest.json')) || await exists(join(outputDirectory, 'capture-report.json')) || await exists(join(outputDirectory, 'contact-sheet.jpg')))) {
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

  await emitProgress(onProgress, { stage: 'encoding', message: 'Encoding Reel with FFmpeg.' });
  await encodeReel(capture.framesDirectory, outputFile, capture.fps, profile);
  await emitProgress(onProgress, { stage: 'validating', message: 'Validating Reel metadata and decode.' });
  const validation = await validateVideo(outputFile, { profile, durationSeconds: capture.durationMs / 1000 });
  const contactSheet = join(outputDirectory, 'contact-sheet.jpg');
  await createContactSheet(outputFile, contactSheet, capture.durationMs / 1000, capture.fps);
  const outputStat = await stat(outputFile);
  const runWarnings = [...capture.warnings, ...validation.warnings];
  const runStatus = !validation.valid ? 'failed' : runWarnings.length > 0 ? 'completed_with_warnings' : 'completed';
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
      durationSeconds: Number.parseFloat(actualCheck(validation, 'duration')) || capture.durationMs / 1000,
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
    warnings: runWarnings,
  };
  const manifestPath = join(outputDirectory, 'manifest.json');
  const captureReportPath = join(outputDirectory, 'capture-report.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(captureReportPath, `${JSON.stringify({ runId, status: runStatus, capture, validation, warnings: runWarnings }, null, 2)}\n`, 'utf8');
  if (validation.valid) await rm(join(outputDirectory, '.tmp', runId), { recursive: true, force: true });
  log(runStatus === 'failed' ? `Capture failed validation: ${outputFile}` : runStatus === 'completed_with_warnings' ? `Capture complete with warnings: ${outputFile}` : `Capture complete: ${outputFile}`);
  log(`Validation: ${validation.status}`);
  log(`Contact sheet: ${contactSheet}`);
  log(`Manifest: ${manifestPath}`);
  if (!validation.valid && setExitCode) process.exitCode = 1;
  await emitProgress(onProgress, {
    stage: validation.valid ? 'completed' : 'failed',
    message: validation.valid ? `Reel export ${runStatus}.` : 'Reel export failed validation.',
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
    warnings: runWarnings,
  };
}
