#!/usr/bin/env node
import { access, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { inspectWebsite } from '../inspection/inspect.js';
import { loadCaptureScript, getOutputProfile } from '../shared/config.js';
import { AppError, toAppError } from '../shared/errors.js';
import type { ProfileName, ValidationResult } from '../shared/types.js';
import { validateDirectory, validateImage, validateVideo } from '../validation/validate.js';
import { runGui } from './gui.js';
import { runReelCapture } from './reel.js';
import { runStillCapture } from './stills.js';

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

async function runCapture(args: CliArgs): Promise<void> {
  const scriptPath = resolve(requiredArg(args, 'script'));
  const script = await loadCaptureScript(scriptPath);
  const profileName = profileFromArgs(args);
  const outArg = requiredArg(args, 'out');
  if (profileName !== 'instagram-reel') {
    await runStillCapture({ scriptPath, script, outPath: resolve(outArg), profileName, overwrite: args.overwrite === true });
    return;
  }
  await runReelCapture({ scriptPath, script, outPath: resolve(outArg), overwrite: args.overwrite === true });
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
  sitereel gui [--port <port>]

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
    case 'gui': await runGui({ port: typeof args.port === 'string' ? Number(args.port) : undefined, open: args.open === true }); break;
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
