import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { runReelCapture } from '../cli/reel.js';
import { runStillCapture } from '../cli/stills.js';
import { exportCarouselSlide } from '../export/stills.js';
import { inspectWebsite } from '../inspection/inspect.js';
import { getOutputProfile, validateCaptureScript, validateFocal, validateViewport } from '../shared/config.js';
import { AppError, toAppError } from '../shared/errors.js';
import type { ProgressCallback } from '../shared/progress.js';
import type { CaptureScript, ProfileName, StillFocalPosition, ViewportConfig } from '../shared/types.js';
import { rebaseInspectionTargets, withInspectionTargets } from '../shared/section-targets.js';
import { listExports } from './exports.js';
import { ProjectStore, isPathInside } from './projects.js';
import { DEFAULT_SETTINGS, detectTools, loadSettings, saveSettings, validateSettings } from './settings.js';
import type { GuiCaptureResult, GuiError, GuiProject, GuiProjectDetails, GuiRun, GuiSettings } from './types.js';

export type ViewportSelection = 'mobile' | 'desktop' | ViewportConfig;

export interface GuiServiceOptions {
  rootDir: string;
  settingsPath?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function profileValue(value: unknown, fallback: ProfileName = 'instagram-reel'): ProfileName {
  const selected = value ?? fallback;
  if (selected !== 'instagram-reel' && selected !== 'instagram-carousel' && selected !== 'full-screen') {
    throw new AppError('invalid_script', `Unknown output profile: ${String(selected)}`);
  }
  return selected;
}

function viewportValue(selection: ViewportSelection | undefined, fallback: ViewportConfig): ViewportConfig {
  if (!selection) return fallback;
  if (selection === 'mobile') return { width: 360, height: 640, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
  if (selection === 'desktop') return { width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
  return validateViewport(selection);
}

function errorValue(error: unknown): GuiError {
  const appError = toAppError(error, 'frame_capture_failed');
  return {
    code: appError.code,
    message: appError.message,
    ...(appError.correctiveAction ? { correctiveAction: appError.correctiveAction } : {}),
    ...(appError.stepId ? { stepId: appError.stepId } : {}),
  };
}

export class GuiService {
  private readonly runs = new Map<string, GuiRun>();
  private readonly abortControllers = new Map<string, AbortController>();
  private logEntries: string[] = [];

  private constructor(
    private readonly rootDir: string,
    private readonly settingsPath: string,
    private settings: GuiSettings,
  ) {}

  static async create(options: GuiServiceOptions): Promise<GuiService> {
    const rootDir = resolve(options.rootDir);
    const settingsPath = resolve(options.settingsPath ?? join(rootDir, 'out', 'gui', 'settings.json'));
    const service = new GuiService(rootDir, settingsPath, await loadSettings(settingsPath));
    await service.readLogs();
    return service;
  }

  private get projectRoot(): string {
    return resolve(this.rootDir, this.settings.projectDirectory);
  }

  private get outputRoot(): string {
    return resolve(this.rootDir, this.settings.outputRoot);
  }

  private store(): ProjectStore {
    return new ProjectStore(this.projectRoot);
  }

  private async readLogs(): Promise<void> {
    try {
      const text = await readFile(this.logPath, 'utf8');
      this.logEntries = text.split('\n').filter(Boolean).slice(-100);
    } catch {
      this.logEntries = [];
    }
  }

  private get logPath(): string {
    return join(this.rootDir, 'out', 'gui', 'gui.log');
  }

  private log(message: string): void {
    const entry = `${new Date().toISOString()} ${message}`;
    this.logEntries.push(entry);
    this.logEntries = this.logEntries.slice(-100);
    void mkdir(dirname(this.logPath), { recursive: true })
      .then(() => appendFile(this.logPath, `${entry}\n`, 'utf8'))
      .catch(() => undefined);
  }

  async settingsPayload(): Promise<Record<string, unknown>> {
    return {
      settings: this.settings,
      projectDirectory: this.projectRoot,
      outputRoot: this.outputRoot,
      detection: detectTools(),
      logs: [...this.logEntries],
    };
  }

  async updateSettings(input: unknown): Promise<Record<string, unknown>> {
    if (!isRecord(input)) throw new AppError('invalid_script', 'Settings update must be an object.');
    const settings = validateSettings({ ...DEFAULT_SETTINGS, ...this.settings, ...input });
    this.settings = await saveSettings(this.settingsPath, settings);
    this.log('GUI settings saved.');
    return this.settingsPayload();
  }

  async setLastProject(id: string): Promise<void> {
    this.settings = await saveSettings(this.settingsPath, { ...this.settings, lastProjectId: id });
  }

  async listProjects(): Promise<GuiProject[]> {
    return this.store().list();
  }

  async getProject(id: string): Promise<GuiProjectDetails> {
    return this.store().get(id);
  }

  async ensureProject(input: unknown): Promise<GuiProjectDetails> {
    if (!isRecord(input)) throw new AppError('invalid_script', 'Project input must be an object.');
    const defaultViewport = viewportValue(this.settings.defaultViewport, { width: 360, height: 640, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const viewport = input.viewport === undefined
      ? defaultViewport
      : viewportValue(input.viewport as ViewportSelection, defaultViewport);
    const details = await this.store().ensure({
      name: typeof input.name === 'string' ? input.name : '',
      url: typeof input.url === 'string' ? input.url : '',
      viewport,
      fps: this.settings.defaultFps,
    });
    await this.setLastProject(details.project.id);
    this.log(`Project selected: ${details.project.id}.`);
    return details;
  }

  async inspectProject(id: string, input: unknown = {}): Promise<GuiProjectDetails> {
    const data = isRecord(input) ? input : {};
    let details = await this.store().get(id);
    const url = typeof data.url === 'string' ? data.url : details.script.url;
    if (url !== details.script.url) {
      details.script.url = url;
      details = await this.store().save(id, details.script, { url });
    }
    const viewport = viewportValue(data.viewport as ViewportSelection | undefined, details.script.viewport);
    details.inspection = await inspectWebsite(details.script.url, this.store().inspectionPath(id), { viewport });
    const rebased = rebaseInspectionTargets(details.script, details.inspection.sections);
    if (JSON.stringify(rebased) !== JSON.stringify(details.script)) {
      details.script = (await this.store().save(id, rebased, { url: details.script.url })).script;
    }
    await this.setLastProject(id);
    this.log(`Inspected ${details.script.url}.`);
    return details;
  }

  async saveConfiguration(id: string, input: unknown): Promise<GuiProjectDetails> {
    if (!isRecord(input)) throw new AppError('invalid_script', 'Configuration update must be an object.');
    const current = await this.store().get(id);
    const candidate: CaptureScript = isRecord(input.script) ? input.script as unknown as CaptureScript : current.script;
    if (input.viewport !== undefined) candidate.viewport = viewportValue(input.viewport as ViewportSelection, current.script.viewport);
    if (input.fps !== undefined) candidate.fps = Number(input.fps);
    const valid = withInspectionTargets(validateCaptureScript(candidate), current.inspection?.sections);
    const details = await this.store().save(id, valid, {
      ...(typeof input.name === 'string' && input.name.trim() ? { name: input.name.trim() } : {}),
      lastProfile: profileValue(input.profile, current.project.lastProfile ?? 'instagram-reel'),
      ...(typeof input.mode === 'string' ? { mode: input.mode } : {}),
    });
    await this.setLastProject(id);
    this.log(`Capture configuration saved for ${id}.`);
    return details;
  }

  async createPreview(id: string, input: unknown): Promise<Record<string, unknown>> {
    if (!isRecord(input)) throw new AppError('invalid_script', 'Preview input must be an object.');
    const details = await this.store().get(id);
    const profile = profileValue(input.profile, details.project.lastProfile ?? 'instagram-reel');
    const viewport = viewportValue(input.viewport as ViewportSelection | undefined, details.script.viewport);
    const focal = validateFocal(input.focal ?? details.script.stills?.slides?.[0]?.focal ?? 'center', 'focal') as StillFocalPosition;
    const selector = typeof input.selector === 'string' && input.selector.trim() ? input.selector : undefined;
    const savedTarget = selector ? details.script.sectionTargets?.find((target) => target.selector === selector) : undefined;
    const inspectedTarget = selector ? details.inspection?.sections.find((section) => section.selector === selector) : undefined;
    const expectedFingerprint = savedTarget?.fingerprint
      ?? (typeof input.expectedFingerprint === 'string' ? input.expectedFingerprint : undefined)
      ?? inspectedTarget?.fingerprint;
    const previewId = randomUUID();
    const directory = join(details.project.directory, 'captures', 'previews', previewId);
    const sourceFile = join(directory, 'source.png');
    const croppedFile = join(directory, 'preview.png');
    const inspection = await inspectWebsite(details.script.url, undefined, {
      viewport,
      screenshotPath: sourceFile,
      selector,
      ...(expectedFingerprint ? { expectedFingerprint } : {}),
      waitForLoader: true,
    });
    let previewFile = sourceFile;
    if (profile !== 'full-screen') {
      previewFile = croppedFile;
      await exportCarouselSlide(sourceFile, croppedFile, getOutputProfile(profile), focal, 'png');
    }
    this.log(`Created real framing preview for ${id}.`);
    return { id: previewId, inspection, sourceFile, previewFile, profile, focal, viewport };
  }

  async startCapture(id: string, input: unknown): Promise<GuiRun> {
    const data = isRecord(input) ? input : {};
    const details = await this.store().get(id);
    const profile = profileValue(data.profile, details.project.lastProfile ?? 'instagram-reel');
    const runId = randomUUID();
    const outputDirectory = join(this.outputRoot, id, 'exports', profile, runId);
    const abortController = new AbortController();
    const now = new Date().toISOString();
    const run: GuiRun = {
      runId,
      projectId: id,
      profile,
      status: 'running',
      stage: 'preparing',
      message: 'Preparing capture.',
      startedAt: now,
      updatedAt: now,
      outputDirectory,
    };
    this.runs.set(runId, run);
    this.abortControllers.set(runId, abortController);
    const onProgress: ProgressCallback = (progress) => {
      run.stage = progress.stage;
      run.message = progress.message;
      if (progress.currentStep) run.currentStep = progress.currentStep;
      if (progress.framesCaptured !== undefined) run.framesCaptured = progress.framesCaptured;
      if (progress.framesExpected !== undefined) run.framesExpected = progress.framesExpected;
      if (progress.outputsCaptured !== undefined) run.outputsCaptured = progress.outputsCaptured;
      if (progress.outputsExpected !== undefined) run.outputsExpected = progress.outputsExpected;
      run.updatedAt = new Date().toISOString();
      this.log(`[${runId}] ${progress.stage}: ${progress.message}`);
    };
    const common = {
      scriptPath: this.store().scriptPath(id),
      script: details.script,
      outPath: outputDirectory,
      runId,
      signal: abortController.signal,
      onProgress,
      log: () => undefined,
      setExitCode: false,
    };
    const operation = profile === 'instagram-reel'
      ? runReelCapture(common)
      : runStillCapture({ ...common, profileName: profile });
    void operation.then((result: GuiCaptureResult) => {
      run.result = result;
      run.status = result.status;
      run.stage = result.status === 'failed' ? 'failed' : 'completed';
      run.message = result.status === 'failed' ? 'Capture failed validation; review the report.' : `Capture ${result.status}.`;
      run.finishedAt = new Date().toISOString();
      run.updatedAt = run.finishedAt;
      this.abortControllers.delete(runId);
      this.log(`[${runId}] ${run.message}`);
    }).catch(async (error: unknown) => {
      await this.failRun(run, error);
    });
    this.log(`Started ${profile} capture ${runId} for ${id}.`);
    return run;
  }

  private async failRun(run: GuiRun, error: unknown): Promise<void> {
    const appError = toAppError(error, 'frame_capture_failed');
    run.error = errorValue(appError);
    run.status = appError.code === 'cancelled' ? 'cancelled' : 'failed';
    run.stage = run.status;
    run.message = appError.message;
    run.finishedAt = new Date().toISOString();
    run.updatedAt = run.finishedAt;
    this.abortControllers.delete(run.runId);
    try {
      const report = JSON.parse(await readFile(join(run.outputDirectory, 'capture-report.json'), 'utf8')) as {
        status?: string;
        error?: GuiError;
        preservedFiles?: string[];
      };
      if (report.error) run.error = report.error;
      if (Array.isArray(report.preservedFiles)) run.preservedFiles = report.preservedFiles;
      run.partial = report.status === 'partial' || (report.preservedFiles?.length ?? 0) > 0;
      if (run.status !== 'cancelled' && report.status === 'partial') run.status = 'partial';
      if (run.status === 'partial') run.stage = 'failed';
    } catch {
      // The original error remains useful even when no report was written.
    }
    this.log(`[${run.runId}] ${run.status}: ${run.message}`);
  }

  getRun(runId: string): GuiRun {
    const run = this.runs.get(runId);
    if (!run) throw new AppError('not_found', `Unknown capture run: ${runId}`);
    return run;
  }

  listRuns(): GuiRun[] {
    return [...this.runs.values()].sort((left, right) => right.startedAt.localeCompare(left.startedAt));
  }

  async cancelRun(runId: string): Promise<GuiRun> {
    const run = this.getRun(runId);
    const abort = this.abortControllers.get(runId);
    if (run.status === 'running' && abort) {
      abort.abort();
      run.message = 'Cancellation requested; partial output will be preserved.';
      run.updatedAt = new Date().toISOString();
      this.log(`[${runId}] cancellation requested.`);
    }
    return run;
  }

  async close(): Promise<void> {
    for (const abort of this.abortControllers.values()) abort.abort();
    this.abortControllers.clear();
  }

  async listExportEntries() {
    const projects = await this.listProjects();
    return listExports(projects, this.outputRoot);
  }

  projectFile(id: string, inputPath: string): string {
    const directory = this.store().directory(id);
    const file = resolve(directory, inputPath);
    if (!isPathInside(directory, file)) throw new AppError('invalid_script', 'Requested file escapes the project directory.');
    return file;
  }

  runFile(runId: string, inputPath: string): string {
    const run = this.getRun(runId);
    const file = resolve(run.outputDirectory, inputPath);
    if (!isPathInside(run.outputDirectory, file)) throw new AppError('invalid_script', 'Requested file escapes the run directory.');
    return file;
  }

  async assertOpenPath(inputPath: string): Promise<string> {
    const file = resolve(inputPath);
    const projects = await this.listProjects();
    const allowed = projects.some((project) => isPathInside(project.directory, file));
    const runsAllowed = this.listRuns().some((run) => isPathInside(run.outputDirectory, file));
    const exportsAllowed = (await this.listExportEntries()).some((entry) => isPathInside(entry.directory, file));
    if (!allowed && !runsAllowed && !exportsAllowed) throw new AppError('invalid_script', 'Requested path is not a local project, run, or export.');
    return file;
  }

  async openPath(inputPath: string, revealFile = false): Promise<void> {
    const file = await this.assertOpenPath(inputPath);
    const command = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32'
      ? revealFile ? [`/select,${file}`] : [file]
      : [file];
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', (error) => this.log(`Could not open path: ${error.message}`));
    child.unref();
  }
}
