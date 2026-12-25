import type { ReelCaptureRunResult } from '../cli/reel.js';
import type { StillExportRunResult } from '../cli/stills.js';
import type { CaptureScript, InspectionResult, ProfileName, ValidationResult } from '../shared/types.js';

export interface GuiSettings {
  projectDirectory: string;
  outputRoot: string;
  defaultFps: number;
  defaultViewport: 'mobile' | 'desktop';
  lastProjectId?: string;
  logLevel: 'info' | 'debug';
}

export interface GuiProject {
  id: string;
  name: string;
  url: string;
  directory: string;
  createdAt?: string;
  updatedAt?: string;
  lastProfile?: ProfileName;
  mode?: string;
}

export interface GuiProjectDetails {
  project: GuiProject;
  script: CaptureScript;
  inspection?: InspectionResult;
}

export interface GuiError {
  code: string;
  message: string;
  correctiveAction?: string;
  stepId?: string;
}

export type GuiCaptureResult = ReelCaptureRunResult | StillExportRunResult;
export type GuiRunStatus = 'running' | 'completed' | 'completed_with_warnings' | 'failed' | 'partial' | 'cancelled';
export type GuiRunStage = 'preparing' | 'capturing' | 'encoding' | 'validating' | 'completed' | 'failed' | 'cancelled';

export interface GuiRun {
  runId: string;
  projectId: string;
  profile: ProfileName;
  status: GuiRunStatus;
  stage: GuiRunStage;
  message: string;
  currentStep?: string;
  framesCaptured?: number;
  framesExpected?: number;
  outputsCaptured?: number;
  outputsExpected?: number;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  outputDirectory: string;
  result?: GuiCaptureResult;
  error?: GuiError;
  preservedFiles?: string[];
  partial?: boolean;
}

export interface GuiToolStatus {
  available: boolean;
  version?: string;
  path?: string;
  error?: string;
}

export interface GuiDetection {
  ffmpeg: GuiToolStatus;
  ffprobe: GuiToolStatus;
  browser: GuiToolStatus;
}

export interface GuiExportEntry {
  id: string;
  projectId: string;
  projectName: string;
  profile: ProfileName;
  status: string;
  createdAt?: string;
  directory: string;
  manifestPath?: string;
  reportPath?: string;
  primaryFile?: string;
  contactSheetPath?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  format?: string;
  validation?: ValidationResult | ValidationResult[];
  warnings: string[];
}
