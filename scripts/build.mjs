import { mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = ['index.html', 'app.js', 'core.js', 'styles.css', 'sample.tsv', 'assets/bamboo-background.png', 'assets/bamboo-machine.png', 'assets/bamboo-lever.png'];
for (const file of files) {
  const output = path.join(root, 'public', file);
  await mkdir(path.dirname(output), { recursive: true });
  await copyFile(path.join(root, file), output);
}
console.log(`Built ${files.length} public files. Reports, tests, and personal data are excluded.`);
