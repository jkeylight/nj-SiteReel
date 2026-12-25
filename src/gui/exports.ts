import { access, readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { ExportManifest, ProfileName, StillExportManifest } from '../shared/types.js';
import type { GuiExportEntry, GuiProject } from './types.js';

const PROFILES = new Set<ProfileName>(['instagram-reel', 'instagram-carousel', 'full-screen']);

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function profileName(value: unknown): ProfileName {
  return typeof value === 'string' && PROFILES.has(value as ProfileName) ? value as ProfileName : 'instagram-reel';
}

function projectForPath(projects: GuiProject[], path: string, outputRoot: string): { id: string; name: string } {
  const resolved = resolve(path);
  const project = projects.find((item) => {
    const relation = relative(resolve(item.directory), resolved);
    return relation === '' || (!relation.startsWith(`..${sep}`) && relation !== '..');
  });
  if (project) return { id: project.id, name: project.name };
  const outputRelation = relative(resolve(outputRoot), resolved);
  const first = outputRelation.split(sep)[0];
  if (first && first !== '..' && !outputRelation.startsWith(`..${sep}`)) {
    const matched = projects.find((item) => item.id === first);
    if (matched) return { id: matched.id, name: matched.name };
  }
  return { id: first || 'local', name: first || 'Local project' };
}

async function walk(directory: string, files: string[], depth = 0): Promise<void> {
  if (depth > 8 || files.length >= 500) return;
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === '.tmp' || entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await walk(path, files, depth + 1);
    else if (entry.isFile() && (entry.name === 'manifest.json' || entry.name === 'capture-report.json')) files.push(path);
    if (files.length >= 500) return;
  }
}

function entryFromJson(json: unknown, path: string, projects: GuiProject[], outputRoot: string): GuiExportEntry | undefined {
  if (!isRecord(json)) return undefined;
  const directory = dirname(path);
  const isManifest = basename(path) === 'manifest.json';
  const manifest = json as Partial<ExportManifest> & Partial<StillExportManifest>;
  const profile = profileName(manifest.profile?.name);
  const owner = projectForPath(projects, directory, outputRoot);
  const reportPath = isManifest ? join(directory, 'capture-report.json') : path;
  const manifestPath = isManifest ? path : undefined;
  const outputs = Array.isArray(manifest.outputs) ? manifest.outputs : [];
  const firstOutput = outputs[0] as { file?: string; width?: number; height?: number; format?: string } | undefined;
  const output = manifest.output as { file?: string; width?: number; height?: number; durationSeconds?: number; bytes?: number } | undefined;
  const primaryFile = output?.file ?? firstOutput?.file;
  const contactSheetPath = join(directory, 'contact-sheet.jpg');
  return {
    id: typeof manifest.runId === 'string' ? manifest.runId : basename(directory),
    projectId: owner.id,
    projectName: typeof manifest.project === 'string' ? manifest.project : owner.name,
    profile,
    status: typeof manifest.status === 'string' ? manifest.status : 'unknown',
    ...(typeof manifest.createdAt === 'string' ? { createdAt: manifest.createdAt } : {}),
    directory,
    ...(manifestPath ? { manifestPath } : {}),
    reportPath,
    ...(primaryFile ? { primaryFile } : {}),
    contactSheetPath,
    ...(output?.width || firstOutput?.width ? { width: output?.width ?? firstOutput?.width } : {}),
    ...(output?.height || firstOutput?.height ? { height: output?.height ?? firstOutput?.height } : {}),
    ...(output?.durationSeconds ? { durationSeconds: output.durationSeconds } : {}),
    ...(profile === 'instagram-reel' ? { format: 'mp4' } : firstOutput?.format ? { format: firstOutput.format } : {}),
    ...(manifest.validation ? { validation: manifest.validation } : {}),
    warnings: Array.isArray(manifest.warnings) ? manifest.warnings.filter((warning): warning is string => typeof warning === 'string') : [],
  };
}

export async function listExports(projects: GuiProject[], outputRoot: string): Promise<GuiExportEntry[]> {
  const files: string[] = [];
  const roots = new Set<string>([resolve(outputRoot), ...projects.map((project) => join(project.directory, 'exports'))]);
  for (const root of roots) await walk(root, files);
  const entries = new Map<string, GuiExportEntry>();
  for (const path of files.sort()) {
    const directory = dirname(path);
    const existing = entries.get(directory);
    if (existing && basename(path) !== 'manifest.json') continue;
    try {
      const json: unknown = JSON.parse(await readFile(path, 'utf8'));
      const entry = entryFromJson(json, path, projects, outputRoot);
      if (entry) entries.set(directory, entry);
    } catch {
      // Ignore unrelated or partially written JSON files while scanning.
    }
  }
  const result = [...entries.values()];
  for (const entry of result) {
    const hasContactSheet = entry.contactSheetPath ? await exists(entry.contactSheetPath) : false;
    if (!hasContactSheet) delete entry.contactSheetPath;
    else if (entry.contactSheetPath) entry.primaryFile = entry.primaryFile ?? entry.contactSheetPath;
  }
  return result.sort((left, right) => (right.createdAt ?? '').localeCompare(left.createdAt ?? ''));
}
