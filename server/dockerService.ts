import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DockerComposeStack,
  DockerContainerInfo,
  DockerImageInfo,
  DockerOverview,
} from '../src/shared/types';
import { resolveSafeWorkspacePath, WORKSPACE_ROOT } from './fileService';

const execFileAsync = promisify(execFile);

const SAFE_CONTAINER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

async function runDocker(args: string[], cwd?: string, timeoutMs = 6000) {
  return execFileAsync('docker', args, {
    cwd: cwd || WORKSPACE_ROOT,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
  });
}

function parseJsonLines<T>(stdout: string): T[] {
  const rows: T[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    try {
      rows.push(JSON.parse(line) as T);
    } catch {
      // ignore malformed json line
    }
  }
  return rows;
}

function parseLabels(rawLabels: string | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  if (!rawLabels) return map;
  for (const part of rawLabels.split(',')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
    }
  }
  return map;
}

function discoverWorkspaceComposeFiles(): string[] {
  const candidates = [
    'docker-compose.yml',
    'docker-compose.yaml',
    'compose.yml',
    'compose.yaml',
  ];
  const found: string[] = [];
  for (const name of candidates) {
    if (fs.existsSync(path.join(WORKSPACE_ROOT, name))) {
      found.push(name);
    }
  }
  return found;
}

export async function getDockerOverview(): Promise<DockerOverview> {
  let version: string | null = null;
  try {
    const vRes = await runDocker(['version', '--format', '{{.Client.Version}}'], undefined, 2500);
    version = vRes.stdout.trim() || null;
  } catch (err) {
    return {
      available: false,
      daemonRunning: false,
      version: null,
      error: err instanceof Error ? err.message : 'Docker CLI is not installed on this host.',
      containers: [],
      images: [],
      stacks: [],
    };
  }

  try {
    await runDocker(['info', '--format', '{{.ServerVersion}}'], undefined, 3000);
  } catch (err) {
    return {
      available: true,
      daemonRunning: false,
      version,
      error:
        err instanceof Error
          ? err.message
          : 'Docker CLI detected, but Docker daemon is not running.',
      containers: [],
      images: [],
      stacks: [],
    };
  }

  const [psRes, imgRes] = await Promise.all([
    runDocker(['ps', '-a', '--no-trunc', '--format', '{{json .}}'], undefined, 4500).catch(() => ({
      stdout: '',
    })),
    runDocker(['images', '--format', '{{json .}}'], undefined, 4500).catch(() => ({
      stdout: '',
    })),
  ]);

  const rawContainers = parseJsonLines<{
    ID?: string;
    Names?: string;
    Image?: string;
    State?: string;
    Status?: string;
    Ports?: string;
    CreatedAt?: string;
    Labels?: string;
  }>(psRes.stdout);

  const containers: DockerContainerInfo[] = rawContainers.map((c) => {
    const labels = parseLabels(c.Labels);
    return {
      id: (c.ID || '').slice(0, 12),
      name: (c.Names || '').replace(/^\//, '') || (c.ID || '').slice(0, 12),
      image: c.Image || 'unknown',
      state: (c.State || 'unknown').toLowerCase(),
      status: c.Status || c.State || 'unknown',
      ports: c.Ports || '',
      createdAt: c.CreatedAt || '',
      composeProject: labels['com.docker.compose.project'] || null,
      composeService: labels['com.docker.compose.service'] || null,
    };
  });

  const rawImages = parseJsonLines<{
    ID?: string;
    Repository?: string;
    Tag?: string;
    Size?: string;
    CreatedSince?: string;
  }>(imgRes.stdout);

  const images: DockerImageInfo[] = rawImages
    .filter((img) => img.Repository && img.Repository !== '<none>')
    .map((img) => ({
      id: img.ID || '',
      repository: img.Repository || '',
      tag: img.Tag || 'latest',
      size: img.Size || '—',
      createdSince: img.CreatedSince || '',
    }));

  const stackMap = new Map<string, DockerContainerInfo[]>();
  for (const c of containers) {
    if (!c.composeProject) continue;
    const list = stackMap.get(c.composeProject) || [];
    list.push(c);
    stackMap.set(c.composeProject, list);
  }

  const workspaceComposeFiles = discoverWorkspaceComposeFiles();
  const stacks: DockerComposeStack[] = Array.from(stackMap.entries()).map(([project, list]) => ({
    project,
    runningCount: list.filter((c) => c.state === 'running').length,
    totalCount: list.length,
    containers: list,
    composeFile: workspaceComposeFiles[0] || null,
  }));

  for (const file of workspaceComposeFiles) {
    const defaultProj = path.basename(WORKSPACE_ROOT).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (defaultProj && !stackMap.has(defaultProj) && stacks.every((s) => s.composeFile !== file)) {
      stacks.push({
        project: defaultProj,
        runningCount: 0,
        totalCount: 0,
        containers: [],
        composeFile: file,
      });
    }
  }

  return {
    available: true,
    daemonRunning: true,
    version,
    containers,
    images,
    stacks,
  };
}

export async function runContainerAction(
  containerId: string,
  action: 'start' | 'stop' | 'restart' | 'pause' | 'unpause' | 'remove'
): Promise<{ ok: boolean; output: string }> {
  const clean = containerId.trim();
  if (!SAFE_CONTAINER_ID_RE.test(clean)) {
    throw new Error('Invalid container identifier.');
  }
  const args = action === 'remove' ? ['rm', '-f', clean] : [action, clean];
  const res = await runDocker(args, undefined, 15000);
  return { ok: true, output: (res.stdout || res.stderr || '').trim() };
}

export async function getContainerLogs(containerId: string, tail = 200): Promise<string> {
  const clean = containerId.trim();
  if (!SAFE_CONTAINER_ID_RE.test(clean)) {
    throw new Error('Invalid container identifier.');
  }
  const boundedTail = Math.min(2000, Math.max(20, Number(tail) || 200));
  const res = await runDocker(['logs', '--tail', String(boundedTail), clean], undefined, 6000);
  return [res.stdout, res.stderr].filter(Boolean).join('\n');
}

export async function runComposeAction(params: {
  action: 'up' | 'down' | 'restart' | 'pull';
  project?: string;
  composeFile?: string;
}): Promise<{ ok: boolean; output: string }> {
  const args = ['compose'];
  if (params.composeFile) {
    const safeFile = resolveSafeWorkspacePath(params.composeFile);
    if (!fs.existsSync(safeFile)) {
      throw new Error(`Compose file not found: ${params.composeFile}`);
    }
    args.push('-f', safeFile);
  } else if (params.project && SAFE_CONTAINER_ID_RE.test(params.project)) {
    args.push('-p', params.project);
  }

  if (params.action === 'up') {
    args.push('up', '-d');
  } else if (params.action === 'down') {
    args.push('down');
  } else if (params.action === 'restart') {
    args.push('restart');
  } else {
    args.push('pull');
  }

  const res = await runDocker(args, WORKSPACE_ROOT, 30000);
  return { ok: true, output: [res.stdout, res.stderr].filter(Boolean).join('\n').trim() };
}
