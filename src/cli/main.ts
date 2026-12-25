#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { access, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { CaptureController } from '../capture/controller.js';
import { createContactSheet, encodeReel } from '../export/ffmpeg.js';
import { inspectWebsite } from '../inspection/inspect.js';
import { loadCaptureScript, getOutputProfile } from '../shared/config.js';
import { AppError, toAppError } from '../shared/errors.js';
import type { ExportManifest, ProfileName, ValidationResult } from '../shared/types.js';
import { validateDirectory, validateImage, validateVideo } from '../validation/validate.js';
import { runStillCapture } from './stills.js';
import { writeFailureReport } from './failure-report.js';

type CliArgs = Record<string, string | boolean>;

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith('--')) continue;
    const key = argument.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      index += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function requiredArg(args: CliArgs, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new AppError('invalid_script', `Missing required --${key} argument.`, 'Run with --help to see the command syntax.');
  }
  return value;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function profileFromArgs(args: CliArgs): ProfileName {
  const value = typeof args.profile === 'string' ? args.profile : 'instagram-reel';
  if (!['instagram-reel', 'instagram-carousel', 'full-screen'].includes(value)) {
    throw new AppError('invalid_script', `Unknown output profile: ${value}`);
  }
  return value as ProfileName;
}

function actualCheck(validation: ValidationResult, name: string): string {
  return validation.checks.find((item) => item.name === name)?.actual ?? 'unknown';
}

