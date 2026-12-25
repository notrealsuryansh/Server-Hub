import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  GitBlameLine,
  GitBranch,
  GitCommit,
  GitFileChange,
  GitRemote,
  GitRepoSummary,
  GitStashEntry,
  GitStatusResult,
  GitTag,
  GitWorktree,
  ManagedServer,
} from '../src/shared/types';
import { resolveSafeWorkspacePath, WORKSPACE_ROOT } from './fileService';

const execFileAsync = promisify(execFile);

const MAX_GIT_BUFFER = 6 * 1024 * 1024;
const DEFAULT_GIT_TIMEOUT = 15000;

function assertSafeRepoPath(repoPath: string): string {
  const rel = (repoPath || '.').trim() || '.';
  const abs = resolveSafeWorkspacePath(rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw new Error(`Repository directory does not exist inside workspace: ${rel}`);
  }
  return abs;
}

function toWorkspaceRelative(absPath: string): string {
  const rel = path.relative(WORKSPACE_ROOT, absPath);
  return rel === '' ? '.' : rel.replace(/\\/g, '/');
}

function assertSafeGitRef(name: string, label = 'ref'): string {
  const val = name.trim();
  if (!val) throw new Error(`${label} cannot be empty.`);
  if (
    val.startsWith('-') ||
    val.includes('..') ||
    val.includes('@{') ||
    val.includes('\\') ||
    /[\s~^:?*\[\x00-\x1f]/.test(val)
  ) {
    throw new Error(`Invalid ${label} name: "${val}"`);
  }
  return val;
}

function assertSafeRelFile(filePath: string): string {
  const val = filePath.trim();
  if (!val || val.startsWith('-') || val.includes('\0')) {
    throw new Error(`Invalid file path: "${val}"`);
  }
  const normalized = val.replace(/\\/g, '/');
  if (normalized.startsWith('/') || normalized.split('/').includes('..')) {
    throw new Error(`Path escapes repository boundary: "${val}"`);
  }
  return normalized;
}

function assertSafeCloneUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error('Valid Git clone URL is required.');
  }
  const isHttps = /^https?:\/\/[a-zA-Z0-9._-]+(:\d+)?\/.+/.test(trimmed);
  const isSsh = /^ssh:\/\/[a-zA-Z0-9._@-]+(:\d+)?\/.+/.test(trimmed);
  const isScpSsh = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+:.+/.test(trimmed);
  if (!isHttps && !isSsh && !isScpSsh) {
    throw new Error('Only HTTPS, HTTP, SSH, or git@host:repo clone URLs are permitted.');
  }
  return trimmed;
}

async function runGit(
  args: string[],
  cwd: string,
  timeout = DEFAULT_GIT_TIMEOUT
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    timeout,
    maxBuffer: MAX_GIT_BUFFER,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  return { stdout: stdout ?? '', stderr: stderr ?? '' };
}

