import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { AppError, toAppError } from '../shared/errors.js';
import { isPathInside } from './projects.js';
import { GuiService } from './service.js';
import type { GuiError } from './types.js';

export interface GuiServerOptions {
  rootDir?: string;
  port?: number;
  settingsPath?: string;
}

export interface RunningGuiServer {
  server: Server;
  service: GuiService;
  url: string;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  const body = `${JSON.stringify(value, null, 2)}\n`;
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}

function errorBody(error: unknown): GuiError {
  const appError = toAppError(error);
  return {
    code: appError.code,
    message: appError.message,
    ...(appError.correctiveAction ? { correctiveAction: appError.correctiveAction } : {}),
    ...(appError.stepId ? { stepId: appError.stepId } : {}),
  };
}

function errorStatus(error: unknown): number {
  const appError = toAppError(error);
  if (appError.code === 'not_found') return 404;
  if (appError.code.startsWith('invalid_') || ['missing_selector', 'ambiguous_selector', 'stale_selector', 'unsupported_dimensions'].includes(appError.code)) return 400;
  if (appError.code === 'cancelled') return 409;
  return 500;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  let body = '';
  for await (const chunk of request) {
    body += chunk.toString();
    if (body.length > 2_000_000) throw new AppError('invalid_script', 'Request body is too large.');
  }
  if (!body.trim()) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw new AppError('invalid_script', 'Request body must be valid JSON.');
  }
}

async function serveFile(request: IncomingMessage, response: ServerResponse, path: string): Promise<void> {
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new AppError('not_found', `File not found: ${path}`);
  }
  if (!info.isFile()) throw new AppError('not_found', `Not a file: ${path}`);
  const type = MIME_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
  const range = request.headers.range;
  if (range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
      if (start <= end && start < info.size) {
        response.writeHead(206, {
          'content-type': type,
          'content-length': end - start + 1,
          'content-range': `bytes ${start}-${end}/${info.size}`,
          'accept-ranges': 'bytes',
          'x-content-type-options': 'nosniff',
        });
        createReadStream(path, { start, end }).pipe(response);
        return;
      }
    }
  }
  response.writeHead(200, {
    'content-type': type,
    'content-length': info.size,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
  });
  if (request.method === 'HEAD') response.end();
  else createReadStream(path).pipe(response);
}

async function serveStatic(response: ServerResponse, rootDir: string, requestPath: string): Promise<void> {
  const staticRoot = join(rootDir, 'ui', 'app');
  const relativePath = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
  const file = resolve(staticRoot, relativePath);
  if (!isPathInside(staticRoot, file)) throw new AppError('not_found', 'Static file not found.');
  await serveFile({ method: 'GET', headers: {} } as IncomingMessage, response, file);
}

function requiredQuery(url: URL, key: string): string {
  const value = url.searchParams.get(key);
  if (!value) throw new AppError('invalid_script', `Missing required query parameter: ${key}`);
  return value;
}

