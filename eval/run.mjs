#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const args = new Set(process.argv.slice(2));
const runBuild = args.has('--build');
const requireServer = args.has('--require-server') || process.env.EVAL_REQUIRE_SERVER === '1';

function step(label, fn) {
  const t0 = Date.now();
  process.stdout.write(`\n▸ ${label}\n`);
  fn();
  console.log(`  ✓ ${label} (${Date.now() - t0}ms)`);
}

function listFiles(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
}

try {
  step('Node syntax check (backend .mjs)', () => {
    const files = [
      path.join(ROOT, 'server.mjs'),
      path.join(ROOT, 'db.mjs'),
      ...listFiles(path.join(ROOT, 'db'), '.mjs'),
      ...listFiles(path.join(ROOT, 'server'), '.mjs'),
      ...listFiles(path.join(ROOT, 'server/routes'), '.mjs'),
      ...listFiles(path.join(ROOT, 'server/utils'), '.mjs'),
    ];
    execFileSync(process.execPath, ['--check', ...files], { cwd: ROOT, stdio: 'inherit' });
  });

  step('Python syntax check (*.py)', () => {
    const pyFiles = listFiles(ROOT, '.py');
    if (pyFiles.length) {
      execFileSync('python3', ['-m', 'py_compile', ...pyFiles], { cwd: ROOT, stdio: 'inherit' });
    }
  });

  if (runBuild) {
    step('Production Vite build', () => {
      execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    });
  }

  step('Meridian eval suites (node --test)', () => {
    const suites = listFiles(path.join(ROOT, 'eval'), '.test.mjs').sort();
    execFileSync(process.execPath, ['--test', '--test-reporter=spec', ...suites], {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, EVAL_REQUIRE_SERVER: requireServer ? '1' : '0' },
    });
  });

  console.log('\n✅ All Meridian eval checks passed.\n');
} catch {
  console.error('\n❌ Meridian eval failed.\n');
  process.exit(1);
}