export async function isGitAvailable(): Promise<boolean> {
  try {
    await execFileAsync('git', ['--version'], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

export async function getRepoHeadQuick(cwdRel: string): Promise<{
  isRepo: boolean;
  repoPath: string | null;
  branch: string | null;
  commitHash: string | null;
  shortHash: string | null;
}> {
  try {
    const abs = resolveSafeWorkspacePath(cwdRel || '.');
    if (!fs.existsSync(abs)) {
      return { isRepo: false, repoPath: null, branch: null, commitHash: null, shortHash: null };
    }
    const { stdout: topLevel } = await runGit(['rev-parse', '--show-toplevel'], abs, 2000);
    const repoAbs = topLevel.trim();
    const { stdout: branchOut } = await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], repoAbs, 2000);
    let commitHash: string | null = null;
    let shortHash: string | null = null;
    try {
      const { stdout: shaOut } = await runGit(['rev-parse', 'HEAD'], repoAbs, 2000);
      commitHash = shaOut.trim();
      shortHash = commitHash.slice(0, 7);
    } catch {
      commitHash = null;
      shortHash = null;
    }
    return {
      isRepo: true,
      repoPath: toWorkspaceRelative(repoAbs),
      branch: branchOut.trim() || 'HEAD',
      commitHash,
      shortHash,
    };
  } catch {
    return { isRepo: false, repoPath: null, branch: null, commitHash: null, shortHash: null };
  }
}

export async function discoverGitRepos(servers: ManagedServer[] = []): Promise<GitRepoSummary[]> {
  const foundPaths = new Set<string>();
  const skipDirs = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.venv', 'venv', 'target', 'data']);

  const scan = (dirAbs: string, depth: number) => {
    if (depth > 3) return;
    if (fs.existsSync(path.join(dirAbs, '.git'))) {
      foundPaths.add(dirAbs);
    }
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (skipDirs.has(ent.name) || ent.name.startsWith('.')) continue;
      scan(path.join(dirAbs, ent.name), depth + 1);
    }
  };

  scan(WORKSPACE_ROOT, 0);

  // Also scan every added server cwd for .git repos (exact dir, parent repo via show-toplevel, and nested subdirs)
  for (const srv of servers) {
    try {
      const abs = resolveSafeWorkspacePath(srv.cwd || '.');
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) continue;
      scan(abs, 1);
      try {
        const { stdout: topLevel } = await runGit(['rev-parse', '--show-toplevel'], abs, 2000);
        const repoAbs = path.resolve(topLevel.trim());
        const relToRoot = path.relative(WORKSPACE_ROOT, repoAbs);
        if (
          repoAbs &&
          !relToRoot.startsWith('..') &&
          !path.isAbsolute(relToRoot) &&
          fs.existsSync(path.join(repoAbs, '.git'))
        ) {
          foundPaths.add(repoAbs);
        }
      } catch {
        // Server path is not inside a git repo — ignore
      }
    } catch {
      // ignore out-of-workspace server cwd
    }
  }

  const summaries: GitRepoSummary[] = [];
  for (const abs of foundPaths) {
    try {
      const rel = toWorkspaceRelative(abs);
      const status = await getRepoStatus(rel);
      const remotes = await listGitRemotes(rel);
      const linkedServerIds = servers
        .filter((s) => {
          const scwd = (s.cwd || '.').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '') || '.';
          if (rel === '.') return true;
          if (scwd === '.') return false;
          return scwd === rel || scwd.startsWith(`${rel}/`) || rel.startsWith(`${scwd}/`);
        })
        .map((s) => s.id);

      summaries.push({
        relativePath: rel,
        name: rel === '.' ? path.basename(WORKSPACE_ROOT) || 'Workspace Root' : path.basename(abs),
        branch: status.branch,
        commitHash: status.commitHash,
        shortHash: status.shortHash,
        dirtyCount: status.changes.length,
        ahead: status.ahead,
        behind: status.behind,
        remoteUrl: remotes[0]?.fetchUrl || null,
        linkedServerIds,
      });
    } catch {
      // skip invalid git dir
    }
  }

  return summaries.sort((a, b) => (a.relativePath === '.' ? -1 : b.relativePath === '.' ? 1 : a.relativePath.localeCompare(b.relativePath)));
}

export async function cloneGitRepo(url: string, targetDirRel: string): Promise<{ repoPath: string; stdout: string }> {
  const safeUrl = assertSafeCloneUrl(url);
  const rel = targetDirRel.trim();
  if (!rel || rel === '.') {
    throw new Error('Please specify a subfolder name inside the workspace to clone into.');
  }
  const absTarget = resolveSafeWorkspacePath(rel);
  if (fs.existsSync(absTarget)) {
    throw new Error(`Target directory already exists: ${rel}`);
  }
  const parent = path.dirname(absTarget);
  fs.mkdirSync(parent, { recursive: true });
  const { stdout, stderr } = await execFileAsync(
    'git',
    ['clone', '--', safeUrl, absTarget],
    { cwd: WORKSPACE_ROOT, timeout: 60000, maxBuffer: MAX_GIT_BUFFER, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }
  );
  return { repoPath: toWorkspaceRelative(absTarget), stdout: stdout || stderr };
}

export async function initGitRepo(targetDirRel: string, defaultBranch = 'main'): Promise<{ repoPath: string }> {
  const rel = (targetDirRel || '.').trim() || '.';
  const abs = resolveSafeWorkspacePath(rel);
  if (!fs.existsSync(abs)) {
    fs.mkdirSync(abs, { recursive: true });
  }
  const safeBranch = assertSafeGitRef(defaultBranch || 'main', 'branch');
  await runGit(['init', '-b', safeBranch], abs);
  return { repoPath: toWorkspaceRelative(abs) };
}

