import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadCaptureScript, validateCaptureScript } from '../shared/config.js';
import { AppError } from '../shared/errors.js';
import type { CaptureScript, InspectionResult, ProfileName, ViewportConfig } from '../shared/types.js';
import type { GuiProject, GuiProjectDetails } from './types.js';

interface ProjectMetadata {
  id: string;
  name: string;
  url: string;
  createdAt?: string;
  updatedAt?: string;
  lastProfile?: ProfileName;
  mode?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function slugify(value: string): string {
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug) throw new AppError('invalid_script', 'Project name must contain at least one letter or number.');
  return slug;
}

export function isPathInside(parent: string, candidate: string): boolean {
  const relation = relative(resolve(parent), resolve(candidate));
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
}

function assertProjectId(id: string): void {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) throw new AppError('invalid_script', 'Invalid project identifier.');
}

function defaultViewport(viewport?: ViewportConfig): ViewportConfig {
  return viewport ?? { width: 360, height: 640, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
}

export class ProjectStore {
  constructor(private readonly projectRoot: string) {}

  directory(id: string): string {
    assertProjectId(id);
    const directory = resolve(this.projectRoot, id);
    if (!isPathInside(this.projectRoot, directory)) {
      throw new AppError('invalid_script', 'Project path escapes the configured project directory.');
    }
    return directory;
  }

  scriptPath(id: string): string {
    return join(this.directory(id), 'capture.json');
  }

  inspectionPath(id: string): string {
    return join(this.directory(id), 'inspection.json');
  }

  metadataPath(id: string): string {
    return join(this.directory(id), 'project.json');
  }

  private async metadata(id: string, script: CaptureScript): Promise<ProjectMetadata> {
    const directory = this.directory(id);
    let stored: Partial<ProjectMetadata> = {};
    try {
      const parsed: unknown = JSON.parse(await readFile(this.metadataPath(id), 'utf8'));
      if (isRecord(parsed)) stored = parsed as Partial<ProjectMetadata>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new AppError('invalid_script', `Could not read project metadata for ${id}.`);
      }
    }
    return {
      id,
      name: typeof stored.name === 'string' && stored.name ? stored.name : id,
      url: script.url,
      ...(typeof stored.createdAt === 'string' ? { createdAt: stored.createdAt } : {}),
      ...(typeof stored.updatedAt === 'string' ? { updatedAt: stored.updatedAt } : {}),
      ...(stored.lastProfile ? { lastProfile: stored.lastProfile } : {}),
      ...(typeof stored.mode === 'string' ? { mode: stored.mode } : {}),
    };
  }

  private present(id: string, metadata: ProjectMetadata): GuiProject {
    return {
      id: metadata.id,
      name: metadata.name,
      url: metadata.url,
      directory: this.directory(id),
      ...(metadata.createdAt ? { createdAt: metadata.createdAt } : {}),
      ...(metadata.updatedAt ? { updatedAt: metadata.updatedAt } : {}),
      ...(metadata.lastProfile ? { lastProfile: metadata.lastProfile } : {}),
      ...(metadata.mode ? { mode: metadata.mode } : {}),
    };
  }

  async list(): Promise<GuiProject[]> {
    let entries;
    try {
      entries = await readdir(this.projectRoot, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const projects: GuiProject[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      try {
        const script = await loadCaptureScript(this.scriptPath(entry.name));
        projects.push(this.present(entry.name, await this.metadata(entry.name, script)));
      } catch {
        // A malformed project remains editable through its direct URL; do not
        // make every other project in the local list unavailable.
      }
    }
    return projects.sort((left, right) => left.name.localeCompare(right.name));
  }

  async get(id: string): Promise<GuiProjectDetails> {
    const script = await loadCaptureScript(this.scriptPath(id));
    const metadata = await this.metadata(id, script);
    let inspection: InspectionResult | undefined;
    try {
      inspection = JSON.parse(await readFile(this.inspectionPath(id), 'utf8')) as InspectionResult;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new AppError('invalid_script', `Could not read inspection report for ${id}.`);
      }
    }
    return { project: this.present(id, metadata), script, ...(inspection ? { inspection } : {}) };
  }

  async ensure(input: { name: string; url: string; viewport?: ViewportConfig; fps: number }): Promise<GuiProjectDetails> {
    const name = input.name.trim();
    if (!name) throw new AppError('invalid_script', 'Project name is required.');
    let parsed: URL;
    try {
      parsed = new URL(input.url);
    } catch {
      throw new AppError('invalid_url', 'Enter an absolute http:// or https:// URL.');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new AppError('invalid_url', 'Only http:// and https:// URLs are supported.');
    const existing = (await this.list()).find((project) => project.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      const details = await this.get(existing.id);
      if (details.script.url !== parsed.toString()) {
        details.script.url = parsed.toString();
        await this.save(existing.id, details.script, { name, url: parsed.toString() });
        return this.get(existing.id);
      }
      return details;
    }

    const baseId = slugify(name);
    let id = baseId;
    let suffix = 2;
    while (true) {
      try {
        await readFile(this.scriptPath(id), 'utf8');
        id = `${baseId}-${suffix}`;
        suffix += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') break;
        throw error;
      }
    }
    const directory = this.directory(id);
    await mkdir(directory, { recursive: true });
    const now = new Date().toISOString();
    const viewport = defaultViewport(input.viewport);
    const script = validateCaptureScript({
      url: parsed.toString(),
      viewport,
      fps: input.fps,
      steps: [
        { id: 'settle', wait: 1000 },
        { id: 'scroll-page-1', scrollBy: 600, duration: 2000, easing: 'easeInOut' },
        { id: 'scroll-page-2', scrollBy: 600, duration: 2000, easing: 'easeInOut' },
        { id: 'scroll-page-3', scrollBy: 600, duration: 2000, easing: 'easeInOut' },
        { id: 'hold-end', wait: 3000 },
      ],
      stills: { slides: [{ id: 'opening', atStep: 'settle', focal: 'center' }] },
    });
    await writeFile(this.scriptPath(id), `${JSON.stringify(script, null, 2)}\n`, 'utf8');
    const metadata: ProjectMetadata = { id, name, url: script.url, createdAt: now, updatedAt: now };
    await writeFile(this.metadataPath(id), `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
    return this.get(id);
  }

  async save(id: string, script: CaptureScript, metadata: { name?: string; url?: string; lastProfile?: ProfileName; mode?: string } = {}): Promise<GuiProjectDetails> {
    const valid = validateCaptureScript(script);
    const current = await this.get(id);
    const now = new Date().toISOString();
    const lastProfile = metadata.lastProfile ?? current.project.lastProfile;
    const mode = metadata.mode ?? current.project.mode;
    const updated: ProjectMetadata = {
      id,
      name: metadata.name ?? current.project.name,
      url: valid.url,
      createdAt: current.project.createdAt ?? now,
      updatedAt: now,
      ...(lastProfile ? { lastProfile } : {}),
      ...(mode ? { mode } : {}),
    };
    await writeFile(this.scriptPath(id), `${JSON.stringify(valid, null, 2)}\n`, 'utf8');
    await writeFile(this.metadataPath(id), `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
    return this.get(id);
  }
}
