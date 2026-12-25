import { spawn, spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AppError } from '../shared/errors.js';
import type { OutputProfile, StillImageFormat } from '../shared/types.js';

interface ProcessResult {
  stdout: string;
  stderr: string;
}

function runProcess(command: string, args: string[], unavailableCode: 'ffmpeg_unavailable' | 'ffprobe_unavailable' = 'ffmpeg_unavailable'): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      const code = (error as NodeJS.ErrnoException).code === 'ENOENT' ? unavailableCode : 'encoding_failed';
      reject(new AppError(code, `${command} could not be started: ${error.message}`, `Install ${command} and ensure it is available on PATH.`));
    });
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new AppError('encoding_failed', `${command} exited with code ${code}: ${stderr.trim()}`, 'Review the FFmpeg command and input files.'));
    });
  });
}

export interface ImageProbe {
  width: number;
  height: number;
  format: StillImageFormat;
  codec: string;
  pixelFormat?: string;
}

export async function probeImage(inputPath: string): Promise<ImageProbe> {
  const result = await runProcess('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,pix_fmt',
    '-of', 'json', inputPath,
  ], 'ffprobe_unavailable');
  const parsed = JSON.parse(result.stdout) as { streams?: Array<{ codec_name?: string; width?: number; height?: number; pix_fmt?: string }> };
  const stream = parsed.streams?.[0];
  if (!stream?.width || !stream.height) throw new AppError('validation_failed', `No readable image dimensions found for ${inputPath}.`);
  const codec = stream.codec_name ?? 'unknown';
  const format: StillImageFormat = codec === 'png' ? 'png' : codec === 'mjpeg' ? 'jpeg' : (() => {
    throw new AppError('validation_failed', `Unsupported still image codec ${codec} in ${inputPath}.`);
  })();
  return { width: stream.width, height: stream.height, format, codec, ...(stream.pix_fmt ? { pixelFormat: stream.pix_fmt } : {}) };
}

function assertExecutable(command: 'ffmpeg' | 'ffprobe'): void {
  const result = spawnSync(command, ['-version'], { stdio: 'ignore' });
  if (result.error) {
    throw new AppError(
      command === 'ffmpeg' ? 'ffmpeg_unavailable' : 'ffprobe_unavailable',
      `${command} is not available on PATH.`,
      `Install ${command} and ensure it is available on PATH.`,
    );
  }
}

export async function encodeReel(framesDirectory: string, outputPath: string, fps: number, profile: OutputProfile): Promise<void> {
  assertExecutable('ffmpeg');
  await mkdir(dirname(outputPath), { recursive: true });
  const filter = `scale=${profile.width}:${profile.height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`;
  await runProcess('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-framerate', String(fps),
    '-i', join(framesDirectory, 'frame-%05d.png'),
    '-vf', filter,
    '-c:v', 'libx264', '-crf', '17', '-preset', 'medium',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
    '-movflags', '+faststart', '-an', outputPath,
  ]);
}

export async function appendStudioEndCard(
  inputPath: string,
  endCardPath: string,
  outputPath: string,
  profile: OutputProfile,
  fps: number,
  durationSeconds: number,
): Promise<void> {
  assertExecutable('ffmpeg');
  await mkdir(dirname(outputPath), { recursive: true });
  const endFrames = Math.max(1, Math.round(durationSeconds * fps));
  const scale = `scale=${profile.width}:${profile.height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`;
  const filter = `[0:v]${scale},setpts=PTS-STARTPTS[base];[1:v]${scale},fps=${fps},trim=end_frame=${endFrames},setpts=N/(${fps}*TB)[end];[base][end]concat=n=2:v=1:a=0[out]`;
  await runProcess('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-i', inputPath,
    '-loop', '1', '-framerate', String(fps), '-i', endCardPath,
    '-filter_complex', filter,
    '-map', '[out]',
    '-c:v', 'libx264', '-crf', '17', '-preset', 'medium',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
    '-movflags', '+faststart', '-an', outputPath,
  ]);
}

export async function createContactSheet(inputPath: string, outputPath: string, durationSeconds?: number, fps = 30): Promise<void> {
  assertExecutable('ffmpeg');
  await mkdir(dirname(outputPath), { recursive: true });
  const frameCount = durationSeconds === undefined ? 30 : Math.max(1, Math.ceil(durationSeconds));
  const columns = Math.min(5, frameCount);
  const rows = Math.max(1, Math.ceil(frameCount / columns));
  await runProcess('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', inputPath,
    '-vf', `select='not(mod(n,${fps}))',scale=216:384,tile=${columns}x${rows},format=yuvj420p`, '-frames:v', '1', outputPath,
  ]);
}

export async function extractCover(inputPath: string, outputPath: string, frameNumber = 0): Promise<void> {
  assertExecutable('ffmpeg');
  await mkdir(dirname(outputPath), { recursive: true });
  await runProcess('ffmpeg', [
    '-y', '-loglevel', 'error', '-i', inputPath,
    '-vf', `select='eq(n,${frameNumber})'`, '-frames:v', '1', outputPath,
  ]);
}

export { runProcess };
