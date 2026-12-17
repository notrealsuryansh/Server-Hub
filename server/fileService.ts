import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FileEntry } from '../src/shared/types';

export const WORKSPACE_ROOT = process.env.SERVERHUB_WORKSPACE_ROOT
  ? path.resolve(process.env.SERVERHUB_WORKSPACE_ROOT)
  : process.env.SERVERHUB_SIDECAR === '1'
    ? os.homedir()
    : path.resolve(process.cwd());

export function resolveSafeWorkspacePath(inputPath?: string): string {
  const target = !inputPath || inputPath === '.' ? WORKSPACE_ROOT : path.resolve(WORKSPACE_ROOT, inputPath);
  if (target !== WORKSPACE_ROOT && !target.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Access denied: path escapes workspace boundary.');
  }
  return target;
}

function formatPermissions(mode: number): string {
  const perms = ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'];
  const owner = perms[(mode >> 6) & 7];
  const group = perms[(mode >> 3) & 7];
  const other = perms[mode & 7];
  return `${owner}${group}${other}`;
}

export function listWorkspaceDirectory(relativeOrAbsPath?: string): {
  currentRelative: string;
  entries: FileEntry[];
} {
  const targetDir = resolveSafeWorkspacePath(relativeOrAbsPath);
  const stat = fs.statSync(targetDir);
  if (!stat.isDirectory()) {
    throw new Error('Target path is not a directory.');
  }

  const dirents = fs.readdirSync(targetDir, { withFileTypes: true });
  const entries: FileEntry[] = [];

  for (const d of dirents) {
    if (d.name === 'node_modules' || d.name === '.git') continue;
    const fullPath = path.join(targetDir, d.name);
    try {
      const s = fs.statSync(fullPath);
      const rel = path.relative(WORKSPACE_ROOT, fullPath) || '.';
      entries.push({
        name: d.name,
        path: fullPath,
        relativePath: rel,
        isDir: d.isDirectory(),
        size: d.isDirectory() ? 0 : s.size,
        modifiedAt: s.mtime.toISOString(),
        permissions: formatPermissions(s.mode),
        extension: d.isDirectory() ? '' : path.extname(d.name).replace(/^\./, '').toLowerCase(),
      });
    } catch {
      // skip unreadable entry
    }
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const currentRelative = path.relative(WORKSPACE_ROOT, targetDir) || '.';
  return { currentRelative, entries };
}

export function readWorkspaceFile(relativePath: string): {
  relativePath: string;
  name: string;
  size: number;
  modifiedAt: string;
  content: string;
  isBinary: boolean;
} {
  const fullPath = resolveSafeWorkspacePath(relativePath);
  const stat = fs.statSync(fullPath);
  if (stat.isDirectory()) {
    throw new Error('Cannot preview a directory as text.');
  }
  const maxBytes = 512 * 1024;
  const fd = fs.openSync(fullPath, 'r');
  try {
    const length = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, 0);
    const hasNull = buffer.includes(0);
    return {
      relativePath: path.relative(WORKSPACE_ROOT, fullPath),
      name: path.basename(fullPath),
      size: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      content: hasNull ? '' : buffer.toString('utf8'),
      isBinary: hasNull,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function writeWorkspaceFile(relativePath: string, content: string): void {
  const fullPath = resolveSafeWorkspacePath(relativePath);
  const parent = path.dirname(fullPath);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  fs.writeFileSync(fullPath, content, 'utf8');
}

export function createWorkspaceDirectory(relativePath: string): void {
  const fullPath = resolveSafeWorkspacePath(relativePath);
  fs.mkdirSync(fullPath, { recursive: true });
}