async function runCapture(args: CliArgs): Promise<void> {
  const scriptPath = resolve(requiredArg(args, 'script'));
  const script = await loadCaptureScript(scriptPath);
  const profileName = profileFromArgs(args);
  const outArg = requiredArg(args, 'out');
  if (profileName !== 'instagram-reel') {
    await runStillCapture({ scriptPath, script, outPath: resolve(outArg), profileName, overwrite: args.overwrite === true });
    return;
  }
  const profile = { ...getOutputProfile(profileName), fps: script.fps };
  const outPath = resolve(outArg);
  const outIsFile = outArg.toLowerCase().endsWith('.mp4');
  const outputDirectory = outIsFile ? dirname(outPath) : outPath;
  const hostname = new URL(script.url).hostname.replace(/[^a-z0-9.-]/gi, '-');
  const outputFile = outIsFile ? outPath : join(outputDirectory, `${hostname}-reel.mp4`);
  if (await exists(outputFile) && !args.overwrite) {
    throw new AppError('invalid_script', `Output already exists: ${outputFile}`, 'Choose another output path or pass --overwrite explicitly.');
  }
  if (!args.overwrite && (await exists(join(outputDirectory, 'manifest.json')) || await exists(join(outputDirectory, 'capture-report.json')) || await exists(join(outputDirectory, 'contact-sheet.jpg')))) {
    throw new AppError('invalid_script', `Output already exists: ${outputDirectory}`, 'Choose another output directory or pass --overwrite explicitly.');
  }
  await mkdir(outputDirectory, { recursive: true });

  const runId = randomUUID();
  const framesDirectory = join(outputDirectory, '.tmp', runId, 'frames');
  const coverOutput = script.cover ? resolve(dirname(scriptPath), script.cover.output) : undefined;
  const abortController = new AbortController();
  const cancel = () => abortController.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  const capture = await new CaptureController(script, { framesDirectory, coverOutput })
    .run(abortController.signal)
    .catch(async (error) => {
      try {
        await writeFailureReport({ outputDirectory, rawDirectory: framesDirectory, runId, script, scriptPath, profile, error });
      } catch (reportError) {
        console.error(`Could not write failure report: ${reportError instanceof Error ? reportError.message : String(reportError)}`);
      }
      throw error;
    })
    .finally(() => {
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
    });
  await encodeReel(capture.framesDirectory, outputFile, capture.fps, profile);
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
  await writeFile(join(outputDirectory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(join(outputDirectory, 'capture-report.json'), `${JSON.stringify({ runId, status: runStatus, capture, validation, warnings: runWarnings }, null, 2)}\n`, 'utf8');
  if (validation.valid) {
    await rm(join(outputDirectory, '.tmp', runId), { recursive: true, force: true });
  }
  console.log(runStatus === 'failed' ? `Capture failed validation: ${outputFile}` : runStatus === 'completed_with_warnings' ? `Capture complete with warnings: ${outputFile}` : `Capture complete: ${outputFile}`);
  console.log(`Validation: ${validation.status}`);
  console.log(`Contact sheet: ${contactSheet}`);
  console.log(`Manifest: ${join(outputDirectory, 'manifest.json')}`);
  if (!validation.valid) process.exitCode = 1;
}

async function runInspect(args: CliArgs): Promise<void> {
  const url = requiredArg(args, 'url');
  const output = resolve(typeof args.out === 'string' ? args.out : 'inspection.json');
  const result = await inspectWebsite(url, output);
  console.log(`Inspection complete: ${result.title}`);
  console.log(`Final URL: ${result.finalUrl}`);
  console.log(`Sections: ${result.sections.length}`);
  console.log(`Warnings: ${result.warnings.length}`);
  console.log(`Report: ${output}`);
}

async function runValidate(args: CliArgs): Promise<void> {
  const input = resolve(requiredArg(args, 'input'));
  const profile = { ...getOutputProfile(profileFromArgs(args)) };
  if (typeof args.fps === 'string') {
    const fps = Number(args.fps);
    if (!Number.isFinite(fps) || fps <= 0) throw new AppError('invalid_script', '--fps must be a positive number.');
    profile.fps = fps;
  }
  const durationSeconds = typeof args.duration === 'string' ? Number(args.duration) : undefined;
  const imageExpectation = profile.name === 'instagram-carousel'
    ? { profile, dimensions: { width: profile.width, height: profile.height } }
    : { profile };
  const isDirectory = await exists(input) && (await stat(input)).isDirectory();
  const results = isDirectory
    ? await validateDirectory(input, profile.format === 'mp4' ? { profile, durationSeconds } : imageExpectation)
    : profile.format === 'mp4'
      ? [await validateVideo(input, { profile, durationSeconds })]
      : [await validateImage(input, imageExpectation)];
  console.log(JSON.stringify(results, null, 2));
  if (results.some((result) => !result.valid)) process.exitCode = 1;
}

function printHelp(): void {
  console.log(`nj-reels CLI

Usage:
  sitereel inspect --url <url> [--out <inspection.json>]
  sitereel capture --script <capture.json> --profile instagram-reel --out <directory-or.mp4> [--overwrite]
  sitereel capture --script <capture.json> --profile instagram-carousel --out <directory> [--overwrite]
  sitereel capture --script <capture.json> --profile full-screen --out <directory> [--overwrite]
  sitereel validate --input <file-or-directory> [--profile instagram-reel|instagram-carousel|full-screen] [--duration <seconds>]

Examples:
  sitereel inspect --url https://empathy-studio.vercel.app/ --out ./projects/empathy-studio/inspection.json
  sitereel capture --script ./projects/empathy-studio/capture.json --profile instagram-reel --out ./projects/empathy-studio/exports/final/`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  if (!command || command === 'help' || command === '--help') {
    printHelp();
    return;
  }
  switch (command) {
    case 'inspect': await runInspect(args); break;
    case 'capture': await runCapture(args); break;
    case 'validate': await runValidate(args); break;
    default: throw new AppError('invalid_script', `Unknown command: ${command}`, 'Run with --help to see available commands.');
  }
}

main().catch((error) => {
  const appError = toAppError(error);
  if (appError.code === 'cancelled') {
    console.error('Capture cancelled. Partial frames were preserved; no final export was validated.');
    process.exitCode = 130;
    return;
  }
  console.error(`Error [${appError.code}]: ${appError.message}`);
  if (appError.stepId) console.error(`Step: ${appError.stepId}`);
  if (appError.correctiveAction) console.error(`Action: ${appError.correctiveAction}`);
  process.exitCode = 1;
});
