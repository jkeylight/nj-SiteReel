import { randomUUID } from 'node:crypto';
import { access, copyFile, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { CaptureController } from '../capture/controller.js';
import { writeFailureReport } from './failure-report.js';
import { createImageContactSheet, convertStill, exportCarouselSlide, sliceFullPage, stitchFullPageTiles, stillExtension } from '../export/stills.js';
import { probeImage } from '../export/ffmpeg.js';
import { loadStudioEnding, renderStudioEnding } from '../export/studio-ending.js';
import { getOutputProfile } from '../shared/config.js';
import { AppError } from '../shared/errors.js';
import { emitProgress, type ProgressCallback } from '../shared/progress.js';
import type {
  CaptureScript,
  OutputProfile,
  ProfileName,
  StillCaptureResult,
  StillExportManifest,
  StillImageFormat,
  StillManifestOutput,
  StillTile,
  StudioEndingManifest,
  ValidationResult,
} from '../shared/types.js';
import { validateImage } from '../validation/validate.js';

export interface StillCaptureCliOptions {
  scriptPath: string;
  script: CaptureScript;
  outPath: string;
  profileName: Exclude<ProfileName, 'instagram-reel'>;
  overwrite?: boolean;
  runId?: string;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
  log?: (message: string) => void;
  setExitCode?: boolean;
}

export interface StillExportRunResult {
  runId: string;
  status: StillExportManifest['status'];
  outputDirectory: string;
  manifestPath: string;
  captureReportPath: string;
  contactSheetPath: string;
  manifest: StillExportManifest;
  capture: StillCaptureResult;
  validation: ValidationResult[];
  warnings: string[];
}

interface ValidationInput {
  file: string;
  profile: OutputProfile;
  dimensions?: { width: number; height: number };
  format: StillImageFormat;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function hostname(url: string): string {
  return new URL(url).hostname.replace(/[^a-z0-9.-]/gi, '-');
}

function outputFormat(profile: OutputProfile, configured?: StillImageFormat): StillImageFormat {
  return configured ?? (profile.format === 'mp4' ? 'png' : profile.format);
}

async function manifestOutput(file: string, id: string, kind: StillManifestOutput['kind'], extra: Partial<StillManifestOutput> = {}): Promise<StillManifestOutput> {
  const [probe, fileStat] = await Promise.all([probeImage(file), stat(file)]);
  return { id, kind, file, width: probe.width, height: probe.height, format: probe.format, bytes: fileStat.size, ...extra };
}

export async function runStillCapture(options: StillCaptureCliOptions): Promise<StillExportRunResult> {
  const {
    script,
    scriptPath,
    profileName,
    overwrite = false,
    runId: providedRunId,
    signal: externalSignal,
    onProgress,
    log = (message) => console.log(message),
    setExitCode = true,
  } = options;
  const profile = getOutputProfile(profileName);
  const stills = script.stills;
  if (!stills) throw new AppError('invalid_script', 'The selected still profile requires a stills configuration in the capture script.');
  const slides = stills.slides ?? [];
  if (profileName === 'instagram-carousel' && slides.length === 0) {
    throw new AppError('invalid_script', 'Instagram Carousel requires at least one stills.slides entry.');
  }
  if (profileName === 'full-screen' && slides.length === 0 && !stills.fullPage) {
    throw new AppError('invalid_script', 'Full-screen capture requires stills.slides or stills.fullPage.');
  }
  const studioEnding = profileName === 'instagram-carousel' ? await loadStudioEnding(script, scriptPath) : undefined;

  const outputDirectory = resolve(options.outPath);
  const manifestPath = join(outputDirectory, 'manifest.json');
  const contactSheetPath = join(outputDirectory, 'contact-sheet.jpg');
  if (!overwrite && (await exists(manifestPath) || await exists(contactSheetPath) || await exists(join(outputDirectory, 'capture-report.json')))) {
    throw new AppError('invalid_script', `Output already exists: ${outputDirectory}`, 'Choose another output directory or pass --overwrite explicitly.');
  }
  const slideDirectory = join(outputDirectory, profileName === 'instagram-carousel' ? 'carousel' : 'full-screen');
  const fullPageTileDirectory = join(outputDirectory, 'full-page', 'tiles');
  const plannedFiles = slides.map((slide, index) => join(
    slideDirectory,
    `slide-${String(index + 1).padStart(3, '0')}.${stillExtension(outputFormat(profile, slide.format))}`,
  ));
  if (profileName === 'full-screen' && stills.fullPage) {
    plannedFiles.push(join(outputDirectory, 'full-page', `full-page.${stillExtension(outputFormat(profile, stills.fullPage.format))}`));
  }
  const contactFormat = outputFormat(profile);
  const contactFile = join(slideDirectory, `slide-${String(slides.length + 1).padStart(3, '0')}.${stillExtension(contactFormat)}`);
  const contactSourceFile = join(outputDirectory, 'ending', 'studio-contact.png');
  if (profileName === 'instagram-carousel' && studioEnding?.carousel) plannedFiles.push(contactFile, contactSourceFile);
  if (!overwrite) {
    for (const file of plannedFiles) {
      if (await exists(file)) throw new AppError('invalid_script', `Output already exists: ${file}`, 'Choose another output directory or pass --overwrite explicitly.');
    }
    if (profileName === 'full-screen' && stills.fullPage && await exists(fullPageTileDirectory)) {
      throw new AppError('invalid_script', `Output already exists: ${fullPageTileDirectory}`, 'Choose another output directory or pass --overwrite explicitly.');
    }
  }
  await mkdir(outputDirectory, { recursive: true });

  const captureScript: CaptureScript = profileName === 'instagram-carousel' && stills.fullPage
    ? { ...script, stills: { slides: stills.slides, ...(stills.hideSelectors ? { hideSelectors: stills.hideSelectors } : {}) } }
    : script;
  const runId = providedRunId ?? randomUUID();
  const rawDirectory = join(outputDirectory, '.tmp', runId, 'raw');
  const abortController = new AbortController();
  const cancel = () => abortController.abort();
  const externalCancel = () => cancel();
  if (externalSignal?.aborted) cancel();
  else externalSignal?.addEventListener('abort', externalCancel, { once: true });
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  let capture: StillCaptureResult;
  try {
    capture = await new CaptureController(captureScript, { framesDirectory: rawDirectory, onProgress }).runStill(abortController.signal);
  } catch (error) {
    try {
      await writeFailureReport({ outputDirectory, rawDirectory, runId, script, scriptPath, profile, error });
    } catch (reportError) {
      console.error(`Could not write failure report: ${reportError instanceof Error ? reportError.message : String(reportError)}`);
    }
    throw error;
  } finally {
    externalSignal?.removeEventListener('abort', externalCancel);
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }

  await emitProgress(onProgress, { stage: 'encoding', message: 'Exporting still images and contact sheet.' });
  let studioEndingManifest: StudioEndingManifest | undefined;
  const outputs: StillManifestOutput[] = [];
  const validationInputs: ValidationInput[] = [];
  const contactInputs: string[] = [];
  const orderedCaptures = [...capture.outputs].sort((left, right) => {
    if (left.kind === right.kind) return 0;
    return left.kind === 'slide' ? -1 : 1;
  });
  for (const captured of orderedCaptures) {
    if (captured.kind === 'slide') {
      if (!captured.file) throw new AppError('frame_capture_failed', `Slide ${captured.id} has no captured image path.`);
      const slideIndex = slides.findIndex((slide) => slide.id === captured.id);
      if (slideIndex < 0) throw new AppError('invalid_script', `Captured still references unknown slide: ${captured.id}`);
      const slide = slides[slideIndex];
      const format = outputFormat(profile, slide.format);
      const file = join(slideDirectory, `slide-${String(slideIndex + 1).padStart(3, '0')}.${stillExtension(format)}`);
      if (profileName === 'instagram-carousel') {
        await exportCarouselSlide(captured.file, file, profile, slide.focal, format);
      } else {
        await convertStill(captured.file, file, format);
      }
      outputs.push(await manifestOutput(file, slide.id, 'slide', {
        stepId: captured.stepId,
        ...(captured.selector ? { selector: captured.selector } : {}),
        ...(captured.focal ? { focal: captured.focal } : {}),
      }));
      validationInputs.push({
        file,
        profile,
        ...(profileName === 'instagram-carousel' ? { dimensions: { width: profile.width, height: profile.height } } : {}),
        format,
      });
      contactInputs.push(file);
      continue;
    }

    if (profileName === 'instagram-carousel' || !stills.fullPage) continue;
    const fullPage = stills.fullPage;
    const format = outputFormat(profile, fullPage.format);
    const fullPageFile = join(outputDirectory, 'full-page', `full-page.${stillExtension(format)}`);
    let rawFullPageFile = captured.file;
    const preservedTiles: StillTile[] = [];
    if (captured.tileCapture) {
      if (overwrite) await rm(fullPageTileDirectory, { recursive: true, force: true });
      await mkdir(fullPageTileDirectory, { recursive: true });
      for (const [index, tile] of captured.tileCapture.tiles.entries()) {
        const file = join(fullPageTileDirectory, `tile-${String(index + 1).padStart(3, '0')}.png`);
        if (!overwrite && await exists(file)) {
          throw new AppError('invalid_script', `Output already exists: ${file}`, 'Choose another output directory or pass --overwrite explicitly.');
        }
        await copyFile(tile.file, file);
        preservedTiles.push({ file, top: tile.top });
        tile.file = file;
      }
      rawFullPageFile = join(rawDirectory, 'full-page-stitched.png');
      await stitchFullPageTiles(captured, rawFullPageFile, 'png');
    }
    if (!rawFullPageFile) throw new AppError('frame_capture_failed', 'Full-page capture produced neither an image nor tile metadata.');
    await convertStill(rawFullPageFile, fullPageFile, format);
    outputs.push(await manifestOutput(fullPageFile, 'full-page', 'full-page', {
      stepId: captured.stepId,
      method: captured.tileCapture ? 'viewport-tiles' : 'browser-full-page',
      ...(fullPage.settleMs !== undefined ? { settleMs: fullPage.settleMs } : {}),
      ...(captured.tileCapture ? { tileCount: captured.tileCapture.tiles.length, tileOverlapCss: captured.tileCapture.overlap } : {}),
      ...(preservedTiles.length > 0 ? { tiles: preservedTiles } : {}),
    }));
    validationInputs.push({ file: fullPageFile, profile, format });
    contactInputs.push(fullPageFile);
    const sliceHeight = fullPage.sliceHeight ?? Math.max(1, Math.round(script.viewport.height * script.viewport.deviceScaleFactor));
    const slices = await sliceFullPage(rawFullPageFile, join(outputDirectory, 'full-page'), {
      sliceHeight,
      ...(fullPage.overlap !== undefined ? { overlap: fullPage.overlap } : {}),
      format,
      overwrite,
    });
    for (const slice of slices) {
      outputs.push(await manifestOutput(slice.file, `full-page-slice-${String(slice.index).padStart(3, '0')}`, 'slice', {
        slice: { index: slice.index, top: slice.top, height: slice.height, overlap: slice.overlap },
      }));
      validationInputs.push({ file: slice.file, profile, format });
      contactInputs.push(slice.file);
    }
  }

  if (profileName === 'instagram-carousel' && studioEnding?.carousel) {
    const source = await renderStudioEnding(studioEnding.identity, contactSourceFile, { width: profile.width, height: profile.height });
    await convertStill(source.file, contactFile, contactFormat);
    outputs.push(await manifestOutput(contactFile, 'studio-contact', 'slide', { role: 'studio-contact' }));
    validationInputs.push(
      { file: source.file, profile, dimensions: { width: profile.width, height: profile.height }, format: 'png' },
      { file: contactFile, profile, dimensions: { width: profile.width, height: profile.height }, format: contactFormat },
    );
    contactInputs.push(contactFile);
    studioEndingManifest = { type: 'carousel-contact', file: contactFile, sourceFile: source.file, width: profile.width, height: profile.height };
  }

  if (outputs.length === 0 || contactInputs.length === 0) {
    throw new AppError('frame_capture_failed', 'No still outputs were produced.', 'Check the stills configuration and capture report.');
  }
  await createImageContactSheet(contactInputs, contactSheetPath);
  await emitProgress(onProgress, { stage: 'validating', message: 'Validating still exports.' });
  const validations: ValidationResult[] = await Promise.all(validationInputs.map((input) => validateImage(input.file, {
    profile: input.profile,
    ...(input.dimensions ? { dimensions: input.dimensions } : {}),
    format: input.format,
  })));
  validations.push(await validateImage(contactSheetPath, { profile, format: 'jpeg' }));
  const warnings = [...capture.warnings, ...validations.flatMap((result) => result.warnings)];
  const valid = validations.every((result) => result.valid);
  const status = !valid ? 'failed' : warnings.length > 0 ? 'completed_with_warnings' : 'completed';
  const manifest: StillExportManifest = {
    project: hostname(script.url),
    runId,
    status,
    sourceUrl: script.url,
    finalUrl: capture.finalUrl,
    captureScript: scriptPath,
    captureMethod: 'VirtualClockSource',
    createdAt: new Date().toISOString(),
    browser: capture.browser,
    viewport: script.viewport,
    profile,
    ...(capture.hiddenSelectors ? { hiddenSelectors: capture.hiddenSelectors } : {}),
    outputs,
    validation: validations,
    ...(studioEndingManifest ? { studioEnding: studioEndingManifest } : {}),
    warnings,
  };
  const captureReportPath = join(outputDirectory, 'capture-report.json');
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await writeFile(captureReportPath, `${JSON.stringify({ runId, status, capture, validation: validations, ...(studioEndingManifest ? { studioEnding: studioEndingManifest } : {}), warnings }, null, 2)}\n`, 'utf8');
  if (valid) await rm(join(outputDirectory, '.tmp', runId), { recursive: true, force: true });
  log(status === 'failed' ? `Still capture failed validation: ${outputDirectory}` : status === 'completed_with_warnings' ? `Still capture complete with warnings: ${outputDirectory}` : `Still capture complete: ${outputDirectory}`);
  log(`Outputs: ${outputs.length}`);
  log(`Contact sheet: ${contactSheetPath}`);
  log(`Manifest: ${manifestPath}`);
  if (!valid && setExitCode) process.exitCode = 1;
  await emitProgress(onProgress, {
    stage: valid ? 'completed' : 'failed',
    message: valid ? `Still export ${status}.` : 'Still export failed validation.',
  });
  return {
    runId,
    status,
    outputDirectory,
    manifestPath,
    captureReportPath,
    contactSheetPath,
    manifest,
    capture,
    validation: validations,
    warnings,
  };
}