export async function getRepoStatus(repoPath: string): Promise<GitStatusResult> {
  const abs = assertSafeRepoPath(repoPath);
  const { stdout } = await runGit(['status', '--porcelain=v1', '-b'], abs);
  const lines = stdout.split(/\r?\n/).filter((l) => l.length > 0);

  let branch = 'HEAD';
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;

  const first = lines[0] || '';
  let fileLines = lines;
  if (first.startsWith('## ')) {
    fileLines = lines.slice(1);
    const header = first.slice(3);
    if (header.startsWith('No commits yet on ')) {
      branch = header.replace('No commits yet on ', '').trim();
    } else {
      const [branchPart, trackPart] = header.split('...');
      branch = branchPart.trim();
      if (trackPart) {
        const bracketMatch = trackPart.match(/^([^\s]+)(?:\s+\[(.+)\])?/);
        if (bracketMatch) {
          upstream = bracketMatch[1];
          const stats = bracketMatch[2] || '';
          const aheadMatch = stats.match(/ahead (\d+)/);
          const behindMatch = stats.match(/behind (\d+)/);
          if (aheadMatch) ahead = Number(aheadMatch[1]);
          if (behindMatch) behind = Number(behindMatch[1]);
        }
      }
    }
  }

  let commitHash = '';
  let shortHash = 'unborn';
  let commitMessage = 'No commits yet';
  try {
    const { stdout: logOut } = await runGit(['log', '-1', '--format=%H%x1f%h%x1f%s'], abs);
    const parts = logOut.trim().split('\x1f');
    if (parts[0]) {
      commitHash = parts[0];
      shortHash = parts[1] || commitHash.slice(0, 7);
      commitMessage = parts[2] || '';
    }
  } catch {
    // unborn HEAD
  }

  const changes: GitFileChange[] = [];
  for (const line of fileLines) {
    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    let filePath = line.slice(3).trim();
    if (filePath.includes(' -> ')) {
      filePath = filePath.split(' -> ').pop() || filePath;
    }
    filePath = filePath.replace(/^"|"$/g, '');
    const untracked = x === '?' && y === '?';
    const conflicted =
      x === 'U' ||
      y === 'U' ||
      (x === 'A' && y === 'A') ||
      (x === 'D' && y === 'D');
    const staged = !untracked && x !== ' ';
    const unstaged = !untracked && y !== ' ';
    changes.push({
      path: filePath,
      indexStatus: x,
      worktreeStatus: y,
      staged,
      unstaged,
      untracked,
      conflicted,
    });
  }

  return {
    repoPath: toWorkspaceRelative(abs),
    branch,
    upstream,
    ahead,
    behind,
    commitHash,
    shortHash,
    commitMessage,
    changes,
    stagedCount: changes.filter((c) => c.staged).length,
    unstagedCount: changes.filter((c) => c.unstaged).length,
    untrackedCount: changes.filter((c) => c.untracked).length,
    conflictedCount: changes.filter((c) => c.conflicted).length,
  };
}

export async function stageGitFiles(repoPath: string, files: string[], all = false) {
  const abs = assertSafeRepoPath(repoPath);
  if (all) {
    await runGit(['add', '-A'], abs);
    return;
  }
  const safeFiles = files.map(assertSafeRelFile);
  if (safeFiles.length === 0) return;
  await runGit(['add', '--', ...safeFiles], abs);
}

export async function unstageGitFiles(repoPath: string, files: string[], all = false) {
  const abs = assertSafeRepoPath(repoPath);
  if (all) {
    try {
      await runGit(['reset', 'HEAD'], abs);
    } catch {
      await runGit(['rm', '-r', '--cached', '--', '.'], abs);
    }
    return;
  }
  const safeFiles = files.map(assertSafeRelFile);
  if (safeFiles.length === 0) return;
  await runGit(['reset', 'HEAD', '--', ...safeFiles], abs);
}

export async function discardGitFileChanges(repoPath: string, filePath: string, untracked = false) {
  const abs = assertSafeRepoPath(repoPath);
  const safeFile = assertSafeRelFile(filePath);
  if (untracked) {
    await runGit(['clean', '-f', '--', safeFile], abs);
  } else {
    await runGit(['checkout', '--', safeFile], abs);
  }
}

