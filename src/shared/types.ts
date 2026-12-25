export type ProfileName = 'instagram-reel' | 'instagram-carousel' | 'full-screen';
export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';

export interface ViewportConfig {
  width: number;
  height: number;
  deviceScaleFactor: number;
  isMobile?: boolean;
  hasTouch?: boolean;
}

interface StepBase {
  id: string;
  reason?: string;
}

export interface WaitStep extends StepBase {
  wait: number;
}

export interface ScrollToStep extends StepBase {
  scrollTo: string | number;
  duration?: number;
  easing?: Easing;
}

export interface ScrollByStep extends StepBase {
  scrollBy: number;
  duration?: number;
  easing?: Easing;
}

export interface HoverStep extends StepBase {
  hover: string;
  waitAfter?: number;
}

export interface ClickStep extends StepBase {
  click: string;
  waitAfter?: number;
}

export interface TapStep extends StepBase {
  tap: string;
  waitAfter?: number;
}

export interface WaitForSelectorStep extends StepBase {
  waitForSelector: string;
  duration?: number;
}

export type CaptureStep =
  | WaitStep
  | ScrollToStep
  | ScrollByStep
  | HoverStep
  | ClickStep
  | TapStep
  | WaitForSelectorStep;

export interface CoverConfig {
  atStep: string;
  output: string;
}

export type StillFocalPosition = 'top' | 'center' | 'bottom' | 'left' | 'right' | { x: number; y: number };
export type StillImageFormat = 'png' | 'jpeg';

export interface StillSlideConfig {
  id: string;
  atStep: string;
  selector?: string;
  focal?: StillFocalPosition;
  format?: StillImageFormat;
}

export interface FullPageStillConfig {
  atStep?: string;
  sliceHeight?: number;
  overlap?: number;
  format?: StillImageFormat;
  settleMs?: number;
}

export interface StillCaptureConfig {
  slides?: StillSlideConfig[];
  fullPage?: FullPageStillConfig;
  hideSelectors?: string[];
}

export interface StillTile {
  file: string;
  top: number;
}

export interface StillTileCapture {
  tiles: StillTile[];
  documentWidth: number;
  documentHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  scale: number;
  overlap: number;
}

export interface StillCaptureOutput {
  id: string;
  file?: string;
  kind: 'slide' | 'full-page';
  stepId: string;
  selector?: string;
  focal?: StillFocalPosition;
  tileCapture?: StillTileCapture;
}

export interface StillCaptureResult {
  finalUrl: string;
  durationMs: number;
  warnings: string[];
  browser: { name: string; version: string; playwright: string };
  outputs: StillCaptureOutput[];
  hiddenSelectors?: string[];
}

export interface SectionTarget {
  selector: string;
  fingerprint: string;
}

export interface StudioIdentity {
  name: string;
  website: string;
  email: string;
  phones: string[];
}

export interface StudioEndingConfig {
  enabled: boolean;
  profile?: string;
  carousel?: boolean;
  reel?: boolean;
  durationSeconds?: number;
}

export interface StudioEndingManifest {
  type: 'carousel-contact' | 'reel-end-card';
  file: string;
  sourceFile?: string;
  width: number;
  height: number;
  durationSeconds?: number;
}

export interface CaptureScript {
  url: string;
  viewport: ViewportConfig;
  fps: number;
  steps: CaptureStep[];
  cover?: CoverConfig;
  stills?: StillCaptureConfig;
  sectionTargets?: SectionTarget[];
  studioEnding?: StudioEndingConfig;
}

export interface OutputProfile {
  name: ProfileName;
  width: number;
  height: number;
  fps: number;
  format: 'mp4' | 'png' | 'jpeg';
}

export interface CaptureResult {
  framesDirectory: string;
  frameCount: number;
  durationMs: number;
  fps: number;
  finalUrl: string;
  warnings: string[];
  browser: { name: string; version: string; playwright: string };
  coverFrameIndex?: number;
}

export type CaptureStage = 'preparing' | 'capturing' | 'encoding' | 'validating' | 'completed' | 'failed' | 'cancelled';

export interface CaptureProgress {
  stage: CaptureStage;
  message: string;
  currentStep?: string;
  framesCaptured?: number;
  framesExpected?: number;
  outputsCaptured?: number;
  outputsExpected?: number;
}

export interface SectionInspection {
  tag: string;
  id: string | null;
  selector: string;
  fingerprint: string;
  top: number;
  height: number;
  width: number;
  text: string;
}

export interface InspectionResult {
  url: string;
  finalUrl: string;
  title: string;
  httpStatus: number | null;
  inspectedAt: string;
  viewport: { width: number; height: number };
  document: { scrollWidth: number; scrollHeight: number };
  sections: SectionInspection[];
  fonts: { status: string; families: string[] };
  images: { count: number; loaded: number; failed: string[] };
  media: { videos: number; canvases: number };
  fixedOrSticky: Array<{ tag: string; id: string | null; position: string; top: number; height: number; width: number }>;
  warnings: string[];
  errors: string[];
}

export interface ValidationResult {
  input: string;
  valid: boolean;
  status: 'passed' | 'failed' | 'warnings';
  checks: Array<{ name: string; passed: boolean; expected: string; actual: string }>;
  warnings: string[];
  errors: string[];
}

export interface ExportManifest {
  project: string;
  runId: string;
  status: 'completed' | 'completed_with_warnings' | 'failed' | 'partial';
  sourceUrl: string;
  finalUrl: string;
  captureScript: string;
  captureMethod: 'VirtualClockSource';
  createdAt: string;
  browser: { name: string; version: string; playwright: string };
  viewport: ViewportConfig;
  profile: OutputProfile;
  output: {
    file: string;
    width: number;
    height: number;
    durationSeconds: number;
    frameRate: string;
    codec: string;
    pixelFormat: string;
    color: Record<string, string>;
    bytes: number;
  };
  validation: ValidationResult;
  studioEnding?: StudioEndingManifest;
  endingValidation?: ValidationResult;
  warnings: string[];
}

export interface StillManifestOutput {
  id: string;
  kind: 'slide' | 'full-page' | 'slice';
  file: string;
  width: number;
  height: number;
  format: StillImageFormat;
  bytes: number;
  stepId?: string;
  selector?: string;
  focal?: StillFocalPosition;
  method?: 'browser-full-page' | 'viewport-tiles';
  settleMs?: number;
  tileCount?: number;
  tileOverlapCss?: number;
  tiles?: StillTile[];
  slice?: { index: number; top: number; height: number; overlap: number };
  role?: 'studio-contact';
}

export interface StillExportManifest {
  project: string;
  runId: string;
  status: 'completed' | 'completed_with_warnings' | 'failed' | 'partial';
  sourceUrl: string;
  finalUrl: string;
  captureScript: string;
  captureMethod: 'VirtualClockSource';
  createdAt: string;
  browser: { name: string; version: string; playwright: string };
  viewport: ViewportConfig;
  profile: OutputProfile;
  hiddenSelectors?: string[];
  outputs: StillManifestOutput[];
  validation: ValidationResult[];
  studioEnding?: StudioEndingManifest;
  warnings: string[];
}
