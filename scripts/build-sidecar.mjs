import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const BIN_DIR = path.join(ROOT, 'src-tauri', 'binaries');

const TARGET_MAP = {
  'x86_64-pc-windows-msvc': { bunTarget: 'bun-windows-x64', ext: '.exe' },
  'aarch64-apple-darwin': { bunTarget: 'bun-darwin-arm64', ext: '' },
  'x86_64-apple-darwin': { bunTarget: 'bun-darwin-x64', ext: '' },
  'x86_64-unknown-linux-gnu': { bunTarget: 'bun-linux-x64', ext: '' },
  'aarch64-unknown-linux-gnu': { bunTarget: 'bun-linux-arm64', ext: '' },
};

const ALIAS_MAP = {
  windows: 'x86_64-pc-windows-msvc',
  win64: 'x86_64-pc-windows-msvc',
  'macos-arm64': 'aarch64-apple-darwin',
  'macos-x64': 'x86_64-apple-darwin',
  linux: 'x86_64-unknown-linux-gnu',
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'linux-arm64': 'aarch64-unknown-linux-gnu',
};

function detectHostTriple() {
  try {
    const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const match = out.match(/^host:\s*(.+)$/m);
    if (match && match[1]) {
      return match[1].trim();
    }
  } catch {
    // Fall back to Node process platform/arch detection
  }

  if (process.platform === 'win32') return 'x86_64-pc-windows-msvc';
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  }
  return process.arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu';
}

function resolveTargetTriple() {
  const idx = process.argv.indexOf('--target');
  const cliArg = idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1].trim() : '';
  const envTarget = process.env.TAURI_ENV_TARGET_TRIPLE ? process.env.TAURI_ENV_TARGET_TRIPLE.trim() : '';
  const raw = cliArg || envTarget || 'auto';
  if (!raw || raw === 'auto') return detectHostTriple();
  return ALIAS_MAP[raw] || raw;
}

function resolveBunCommand() {
  for (const candidate of ['bun', 'bun.exe']) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      return { cmd: candidate, prefixArgs: [] };
    } catch {
      // keep probing
    }
  }
  return { cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', prefixArgs: ['--yes', 'bun'] };
}

function main() {
  const triple = resolveTargetTriple();
  const cfg = TARGET_MAP[triple];
  if (!cfg) {
    console.error(`Unsupported sidecar target triple: ${triple}`);
    console.error(`Supported targets: ${Object.keys(TARGET_MAP).join(', ')}`);
    process.exit(1);
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const outfile = path.join(BIN_DIR, `serverhub-backend-${triple}${cfg.ext}`);
  const { cmd, prefixArgs } = resolveBunCommand();

  const args = [
    ...prefixArgs,
    'build',
    'server.ts',
    '--compile',
    `--target=${cfg.bunTarget}`,
    '--external',
    'vite',
    '--minify',
    '--outfile',
    outfile,
  ];

  console.log(`Building ServerHub sidecar (${triple} / ${cfg.bunTarget}) -> ${path.relative(ROOT, outfile)}`);
  execFileSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
    env: { ...process.env, NODE_ENV: 'production' },
  });

  if (!fs.existsSync(outfile)) {
    throw new Error(`Expected sidecar binary was not created: ${outfile}`);
  }
  if (process.platform !== 'win32' && !cfg.ext) {
    fs.chmodSync(outfile, 0o755);
  }

  const sizeMb = (fs.statSync(outfile).size / (1024 * 1024)).toFixed(1);
  console.log(`Sidecar ready: ${path.relative(ROOT, outfile)} (${sizeMb} MB)`);
}

main();
