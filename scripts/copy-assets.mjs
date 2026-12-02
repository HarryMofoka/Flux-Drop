import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const srcRendererDir = path.join(rootDir, 'src', 'renderer');
const distRendererDir = path.join(rootDir, 'dist', 'renderer');

fs.mkdirSync(distRendererDir, { recursive: true });

for (const fileName of ['index.html', 'styles.css']) {
    const source = path.join(srcRendererDir, fileName);
    const destination = path.join(distRendererDir, fileName);
    fs.copyFileSync(source, destination);
}
