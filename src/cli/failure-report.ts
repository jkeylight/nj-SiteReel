import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toAppError } from '../shared/errors.js';
import type { CaptureScript, OutputProfile, ViewportConfig } from '../shared/types.js';

export interface FailureReport {
  runId: string;
  status: 'failed' | 'partial';
  sourceUrl: string;
  captureScript: string;
  captureMethod: 'VirtualClockSource';
  createdAt: string;
  viewport: ViewportConfig;
  profile: OutputProfile;
  error: {
    code: string;
    message: string;
    correctiveAction?: string;
    stepId?: string;
  };
  warnings: string[];
  preservedDirectory: string;
  preservedFiles: string[];
}

async function collectFiles(directory: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(path));
    else if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

export async function writeFailureReport(options: {
  outputDirectory: string;
  rawDirectory: string;
  runId: string;
  script: CaptureScript;
  scriptPath: string;
  profile: OutputProfile;
  error: unknown;
  warnings?: string[];
}): Promise<FailureReport> {
  const appError = toAppError(options.error, 'frame_capture_failed');
  const preservedFiles = await collectFiles(options.rawDirectory);
  const report: FailureReport = {
    runId: options.runId,
    status: preservedFiles.length > 0 ? 'partial' : 'failed',
    sourceUrl: options.script.url,
    captureScript: options.scriptPath,
    captureMethod: 'VirtualClockSource',
    createdAt: new Date().toISOString(),
    viewport: options.script.viewport,
    profile: options.profile,
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.correctiveAction ? { correctiveAction: appError.correctiveAction } : {}),
      ...(appError.stepId ? { stepId: appError.stepId } : {}),
    },
    warnings: options.warnings ?? [],
    preservedDirectory: options.rawDirectory,
    preservedFiles,
  };
  await mkdir(options.outputDirectory, { recursive: true });
  await writeFile(join(options.outputDirectory, 'capture-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}