export async function getGitDiff(
  repoPath: string,
  options: { filePath?: string; staged?: boolean; commitHash?: string } = {}
): Promise<string> {
  const abs = assertSafeRepoPath(repoPath);
  if (options.commitHash) {
    const ref = assertSafeGitRef(options.commitHash, 'commit');
    const args = ['show', '--patch', '--no-color', ref];
    if (options.filePath) args.push('--', assertSafeRelFile(options.filePath));
    const { stdout } = await runGit(args, abs);
    return stdout;
  }

  const args = ['diff', '--no-color'];
  if (options.staged) args.push('--cached');
  if (options.filePath) {
    const safeFile = assertSafeRelFile(options.filePath);
    // Check if untracked file so user still sees its content in diff viewer
    const full = path.resolve(abs, safeFile);
    if (!options.staged && fs.existsSync(full) && fs.statSync(full).isFile()) {
      const { stdout: trackedOut } = await runGit(['ls-files', '--', safeFile], abs);
      if (!trackedOut.trim()) {
        const text = fs.readFileSync(full, 'utf8').slice(0, 64000);
        const added = text
          .split(/\r?\n/)
          .map((l) => `+${l}`)
          .join('\n');
        return `diff --git a/${safeFile} b/${safeFile}\nnew file mode 100644\n--- /dev/null\n+++ b/${safeFile}\n@@ -0,0 +1,${text.split(/\r?\n/).length} @@\n${added}`;
      }
    }
    args.push('--', safeFile);
  }
  const { stdout } = await runGit(args, abs);
  return stdout;
}

function runBoundedPreCommit(command: string, cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const shellBin = isWin ? process.env.COMSPEC || 'cmd.exe' : '/bin/bash';
    const shellArgs = isWin ? ['/d', '/s', '/c', command] : ['-lc', command];
    const child = spawn(shellBin, shellArgs, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('Pre-commit hook command timed out (20s).'));
    }, 20000);
    child.stderr?.on('data', (c: Buffer) => {
      stderr += c.toString('utf8');
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Pre-commit command failed (${code}): ${stderr.slice(0, 240)}`));
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

export async function commitGitChanges(
  repoPath: string,
  options: {
    message: string;
    amend?: boolean;
    authorName?: string;
    authorEmail?: string;
    preCommitCommand?: string;
  }
): Promise<{ hash: string; summary: string }> {
  const abs = assertSafeRepoPath(repoPath);
  const message = options.message.trim();
  if (!message) throw new Error('Commit message is required.');

  if (options.preCommitCommand && options.preCommitCommand.trim()) {
    await runBoundedPreCommit(options.preCommitCommand.trim(), abs);
  }

  const args: string[] = [];
  if (options.authorName && options.authorEmail) {
    args.push('-c', `user.name=${options.authorName}`, '-c', `user.email=${options.authorEmail}`);
  }
  args.push('commit', '-m', message);
  if (options.amend) args.push('--amend');

  const { stdout } = await runGit(args, abs);
  const { stdout: shaOut } = await runGit(['rev-parse', '--short', 'HEAD'], abs);
  return { hash: shaOut.trim(), summary: stdout.trim() };
}

export async function generateAiCommitMessage(
  repoPath: string,
  ollamaUrl: string,
  ollamaModel: string
): Promise<{ source: 'ollama' | 'deterministic'; message: string; statsSummary: string }> {
  const abs = assertSafeRepoPath(repoPath);
  let diff = (await getGitDiff(repoPath, { staged: true })).trim();
  if (!diff) {
    diff = (await getGitDiff(repoPath, { staged: false })).trim();
  }
  const status = await getRepoStatus(repoPath);
  const files = status.changes.map((c) => c.path);
  const fileCount = files.length;

  let statText = `${fileCount} file(s) changed`;
  try {
    const { stdout: statOut } = await runGit(['diff', '--cached', '--stat'], abs);
    if (statOut.trim()) statText = statOut.trim();
    else {
      const { stdout: wtStat } = await runGit(['diff', '--stat'], abs);
      if (wtStat.trim()) statText = wtStat.trim();
    }
  } catch {
    // ignore
  }

  const deterministicMessage = (() => {
    if (fileCount === 0) return 'chore: sync repository state';
    const topDir = files[0].includes('/') ? files[0].split('/')[0] : 'workspace';
    const hasTests = files.some((f) => /test|spec/i.test(f));
    const hasFix = diff.toLowerCase().includes('fix') || diff.toLowerCase().includes('error');
    const prefix = hasTests ? 'test' : hasFix ? 'fix' : status.untrackedCount === fileCount ? 'feat' : 'chore';
    const fileLabel = fileCount === 1 ? path.basename(files[0]) : `${fileCount} files in ${topDir}`;
    return `${prefix}(${topDir}): update ${fileLabel}`;
  })();

  if (diff && ollamaUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${ollamaUrl.replace(/\/+$/, '')}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: ollamaModel || 'llama3.2',
          stream: false,
          prompt: `Write one concise Conventional Commit message (max 72 chars on subject line, no quotes or markdown) for this git diff:\n\n${diff.slice(0, 5000)}`,
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { response?: string };
        const clean = (data.response || '').trim().replace(/^["'`]+|["'`]+$/g, '');
        if (clean) {
          return { source: 'ollama', message: clean.split(/\r?\n/)[0].slice(0, 96), statsSummary: statText };
        }
      }
    } catch {
      // fallback cleanly to deterministic
    }
  }

  return { source: 'deterministic', message: deterministicMessage, statsSummary: statText };
}

