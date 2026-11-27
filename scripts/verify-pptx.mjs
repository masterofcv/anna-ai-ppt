import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createExample, editSlide, setOrientation } from '../src/model/deck.ts';
import { createPptx } from '../src/export/pptx.ts';
import { EXAMPLE_IMAGE } from '../src/assets/example-image.ts';

const destination = new URL('../artifacts/', import.meta.url);
mkdirSync(destination, { recursive: true });
const wide = createExample();
const edited = editSlide(wide, wide.slides[1].id, { title: '只修改第二页：中文可编辑验证', body: ['事实与数字：2026 年，预算 12.5 万元。', '请在 PowerPoint 或 WPS 中选中文字并修改。'] });
const cases = [
  ['two-page-landscape.pptx', wide],
  ['two-page-portrait.pptx', setOrientation(wide, 'portrait')],
  ['two-page-edited.pptx', edited],
];
const specs = [];
for (const [filename, deck] of cases) {
  const blob = await createPptx(deck, EXAMPLE_IMAGE);
  const path = fileURLToPath(new URL(filename, destination));
  writeFileSync(path, Buffer.from(await blob.arrayBuffer()));
  specs.push({ path, deck });
}
const checked = spawnSync(process.env.ANNA_PPT_PYTHON || 'python', ['-X', 'utf8', fileURLToPath(new URL('./check-pptx.py', import.meta.url))], {
  input: JSON.stringify(specs), encoding: 'utf8', timeout: 30_000,
});
if (checked.error) throw checked.error;
if (checked.status !== 0) throw new Error(checked.stderr || checked.stdout || 'PPTX verification failed');
JSON.parse(checked.stdout);
writeFileSync(new URL('verification.json', destination), checked.stdout);
process.stdout.write(checked.stdout);
console.log('结构检查不代表办公软件验收通过；仍需实际打开并编辑后保存。');
