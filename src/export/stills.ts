import { access, copyFile, mkdir } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { AppError } from '../shared/errors.js';
import type { OutputProfile, StillCaptureOutput, StillFocalPosition, StillImageFormat } from '../shared/types.js';
import { probeImage, runProcess } from './ffmpeg.js';

export interface StillSlice {
  index: number;
  file: string;
  top: number;
  height: number;
  overlap: number;
}

export function stillExtension(format: StillImageFormat): string {
  return format === 'jpeg' ? 'jpg' : 'png';
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function focalExpressions(focal: StillFocalPosition | undefined): { x: string; y: string } {
  const horizontal = typeof focal === 'object' ? focal.x : focal === 'left' ? 0 : focal === 'right' ? 1 : 0.5;
  const vertical = typeof focal === 'object' ? focal.y : focal === 'top' ? 0 : focal === 'bottom' ? 1 : 0.5;
  // A normalized focal point keeps the same relative position in the crop.
  // Interpolating over the available crop range also works for very tall sections,
  // where subtracting half the output height would incorrectly clamp to the top.
  return { x: `(in_w-out_w)*${horizontal}`, y: `(in_h-out_h)*${vertical}` };
}

export async function convertStill(inputPath: string, outputPath: string, format: StillImageFormat): Promise<void> {
  await mkdir(dirname(outputPath), { recursive: true });
  if (format === 'png' && extname(inputPath).toLowerCase() === '.png') {
    await copyFile(inputPath, outputPath);
    return;
  }
  const args = ['-y', '-loglevel', 'error', '-i', inputPath, '-frames:v', '1'];
  if (format === 'jpeg') args.push('-q:v', '2');
  args.push(outputPath);
  await runProcess('ffmpeg', args);
}

export async function exportCarouselSlide(
  inputPath: string,
  outputPath: string,
  profile: OutputProfile,
  focal?: StillFocalPosition,
  format: StillImageFormat = 'jpeg',
): Promise<void> {
  await mkdir(dirname(outputPath), { recursive: true });
  const { x, y } = focalExpressions(focal);
  const filter = `scale=${profile.width}:${profile.height}:flags=lanczos:force_original_aspect_ratio=increase,crop=${profile.width}:${profile.height}:x='${x}':y='${y}'`;
  const args = ['-y', '-loglevel', 'error', '-i', inputPath, '-vf', filter, '-frames:v', '1'];
  if (format === 'jpeg') args.push('-q:v', '2');
  args.push(outputPath);
  await runProcess('ffmpeg', args);
}

export async function sliceFullPage(
  inputPath: string,
  outputDirectory: string,
  options: { sliceHeight: number; overlap?: number; format?: StillImageFormat; overwrite?: boolean },
): Promise<StillSlice[]> {
  const probe = await probeImage(inputPath);
  const overlap = options.overlap ?? 0;
  if (options.sliceHeight <= 0 || overlap < 0 || overlap >= options.sliceHeight) {
    throw new AppError('invalid_script', 'Full-page sliceHeight must be positive and overlap must be smaller than sliceHeight.');
  }
  if (probe.height <= options.sliceHeight) return [];
  await mkdir(outputDirectory, { recursive: true });
  const format = options.format ?? 'png';
  const extension = stillExtension(format);
  const step = options.sliceHeight - overlap;
  const slices: StillSlice[] = [];
  for (let top = 0, index = 0; top < probe.height; index += 1) {
    const height = Math.min(options.sliceHeight, probe.height - top);
    const file = join(outputDirectory, `slice-${String(index + 1).padStart(3, '0')}.${extension}`);
    if (!options.overwrite && await pathExists(file)) {
      throw new AppError('invalid_script', `Output already exists: ${file}`, 'Choose another output directory or pass --overwrite explicitly.');
    }
    const args = [
      '-y', '-loglevel', 'error', '-i', inputPath,
      '-vf', `crop=iw:${height}:0:${top}`,
      '-frames:v', '1',
      ...(format === 'jpeg' ? ['-q:v', '2'] : []),
      file,
    ];
    await runProcess('ffmpeg', args);
    slices.push({ index: index + 1, file, top, height, overlap });
    if (top + height >= probe.height) break;
    top += step;
  }
  return slices;
}

export async function stitchFullPageTiles(capture: StillCaptureOutput, outputPath: string, format: StillImageFormat = 'png'): Promise<void> {
  const tileCapture = capture.tileCapture;
  if (!tileCapture || tileCapture.tiles.length === 0) throw new AppError('invalid_script', 'Full-page tile metadata is missing.');
  const probes = await Promise.all(tileCapture.tiles.map((tile) => probeImage(tile.file)));
  const width = probes[0].width;
  if (probes.some((probe) => probe.width !== width)) throw new AppError('unsupported_dimensions', 'Full-page tiles have inconsistent widths.');
  const documentHeight = Math.round(tileCapture.documentHeight * tileCapture.scale);
  let covered = 0;
  const crops: Array<{ inputIndex: number; cropTop: number; cropHeight: number }> = [];
  for (let index = 0; index < tileCapture.tiles.length; index += 1) {
    const tile = tileCapture.tiles[index];
    const tileTop = Math.round(tile.top * tileCapture.scale);
    if (tileTop > covered) throw new AppError('frame_capture_failed', `Full-page tile gap detected before tile ${index + 1}.`);
    const start = Math.max(tileTop, covered);
    const end = Math.min(tileTop + probes[index].height, documentHeight);
    if (end > start) {
      crops.push({ inputIndex: index, cropTop: start - tileTop, cropHeight: end - start });
      covered = end;
    }
  }
  if (covered !== documentHeight) {
    throw new AppError('frame_capture_failed', `Full-page tiles cover ${covered} of ${documentHeight} output pixels.`);
  }
  await mkdir(dirname(outputPath), { recursive: true });
  const args = ['-y', '-loglevel', 'error'];
  for (const tile of tileCapture.tiles) args.push('-i', tile.file);
  const filters = crops.map((crop, index) => `[${crop.inputIndex}:v]crop=iw:${crop.cropHeight}:0:${crop.cropTop}[c${index}]`);
  let map = '[c0]';
  if (crops.length > 1) {
    filters.push(`${crops.map((_, index) => `[c${index}]`).join('')}vstack=inputs=${crops.length}[out]`);
    map = '[out]';
  }
  args.push('-filter_complex', filters.join(';'), '-map', map, '-frames:v', '1');
  if (format === 'jpeg') args.push('-q:v', '2');
  args.push(outputPath);
  await runProcess('ffmpeg', args);
}

export async function createImageContactSheet(inputPaths: string[], outputPath: string): Promise<void> {
  if (inputPaths.length === 0) throw new AppError('invalid_script', 'At least one still is required for a contact sheet.');
  await mkdir(dirname(outputPath), { recursive: true });
  const cellWidth = 216;
  const cellHeight = 270;
  const columns = Math.min(4, inputPaths.length);
  const args = ['-y', '-loglevel', 'error'];
  for (const inputPath of inputPaths) args.push('-i', inputPath);
  const filters = inputPaths.map((_, index) => `[${index}:v]scale=${cellWidth}:${cellHeight}:force_original_aspect_ratio=decrease,pad=${cellWidth}:${cellHeight}:(ow-iw)/2:(oh-ih)/2,setsar=1[v${index}]`);
  if (inputPaths.length === 1) {
    filters.push('[v0]format=yuv420p[out]');
  } else {
    const layout = inputPaths.map((_, index) => `${(index % columns) * cellWidth}_${Math.floor(index / columns) * cellHeight}`).join('|');
    filters.push(`${inputPaths.map((_, index) => `[v${index}]`).join('')}xstack=inputs=${inputPaths.length}:layout=${layout}:fill=black,format=yuv420p[out]`);
  }
  args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', '-q:v', '2', outputPath);
  await runProcess('ffmpeg', args);
}
