import type { CaptureProgress } from './types.js';

export type ProgressCallback = (progress: CaptureProgress) => void | Promise<void>;

export async function emitProgress(callback: ProgressCallback | undefined, progress: CaptureProgress): Promise<void> {
  if (!callback) return;
  try {
    await callback(progress);
  } catch {
    // Observers must never change capture, export, or cancellation behavior.
  }
}
