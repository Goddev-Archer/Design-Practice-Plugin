import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const targetArg = args.find((a) => a.startsWith('--target='))?.split('=')[1] ?? 'chromium';
const outDirOverride = args.find((a) => a.startsWith('--outdir='))?.split('=')[1];

const targets =
  targetArg === 'all'
    ? ['chromium', 'firefox']
    : targetArg === 'chromium' || targetArg === 'firefox'
      ? [targetArg]
      : null;

if (!targets) {
  console.error(`Unknown target '${targetArg}'. Expected chromium, firefox, or all.`);
  process.exit(1);
}

const CHROMIUM_ONLY_PERMISSIONS = new Set(['debugger', 'offscreen']);

function buildManifest(target) {
  const base = JSON.parse(readFileSync('manifest.json', 'utf8'));
  if (target === 'chromium') {
    return base;
  }

  // Firefox MV3 uses event page scripts and gecko browser_specific_settings
  const firefoxManifest = {
    ...base,
    permissions: Array.isArray(base.permissions)
      ? base.permissions.filter((p) => !CHROMIUM_ONLY_PERMISSIONS.has(p))
      : [],
    background: {
      scripts: ['background.js'],
      type: 'module',
    },
    browser_specific_settings: {
      gecko: {
        id: 'design-practice-inspector@goddev-archer.dev',
        strict_min_version: '140.0',
        data_collection_permissions: {
          required: ['none'],
        },
      },
      gecko_android: {
        strict_min_version: '142.0',
      },
    },
  };
  return firefoxManifest;
}

async function buildTarget(target) {
  const defaultOutDir = target === 'chromium' ? 'dist' : 'dist-firefox';
  const distDir = resolve(outDirOverride && targets.length === 1 ? outDirOverride : defaultOutDir);

  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });

  const entryPoints = {
    background: 'src/background/service_worker.ts',
    inspector: 'src/content/inspector.ts',
    picker: 'src/content/picker.ts',
    popup: 'src/popup/popup.ts',
    ...(target === 'chromium' ? { offscreen: 'src/offscreen/recorder.ts' } : {}),
  };

  await esbuild.build({
    entryPoints,
    outdir: distDir,
    bundle: true,
    format: 'esm',
    target: target === 'chromium' ? ['chrome120'] : ['firefox140'],
    define: {
      __TARGET_FIREFOX__: JSON.stringify(target === 'firefox'),
    },
    minifySyntax: true,
    sourcemap: false,
    legalComments: 'none',
  });

  const manifest = buildManifest(target);
  writeFileSync(resolve(distDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  copyFileSync('src/popup/popup.html', resolve(distDir, 'popup.html'));
  copyFileSync('src/popup/popup.css', resolve(distDir, 'popup.css'));
  if (target === 'chromium') {
    copyFileSync('src/offscreen/offscreen.html', resolve(distDir, 'offscreen.html'));
  }

  const distIconsDir = resolve(distDir, 'icons');
  mkdirSync(distIconsDir, { recursive: true });
  for (const size of ['16', '32', '48', '128']) {
    copyFileSync(`icons/icon${size}.png`, resolve(distIconsDir, `icon${size}.png`));
  }

  console.log(`Built ${target} extension into ${defaultOutDir}/ (no sourcemaps, zero PII).`);
}

for (const target of targets) {
  await buildTarget(target);
}
