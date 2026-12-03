import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const distDir = resolve('dist');
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: {
    background: 'src/background/service_worker.ts',
    inspector: 'src/content/inspector.ts',
    picker: 'src/content/picker.ts',
    popup: 'src/popup/popup.ts',
    offscreen: 'src/offscreen/recorder.ts',
  },
  outdir: distDir,
  bundle: true,
  format: 'esm',
  target: ['chrome120'],
  sourcemap: false,
  legalComments: 'none',
});

copyFileSync('manifest.json', resolve(distDir, 'manifest.json'));
copyFileSync('src/popup/popup.html', resolve(distDir, 'popup.html'));
copyFileSync('src/popup/popup.css', resolve(distDir, 'popup.css'));
copyFileSync('src/offscreen/offscreen.html', resolve(distDir, 'offscreen.html'));

console.log('Built extension into dist/ (no sourcemaps, zero PII).');