async function handleApi(request: IncomingMessage, response: ServerResponse, service: GuiService, rootDir: string, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith('/api/')) return false;
  const method = request.method ?? 'GET';
  const path = url.pathname;
  if (path === '/api/health' && method === 'GET') {
    sendJson(response, 200, { ok: true, offline: true, rootDir });
    return true;
  }
  if (path === '/api/settings' && method === 'GET') {
    sendJson(response, 200, await service.settingsPayload());
    return true;
  }
  if (path === '/api/settings' && method === 'PUT') {
    sendJson(response, 200, await service.updateSettings(await readJson(request)));
    return true;
  }
  if (path === '/api/projects' && method === 'GET') {
    sendJson(response, 200, await service.listProjects());
    return true;
  }
  if (path === '/api/projects/inspect' && method === 'POST') {
    const input = await readJson(request);
    const details = await service.ensureProject(input);
    sendJson(response, 201, await service.inspectProject(details.project.id, input));
    return true;
  }
  if (path === '/api/exports' && method === 'GET') {
    sendJson(response, 200, await service.listExportEntries());
    return true;
  }
  if (path === '/api/exports/file' && method === 'GET') {
    const manifest = resolve(requiredQuery(url, 'manifest'));
    const file = resolve(requiredQuery(url, 'file'));
    const entries = await service.listExportEntries();
    const entry = entries.find((item) => item.manifestPath === manifest || item.reportPath === manifest);
    if (!entry) throw new AppError('not_found', 'Export report not found.');
    if (!isPathInside(dirname(manifest), file)) throw new AppError('invalid_script', 'Requested file escapes the export directory.');
    await serveFile(request, response, file);
    return true;
  }
  if (path === '/api/open' && method === 'POST') {
    const body = await readJson(request);
    if (typeof body !== 'object' || body === null || typeof (body as { path?: unknown }).path !== 'string') {
      throw new AppError('invalid_script', 'A local path is required.');
    }
    await service.openPath((body as { path: string }).path, (body as { revealFile?: boolean }).revealFile === true);
    sendJson(response, 200, { ok: true });
    return true;
  }
  if (path === '/api/runs' && method === 'GET') {
    sendJson(response, 200, service.listRuns());
    return true;
  }

  const projectMatch = /^\/api\/projects\/([^/]+)(?:\/(inspect|configuration|preview|captures|file))?$/.exec(path);
  if (projectMatch) {
    const id = decodeURIComponent(projectMatch[1]);
    const action = projectMatch[2];
    if (!action && method === 'GET') {
      sendJson(response, 200, await service.getProject(id));
      return true;
    }
    if (action === 'inspect' && method === 'POST') {
      sendJson(response, 200, await service.inspectProject(id, await readJson(request)));
      return true;
    }
    if (action === 'configuration' && method === 'PUT') {
      sendJson(response, 200, await service.saveConfiguration(id, await readJson(request)));
      return true;
    }
    if (action === 'preview' && method === 'POST') {
      sendJson(response, 200, await service.createPreview(id, await readJson(request)));
      return true;
    }
    if (action === 'captures' && method === 'POST') {
      sendJson(response, 202, await service.startCapture(id, await readJson(request)));
      return true;
    }
    if (action === 'file' && method === 'GET') {
      await serveFile(request, response, service.projectFile(id, requiredQuery(url, 'path')));
      return true;
    }
  }

  const runMatch = /^\/api\/runs\/([^/]+)(?:\/(cancel|file))?$/.exec(path);
  if (runMatch) {
    const runId = decodeURIComponent(runMatch[1]);
    const action = runMatch[2];
    if (!action && method === 'GET') {
      sendJson(response, 200, service.getRun(runId));
      return true;
    }
    if (action === 'cancel' && method === 'POST') {
      sendJson(response, 200, await service.cancelRun(runId));
      return true;
    }
    if (action === 'file' && method === 'GET') {
      await serveFile(request, response, service.runFile(runId, requiredQuery(url, 'path')));
      return true;
    }
  }
  throw new AppError('not_found', `API route not found: ${method} ${path}`);
}

export async function startGuiServer(options: GuiServerOptions = {}): Promise<RunningGuiServer> {
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const service = await GuiService.create({ rootDir, ...(options.settingsPath ? { settingsPath: options.settingsPath } : {}) });
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (await handleApi(request, response, service, rootDir, url)) return;
      if ((request.method === 'GET' || request.method === 'HEAD') && !url.pathname.startsWith('/api/')) {
        await serveStatic(response, rootDir, url.pathname);
        return;
      }
      throw new AppError('not_found', `Route not found: ${request.method} ${url.pathname}`);
    })().catch((error) => {
      if (!response.headersSent) sendJson(response, errorStatus(error), { error: errorBody(error) });
      else response.end();
    });
  });
  const port = options.port ?? 4173;
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new AppError('internal_error', 'Could not determine GUI server address.');
  return {
    server,
    service,
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await service.close();
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    },
  };
}
