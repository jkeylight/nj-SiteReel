import { spawn } from 'node:child_process';
import { AppError } from '../shared/errors.js';
import { startGuiServer } from '../gui/server.js';

function openBrowser(url: string): void {
  const command = process.platform === 'win32' ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => undefined);
  child.unref();
}

export async function runGui(options: { port?: number; open?: boolean } = {}): Promise<void> {
  const port = options.port ?? 4173;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new AppError('invalid_script', '--port must be an integer between 0 and 65535.');
  }
  const running = await startGuiServer({ rootDir: process.cwd(), port });
  console.log(`nj-reels local GUI: ${running.url}`);
  console.log('Loopback only. No cloud rendering, accounts, or analytics.');
  if (options.open) openBrowser(running.url);
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void running.close().then(() => {
      process.exitCode = 0;
    });
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}
