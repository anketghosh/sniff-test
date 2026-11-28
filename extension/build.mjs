// Builds the Chrome extension into extension/dist (load it unpacked from there).
//   node extension/build.mjs          build once
//   node extension/build.mjs --zip    build, then write extension/sniff-test-<version>.zip for the Chrome Web Store
//
// Bundles with esbuild and compiles the panel's CSS with the Tailwind CLI. The analysis engine and
// report components come straight from the website's src/, so both always score reviews the same way.

import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const here = import.meta.dirname;
const root = path.resolve(here, '..');
const dist = path.join(here, 'dist');
const manifest = JSON.parse(readFileSync(path.join(here, 'manifest.json'), 'utf8'));

// Build settings: environment variables, or extension/.env (see extension/.env.example).
const fileEnv = existsSync(path.join(here, '.env'))
  ? Object.fromEntries(
      readFileSync(path.join(here, '.env'), 'utf8')
        .split(/\r?\n/)
        .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/))
        .filter(Boolean)
        .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
    )
  : {};
const setting = (name, fallback = '') => process.env[name] ?? fileEnv[name] ?? fallback;
const config = {
  apiUrl: setting('SNIFF_API_URL', 'https://sniff-test-nine.vercel.app').replace(/\/$/, ''),
  supabaseUrl: setting('SNIFF_SUPABASE_URL').replace(/\/$/, ''),
  supabaseAnonKey: setting('SNIFF_SUPABASE_ANON_KEY'),
  devAuth: setting('SNIFF_DEV_AUTH') === '1',
};
if (!config.devAuth && !(config.supabaseUrl && config.supabaseAnonKey))
  console.warn('! SNIFF_SUPABASE_URL / SNIFF_SUPABASE_ANON_KEY are not set: sign-in won’t work in this build.');
if (config.devAuth) console.warn('! Dev sign-in build (SNIFF_DEV_AUTH=1): only works against a local dev server. Never publish it.');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: {
    background: path.join(here, 'src/background.ts'),
    reader: path.join(here, 'src/reader.ts'),
    panel: path.join(here, 'src/panel/main.tsx'),
  },
  outdir: dist,
  bundle: true,
  format: 'iife',
  target: 'chrome116',
  minify: true,
  jsx: 'automatic',
  tsconfig: path.join(root, 'tsconfig.json'), // for the @/ path alias
  define: { 'process.env.NODE_ENV': '"production"', __SNIFF_CONFIG__: JSON.stringify(config) },
  legalComments: 'eof',
  logLevel: 'warning',
  logOverride: { 'unsupported-directive': 'silent' }, // 'use client' in the shared components
});

const tailwind = path.join(path.dirname(createRequire(import.meta.url).resolve('@tailwindcss/cli/package.json')), 'dist/index.mjs');
execFileSync(process.execPath, [tailwind, '-i', path.join(here, 'src/panel/panel.css'), '-o', path.join(dist, 'panel.css'), '--minify'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
});

cpSync(path.join(here, 'manifest.json'), path.join(dist, 'manifest.json'));
cpSync(path.join(here, 'src/panel/panel.html'), path.join(dist, 'panel.html'));
cpSync(path.join(here, 'fonts'), path.join(dist, 'fonts'), { recursive: true });
cpSync(path.join(here, 'icons'), path.join(dist, 'icons'), { recursive: true });

const files = listFiles(dist);
const size = files.reduce((s, f) => s + statSync(path.join(dist, f)).size, 0);
console.log(`Built Sniff Test ${manifest.version}: ${files.length} files, ${(size / 1024).toFixed(0)} KB in extension/dist`);

if (process.argv.includes('--zip')) {
  const out = path.join(here, `sniff-test-${manifest.version}.zip`);
  writeFileSync(out, zip(files.map((f) => ({ name: f, data: readFileSync(path.join(dist, f)) }))));
  console.log(`Wrote ${path.relative(root, out)}`);
}

function listFiles(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

// Minimal ZIP writer (deflate, no extra fields), enough for the Chrome Web Store upload.
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const header = (sig, extra) => {
      const b = Buffer.alloc(extra ? 46 : 30);
      b.writeUInt32LE(sig, 0);
      let o = 4;
      if (extra) {
        b.writeUInt16LE(20, o); // version made by
        o += 2;
      }
      b.writeUInt16LE(20, o); // version needed
      b.writeUInt16LE(0x0800, o + 2); // UTF-8 names
      b.writeUInt16LE(8, o + 4); // deflate
      b.writeUInt32LE(0x00210000, o + 6); // 1980-01-01 00:00 (fixed, so builds are reproducible)
      b.writeUInt32LE(crc, o + 10);
      b.writeUInt32LE(packed.length, o + 14);
      b.writeUInt32LE(data.length, o + 18);
      b.writeUInt16LE(nameBuf.length, o + 22);
      if (extra) b.writeUInt32LE(offset, 42); // local header offset (comment/disk/attrs stay 0)
      return b;
    };
    const local = Buffer.concat([header(0x04034b50, false), nameBuf, packed]);
    centrals.push(Buffer.concat([header(0x02014b50, true), nameBuf]));
    locals.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}
