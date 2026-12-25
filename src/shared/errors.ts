export type ErrorCode =
  | 'invalid_url'
  | 'invalid_script'
  | 'navigation_failed'
  | 'timeout'
  | 'browser_unavailable'
  | 'ffmpeg_unavailable'
  | 'ffprobe_unavailable'
  | 'missing_selector'
  | 'ambiguous_selector'
  | 'stale_selector'
  | 'invalid_selector'
  | 'unsupported_interaction'
  | 'asset_loading_failed'
  | 'frame_capture_failed'
  | 'encoding_failed'
  | 'validation_failed'
  | 'disk_space_failed'
  | 'unsupported_dimensions'
  | 'internal_error'
  | 'not_found'
  | 'cancelled';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly correctiveAction?: string;
  readonly stepId?: string;

  constructor(code: ErrorCode, message: string, correctiveAction?: string, stepId?: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.correctiveAction = correctiveAction;
    this.stepId = stepId;
  }
}

export function toAppError(error: unknown, fallbackCode: ErrorCode = 'internal_error'): AppError {
  if (error instanceof AppError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new AppError(fallbackCode, message, 'Review the reported input and runtime state, then retry.');
}
