import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DetectedRuntimeInfo, ServerRuntime } from '../src/shared/types';

const execFileAsync = promisify(execFile);

interface RuntimeProbeSpec {
  id: ServerRuntime;
  label: string;
  binary: string;
  args: string[];
}

const PROBES: RuntimeProbeSpec[] = [
  { id: 'node', label: 'Node.js', binary: 'node', args: ['-v'] },
  { id: 'python', label: 'Python', binary: 'python3', args: ['--version'] },
  { id: 'bun', label: 'Bun', binary: 'bun', args: ['--version'] },
  { id: 'deno', label: 'Deno', binary: 'deno', args: ['--version'] },
  { id: 'go', label: 'Go', binary: 'go', args: ['version'] },
  { id: 'rust', label: 'Rust', binary: 'rustc', args: ['--version'] },
  { id: 'java', label: 'Java', binary: 'java', args: ['-version'] },
  { id: 'php', label: 'PHP', binary: 'php', args: ['-v'] },
  { id: 'dotnet', label: '.NET', binary: 'dotnet', args: ['--version'] },
  { id: 'ruby', label: 'Ruby', binary: 'ruby', args: ['-v'] },
  { id: 'ollama', label: 'Ollama', binary: 'ollama', args: ['--version'] },
  { id: 'llama-cpp', label: 'llama.cpp', binary: 'llama-server', args: ['--version'] },
  { id: 'redis', label: 'Redis', binary: 'redis-server', args: ['--version'] },
  { id: 'postgres', label: 'PostgreSQL', binary: 'psql', args: ['--version'] },
  { id: 'mysql', label: 'MySQL', binary: 'mysql', args: ['--version'] },
  { id: 'mongodb', label: 'MongoDB', binary: 'mongod', args: ['--version'] },
  { id: 'sqlite', label: 'SQLite', binary: 'sqlite3', args: ['--version'] },
  { id: 'qdrant', label: 'Qdrant', binary: 'qdrant', args: ['--version'] },
  { id: 'nginx', label: 'Nginx', binary: 'nginx', args: ['-v'] },
  { id: 'powershell', label: 'PowerShell', binary: 'pwsh', args: ['--version'] },
  { id: 'bash', label: 'Bash', binary: 'bash', args: ['--version'] },
  { id: 'docker', label: 'Docker', binary: 'docker', args: ['--version'] },
];

let cachedRuntimes: { timestamp: number; data: DetectedRuntimeInfo[] } | null = null;

async function probeOne(spec: RuntimeProbeSpec): Promise<DetectedRuntimeInfo> {
  try {
    const { stdout, stderr } = await execFileAsync(spec.binary, spec.args, {
      timeout: 1200,
      maxBuffer: 32 * 1024,
    });
    const combined = `${stdout || ''}\n${stderr || ''}`.trim();
    const firstLine = combined.split(/\r?\n/)[0]?.trim() || 'installed';
    return {
      id: spec.id,
      label: spec.label,
      available: true,
      version: firstLine.slice(0, 64),
      binary: spec.binary,
    };
  } catch {
    return {
      id: spec.id,
      label: spec.label,
      available: false,
      version: null,
      binary: spec.binary,
    };
  }
}

export async function detectInstalledRuntimes(forceRefresh = false): Promise<DetectedRuntimeInfo[]> {
  if (!forceRefresh && cachedRuntimes && Date.now() - cachedRuntimes.timestamp < 30_000) {
    return cachedRuntimes.data;
  }
  const results = await Promise.all(PROBES.map(probeOne));
  cachedRuntimes = { timestamp: Date.now(), data: results };
  return results;
}
