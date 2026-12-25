import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const output = resolve('out/failure-test');
const cli = resolve('dist/cli/main.js');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

const server = createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end('<!doctype html><html><body><div id="present">Present</div></body></html>');
});
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const address = server.address();
assert.ok(address && typeof address === 'object');
const url = `http://127.0.0.1:${address.port}/`;
const scriptPath = join(output, 'capture.json');
await writeFile(scriptPath, JSON.stringify({
  url,
  viewport: { width: 360, height: 640, deviceScaleFactor: 1 },
  fps: 30,
  steps: [{ id: 'hold', wait: 100 }],
  stills: {
    slides: [
      { id: 'present', atStep: 'hold', selector: '#present' },
      { id: 'missing', atStep: 'hold', selector: '#missing' },
    ],
  },
}, null, 2));

function runCli() {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [cli, 'capture', '--script', scriptPath, '--profile', 'instagram-carousel', '--out', output], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      rejectRun(new Error('Failure-path CLI test timed out.'));
    }, 90_000);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      clearTimeout(timer);
      rejectRun(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolveRun({ code, stdout, stderr });
    });
  });
}

try {
  const first = await runCli();
  assert.notEqual(first.code, 0, `Expected capture to fail: ${first.stdout}\n${first.stderr}`);
  const reportPath = join(output, 'capture-report.json');
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(report.status, 'partial');
  assert.equal(report.error.code, 'missing_selector');
  assert.equal(report.error.stepId, 'hold');
  assert.ok(report.preservedFiles.some((file) => file.endsWith('slide-001.png')), 'The completed raw slide must be preserved.');
  const manifestPath = join(output, 'manifest.json');
  try {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    assert.notEqual(manifest.status, 'completed');
  } catch (error) {
    assert.equal(error.code, 'ENOENT');
  }

  const before = await readFile(reportPath, 'utf8');
  const second = await runCli();
  assert.notEqual(second.code, 0, 'An existing failed output must be protected without --overwrite.');
  assert.equal(await readFile(reportPath, 'utf8'), before, 'Output protection must not rewrite the prior failure report.');
  console.log('Failure-path test passed: partial report, preserved raw slide, and existing-output protection.');
  console.log(`Diagnostics: ${output}`);
} finally {
  await new Promise((resolveClose) => server.close(resolveClose));
}
