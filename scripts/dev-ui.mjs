import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const project = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const manifestPath = fileURLToPath(import.meta.resolve('vite/package.json'));
const installed = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (installed.version !== project.devDependencies.vite) {
  console.error(`Vite ${installed.version} does not match the reviewed patch ${project.devDependencies.vite}. Run npm install before starting the development server.`);
  process.exitCode = 1;
} else {
  const child = spawn(process.execPath, [resolve(dirname(manifestPath), installed.bin.vite), '--host', '127.0.0.1'], { cwd: root, stdio: 'inherit' });
  child.once('error', error => { console.error(error.message); process.exitCode = 1; });
  child.once('exit', code => { process.exitCode = code ?? 1; });
}