export async function explainDiffWithAi(
  repoPath: string,
  filePath: string | undefined,
  ollamaUrl: string,
  ollamaModel: string
): Promise<{ source: 'ollama' | 'deterministic'; summary: string }> {
  const diff = await getGitDiff(repoPath, { filePath });
  const lines = diff.split(/\r?\n/);
  const additions = lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length;
  const deletions = lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).length;
  const hunks = lines.filter((l) => l.startsWith('@@')).length;

  const deterministic =
    !diff.trim()
      ? 'Working tree diff is empty for this selection.'
      : `Diff touches ${hunks || 1} hunk(s): +${additions} insertion(s), -${deletions} deletion(s). Review modified imports, state handlers, and error checks before committing.`;

  if (diff.trim() && ollamaUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(`${ollamaUrl.replace(/\/+$/, '')}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: ollamaModel || 'llama3.2',
          stream: false,
          prompt: `Briefly summarize what changed and any potential risks in 3 concise bullet points:\n\n${diff.slice(0, 6000)}`,
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { response?: string };
        if (data.response?.trim()) {
          return { source: 'ollama', summary: data.response.trim() };
        }
      }
    } catch {
      // fallback
    }
  }

  return { source: 'deterministic', summary: deterministic };
}

export async function listGitBranches(repoPath: string): Promise<GitBranch[]> {
  const abs = assertSafeRepoPath(repoPath);
  try {
    const { stdout } = await runGit(
      ['for-each-ref', '--format=%(HEAD)%x1f%(refname:short)%x1f%(refname)%x1f%(objectname:short)%x1f%(upstream:short)%x1f%(subject)', 'refs/heads', 'refs/remotes'],
      abs
    );
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [head, name, fullRef, commitHash, upstream, subject] = line.split('\x1f');
        return {
          name: name || '',
          isCurrent: head?.trim() === '*',
          isRemote: (fullRef || '').startsWith('refs/remotes/'),
          commitHash: commitHash || '',
          upstream: upstream || null,
          subject: subject || '',
        };
      })
      .filter((b) => b.name && !b.name.endsWith('/HEAD'));
  } catch {
    return [];
  }
}

export async function branchGitAction(
  repoPath: string,
  action: 'create' | 'switch' | 'rename' | 'delete' | 'merge' | 'rebase',
  payload: { name?: string; newName?: string; fromRef?: string; force?: boolean }
): Promise<{ stdout: string }> {
  const abs = assertSafeRepoPath(repoPath);
  const name = payload.name ? assertSafeGitRef(payload.name, 'branch') : '';

  if (action === 'create') {
    if (!name) throw new Error('Branch name is required.');
    const args = ['checkout', '-b', name];
    if (payload.fromRef) args.push(assertSafeGitRef(payload.fromRef, 'base branch'));
    const { stdout, stderr } = await runGit(args, abs);
    return { stdout: stdout || stderr };
  }
  if (action === 'switch') {
    if (!name) throw new Error('Branch name is required.');
    const { stdout, stderr } = await runGit(['checkout', name], abs);
    return { stdout: stdout || stderr };
  }
  if (action === 'rename') {
    const newName = assertSafeGitRef(payload.newName || '', 'new branch name');
    const args = name ? ['branch', '-m', name, newName] : ['branch', '-m', newName];
    const { stdout, stderr } = await runGit(args, abs);
    return { stdout: stdout || stderr };
  }
  if (action === 'delete') {
    if (!name) throw new Error('Branch name is required.');
    const { stdout, stderr } = await runGit(['branch', payload.force ? '-D' : '-d', name], abs);
    return { stdout: stdout || stderr };
  }
  if (action === 'merge') {
    if (!name) throw new Error('Source branch is required.');
    const { stdout, stderr } = await runGit(['merge', '--no-edit', name], abs);
    return { stdout: stdout || stderr };
  }
  if (action === 'rebase') {
    if (!name) throw new Error('Upstream branch is required.');
    const { stdout, stderr } = await runGit(['rebase', name], abs);
    return { stdout: stdout || stderr };
  }
  throw new Error(`Unsupported branch action: ${action}`);
}

export async function fetchGitRepo(repoPath: string): Promise<{ stdout: string }> {
  const abs = assertSafeRepoPath(repoPath);
  const { stdout, stderr } = await runGit(['fetch', '--all', '--prune'], abs, 30000);
  return { stdout: stdout || stderr || 'Fetched latest remote refs.' };
}

export async function pullGitRepo(repoPath: string): Promise<{ stdout: string; oldCommit: string; newCommit: string; updated: boolean }> {
  const abs = assertSafeRepoPath(repoPath);
  const before = await getRepoHeadQuick(repoPath);
  const { stdout, stderr } = await runGit(['pull', '--ff-only'], abs, 30000);
  const after = await getRepoHeadQuick(repoPath);
  return {
    stdout: stdout || stderr || 'Pull completed.',
    oldCommit: before.shortHash || '',
    newCommit: after.shortHash || '',
    updated: Boolean(before.commitHash && after.commitHash && before.commitHash !== after.commitHash),
  };
}

export async function pushGitRepo(repoPath: string, remote?: string, branch?: string): Promise<{ stdout: string }> {
  const abs = assertSafeRepoPath(repoPath);
  const args = ['push'];
  if (remote) args.push(assertSafeGitRef(remote, 'remote'));
  if (branch) args.push(assertSafeGitRef(branch, 'branch'));
  const { stdout, stderr } = await runGit(args, abs, 30000);
  return { stdout: stdout || stderr || 'Push completed.' };
}

export async function listGitStashes(repoPath: string): Promise<GitStashEntry[]> {
  const abs = assertSafeRepoPath(repoPath);
  try {
    const { stdout } = await runGit(['stash', 'list', '--format=%gd%x1f%ci%x1f%gs'], abs);
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line, idx) => {
        const [ref, date, msg] = line.split('\x1f');
        const branchMatch = (msg || '').match(/^WIP on ([^:]+):|^On ([^:]+):/);
        return {
          index: idx,
          ref: ref || `stash@{${idx}}`,
          date: date || '',
          branch: branchMatch ? (branchMatch[1] || branchMatch[2] || '') : '',
          message: msg || 'Stash entry',
        };
      });
  } catch {
    return [];
  }
}

export async function stashGitAction(
  repoPath: string,
  action: 'push' | 'apply' | 'pop' | 'drop',
  payload: { message?: string; index?: number; includeUntracked?: boolean } = {}
): Promise<{ stdout: string }> {
  const abs = assertSafeRepoPath(repoPath);
  if (action === 'push') {
    const args = ['stash', 'push'];
    if (payload.includeUntracked) args.push('-u');
    if (payload.message?.trim()) args.push('-m', payload.message.trim());
    const { stdout, stderr } = await runGit(args, abs);
    return { stdout: stdout || stderr };
  }
  const idx = Number.isInteger(payload.index) && (payload.index ?? 0) >= 0 ? payload.index : 0;
  const ref = `stash@{${idx}}`;
  const { stdout, stderr } = await runGit(['stash', action, ref], abs);
  return { stdout: stdout || stderr };
}

export async function resolveGitConflict(
  repoPath: string,
  filePath: string,
  strategy: 'ours' | 'theirs'
): Promise<void> {
  const abs = assertSafeRepoPath(repoPath);
  const safeFile = assertSafeRelFile(filePath);
  await runGit(['checkout', strategy === 'ours' ? '--ours' : '--theirs', '--', safeFile], abs);
  await runGit(['add', '--', safeFile], abs);
}

export async function listGitRemotes(repoPath: string): Promise<GitRemote[]> {
  const abs = assertSafeRepoPath(repoPath);
  const { stdout } = await runGit(['remote', '-v'], abs);
  const map = new Map<string, GitRemote>();
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/);
    if (!match) continue;
    const [, name, url, kind] = match;
    const existing = map.get(name) || { name, fetchUrl: '', pushUrl: '' };
    if (kind === 'fetch') existing.fetchUrl = url;
    else existing.pushUrl = url;
    map.set(name, existing);
  }
  return Array.from(map.values());
}

export async function addGitRemote(repoPath: string, name: string, url: string) {
  const abs = assertSafeRepoPath(repoPath);
  await runGit(['remote', 'add', assertSafeGitRef(name, 'remote name'), assertSafeCloneUrl(url)], abs);
}

export async function removeGitRemote(repoPath: string, name: string) {
  const abs = assertSafeRepoPath(repoPath);
  await runGit(['remote', 'remove', assertSafeGitRef(name, 'remote name')], abs);
}

export async function listGitTags(repoPath: string): Promise<GitTag[]> {
  const abs = assertSafeRepoPath(repoPath);
  try {
    const { stdout } = await runGit(
      ['for-each-ref', '--sort=-creatordate', '--format=%(refname:short)%x1f%(objectname:short)%x1f%(creatordate:iso-strict)%x1f%(subject)', 'refs/tags'],
      abs
    );
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [name, commitHash, date, subject] = line.split('\x1f');
        return { name, commitHash, date, subject };
      });
  } catch {
    return [];
  }
}

export async function createGitTag(repoPath: string, name: string, message?: string) {
  const abs = assertSafeRepoPath(repoPath);
  const safeTag = assertSafeGitRef(name, 'tag');
  if (message?.trim()) {
    await runGit(['tag', '-a', safeTag, '-m', message.trim()], abs);
  } else {
    await runGit(['tag', safeTag], abs);
  }
}

export async function deleteGitTag(repoPath: string, name: string) {
  const abs = assertSafeRepoPath(repoPath);
  await runGit(['tag', '-d', assertSafeGitRef(name, 'tag')], abs);
}

export function readGitignore(repoPath: string): string {
  const abs = assertSafeRepoPath(repoPath);
  const target = path.join(abs, '.gitignore');
  if (!fs.existsSync(target)) return '';
  return fs.readFileSync(target, 'utf8');
}

export function writeGitignore(repoPath: string, content: string) {
  const abs = assertSafeRepoPath(repoPath);
  const target = path.join(abs, '.gitignore');
  fs.writeFileSync(target, content, 'utf8');
}

export async function getGitBlame(repoPath: string, filePath: string): Promise<GitBlameLine[]> {
  const abs = assertSafeRepoPath(repoPath);
  const safeFile = assertSafeRelFile(filePath);
  const { stdout } = await runGit(['blame', '--line-porcelain', '--', safeFile], abs);
  const lines = stdout.split(/\r?\n/);
  const result: GitBlameLine[] = [];
  let currentHash = '';
  let currentAuthor = '';
  let currentDate = '';
  let currentLineNo = 0;

  for (const line of lines) {
    const headerMatch = line.match(/^([0-9a-f]{40})\s+\d+\s+(\d+)/);
    if (headerMatch) {
      currentHash = headerMatch[1].slice(0, 7);
      currentLineNo = Number(headerMatch[2]);
      continue;
    }
    if (line.startsWith('author ')) {
      currentAuthor = line.slice(7);
      continue;
    }
    if (line.startsWith('author-time ')) {
      const epoch = Number(line.slice(12));
      currentDate = Number.isFinite(epoch) ? new Date(epoch * 1000).toISOString().slice(0, 10) : '';
      continue;
    }
    if (line.startsWith('\t')) {
      result.push({
        lineNumber: currentLineNo,
        commitHash: currentHash,
        author: currentAuthor,
        date: currentDate,
        content: line.slice(1),
      });
    }
  }
  return result.slice(0, 400);
}

export async function getGitCommitHistory(repoPath: string, limit = 40): Promise<GitCommit[]> {
  const abs = assertSafeRepoPath(repoPath);
  const cap = Math.min(200, Math.max(1, limit));
  try {
    const { stdout } = await runGit(
      ['log', `-n${cap}`, '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%cI%x1f%s%x1f%D'],
      abs
    );
    return stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [hash, shortHash, authorName, authorEmail, date, subject, refsRaw] = line.split('\x1f');
        const refs = (refsRaw || '')
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean);
        return { hash, shortHash, authorName, authorEmail, date, subject, refs };
      });
  } catch {
    return [];
  }
}

export async function rollbackGitVersion(
  repoPath: string,
  commitHash: string,
  mode: 'checkout' | 'revert' = 'checkout'
): Promise<{ stdout: string }> {
  const abs = assertSafeRepoPath(repoPath);
  const ref = assertSafeGitRef(commitHash, 'commit');
  if (mode === 'revert') {
    const { stdout, stderr } = await runGit(['revert', '--no-edit', ref], abs);
    return { stdout: stdout || stderr };
  }
  const { stdout, stderr } = await runGit(['checkout', ref], abs);
  return { stdout: stdout || stderr };
}

export async function listGitWorktrees(repoPath: string, servers: ManagedServer[] = []): Promise<GitWorktree[]> {
  const abs = assertSafeRepoPath(repoPath);
  const { stdout } = await runGit(['worktree', 'list', '--porcelain'], abs);
  const blocks = stdout.trim().split(/\n\s*\n/).filter(Boolean);

  return blocks.map((block, index) => {
    const rows = block.split(/\r?\n/);
    let wtPath = '';
    let commitHash = '';
    let branch = '(detached)';
    let bare = false;

    for (const r of rows) {
      if (r.startsWith('worktree ')) wtPath = r.slice(9).trim();
      else if (r.startsWith('HEAD ')) commitHash = r.slice(5).trim().slice(0, 7);
      else if (r.startsWith('branch ')) branch = r.slice(7).replace('refs/heads/', '').trim();
      else if (r === 'bare') bare = true;
    }

    const rel = wtPath.startsWith(WORKSPACE_ROOT) ? toWorkspaceRelative(wtPath) : wtPath;
    const matchedServer = servers.find((s) => (s.cwd || '.').replace(/\\/g, '/') === rel);

    return {
      path: wtPath,
      relativePath: rel,
      branch,
      commitHash,
      isMain: index === 0,
      bare,
      linkedServerId: matchedServer?.id || null,
      linkedServerPort: matchedServer?.port ?? null,
    };
  });
}

export async function createGitWorktree(
  repoPath: string,
  branch: string,
  targetDirRel: string,
  createNewBranch = false
): Promise<{ worktreePath: string; relativePath: string }> {
  const abs = assertSafeRepoPath(repoPath);
  const safeBranch = assertSafeGitRef(branch, 'branch');
  const absTarget = resolveSafeWorkspacePath(targetDirRel);
  if (fs.existsSync(absTarget)) {
    throw new Error(`Worktree target already exists: ${targetDirRel}`);
  }
  fs.mkdirSync(path.dirname(absTarget), { recursive: true });
  const args = createNewBranch
    ? ['worktree', 'add', '-b', safeBranch, absTarget]
    : ['worktree', 'add', absTarget, safeBranch];
  await runGit(args, abs);
  return {
    worktreePath: absTarget,
    relativePath: toWorkspaceRelative(absTarget),
  };
}

export async function removeGitWorktree(repoPath: string, worktreeRelPath: string, force = false) {
  const abs = assertSafeRepoPath(repoPath);
  const targetAbs = resolveSafeWorkspacePath(worktreeRelPath);
  const args = ['worktree', 'remove'];
  if (force) args.push('--force');
  args.push(targetAbs);
  await runGit(args, abs);
}

export function findNextFreePort(usedPorts: Set<number>, preferred = 3100): number {
  let candidate = preferred >= 1024 && preferred <= 65000 ? preferred : 3100;
  while (usedPorts.has(candidate) && candidate < 65000) {
    candidate += 1;
  }
  return candidate;
}
