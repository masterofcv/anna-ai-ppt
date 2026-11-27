import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const runtimePackage = 'anna-app-runtime-local@0.2.0a39';
const mode = process.argv[2] ?? 'off';
const portInput = process.argv[3];
const port = portInput === undefined ? 5180 : Number(portInput);
if (!['prepare', 'off', 'mock', 'real'].includes(mode) || process.argv.length > 4
  || (mode === 'prepare' && portInput !== undefined)
  || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Supported modes: prepare, off, mock, real. Port must be an integer from 1 to 65535.');
}
const env = {
  ...process.env,
  UV_CACHE_DIR: resolve(root, '.uv-cache'),
  UV_TOOL_DIR: resolve(root, '.uv-tools'),
  UV_TOOL_BIN_DIR: resolve(root, '.uv-bin'),
  UV_PYTHON_DOWNLOADS: 'never',
};

function run(command, args) {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) accept();
      else reject(new Error(`${command} stopped (${signal ?? code}).`));
    });
  });
}

try {
  console.log(`Preparing ${runtimePackage}; uv state stays inside the project.`);
  // Prewarm separately: the CLI's eight-second bridge deadline is too short for a first download.
  // This command installs local tooling only; it does not start an App or contact Anna services.
  await run('uvx', ['--from', runtimePackage, 'python', '-c', "from importlib.metadata import version; print('Anna local runtime: ' + version('anna-app-runtime-local'))"]);
  if (mode !== 'prepare') {
    const cli = fileURLToPath(import.meta.resolve('@anna-ai/cli'));
    const options = mode === 'real' ? ['--bundle', '.real-bundle']
      : mode === 'mock' ? ['--mock-llm', 'fixtures/ppt-mock.jsonl', '--bundle', '.mock-bundle'] : ['--no-llm'];
    await run(process.execPath, [cli, 'dev', '--slug', 'ai-ppt', ...options, '--storage', 'legacy', '--port', String(port)]);
  }
} catch (error) {
  console.error('Local harness preparation did not complete:', error.message);
  process.exitCode = 1;
}
