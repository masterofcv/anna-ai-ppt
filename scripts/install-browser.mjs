import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = fileURLToPath(import.meta.resolve('@playwright/test/cli'));
const child = spawn(process.execPath, [cli, 'install', 'chromium', '--only-shell', '--no-progress', '--no-remove'], {
  cwd: root,
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: resolve(root, '.playwright-browsers') },
  stdio: 'inherit',
});
child.once('error', error => { console.error(error.message); process.exitCode = 1; });
child.once('exit', code => { process.exitCode = code ?? 1; });
