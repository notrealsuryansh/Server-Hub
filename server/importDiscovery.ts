import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  allocateServerPartitions,
  normalizePartitionsConfig,
  pickNextFreePort,
} from '../src/shared/partitions';
import {
  parseImportPayload,
  type BatchServerDraft,
  type ImportSourceFormat,
} from '../src/shared/configImport';
import type { DatabasePartitionEngine, ManagedServer, ServerGroup, ServerPartitionsConfig } from '../src/shared/types';
import { resolveSafeWorkspacePath, WORKSPACE_ROOT } from './fileService';
import type { ProcessManager } from './processManager';
import type { LocalStore } from './store';

export interface DiscoveredProjectFile {
  relativePath: string;
  cwd: string;
  filename: string;
  format: ImportSourceFormat | 'python-project' | 'go-project';
  suggestedGroupName: string;
  servers: BatchServerDraft[];
  warnings: string[];
}

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'data', '.next', 'build', '.venv', 'venv', '__pycache__']);
const TARGET_FILES = new Set([
  'package.json',
  'procfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
]);

export function discoverWorkspaceConfigs(baseRelPath = '.'): {
  baseRelative: string;
  files: DiscoveredProjectFile[];
} {
  const startDir = resolveSafeWorkspacePath(baseRelPath || '.');
  if (!fs.existsSync(startDir) || !fs.statSync(startDir).isDirectory()) {
    throw new Error(`Directory does not exist inside workspace: ${baseRelPath}`);
  }

  const found: DiscoveredProjectFile[] = [];

  const walk = (dir: string, depth: number) => {
    if (depth > 2 || found.length >= 25) return;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const dirRel = path.relative(WORKSPACE_ROOT, dir) || '.';
    const filesInDir = new Set(dirents.filter((d) => d.isFile()).map((d) => d.name.toLowerCase()));

    for (const entry of dirents) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) {
          walk(path.join(dir, entry.name), depth + 1);
        }
        continue;
      }

      if (!entry.isFile()) continue;
      const lowerName = entry.name.toLowerCase();
      if (!TARGET_FILES.has(lowerName)) continue;
      if (lowerName === 'requirements.txt' && filesInDir.has('pyproject.toml')) continue;

      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(WORKSPACE_ROOT, fullPath);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > 256 * 1024) continue;
        const raw = fs.readFileSync(fullPath, 'utf8');

        if (lowerName === 'pyproject.toml' || lowerName === 'requirements.txt') {
          const lowerRaw = raw.toLowerCase();
          const projectTitle = dirRel === '.' ? 'Python App' : path.basename(dir);
          let cmd = 'python3 main.py';
          let port: number | null = null;
          if (/uvicorn|fastapi/.test(lowerRaw)) {
            cmd = 'uvicorn main:app --reload --port 8000';
            port = 8000;
          } else if (/gunicorn/.test(lowerRaw)) {
            cmd = 'gunicorn app:app --bind 0.0.0.0:8000';
            port = 8000;
          } else if (/flask/.test(lowerRaw)) {
            cmd = 'flask run --port 5000';
            port = 5000;
          } else if (/django/.test(lowerRaw)) {
            cmd = 'python3 manage.py runserver 8000';
            port = 8000;
          }
          found.push({
            relativePath: relPath,
            cwd: dirRel,
            filename: entry.name,
            format: 'python-project',
            suggestedGroupName: projectTitle,
            servers: [
              {
                key: `py-${relPath}`,
                selected: true,
                name: `${projectTitle} API`,
                runtime: 'python',
                command: cmd,
                cwd: dirRel,
                port,
                autoRestart: true,
                ramLimitMb: 1024,
                sourceLabel: `detected in ${entry.name}`,
              },
            ],
            warnings: [],
          });
          continue;
        }

        if (lowerName === 'go.mod') {
          const projectTitle = dirRel === '.' ? 'Go Service' : path.basename(dir);
          found.push({
            relativePath: relPath,
            cwd: dirRel,
            filename: entry.name,
            format: 'go-project',
            suggestedGroupName: projectTitle,
            servers: [
              {
                key: `go-${relPath}`,
                selected: true,
                name: projectTitle,
                runtime: 'go',
                command: 'go run .',
                cwd: dirRel,
                port: 8080,
                autoRestart: true,
                ramLimitMb: 1024,
                sourceLabel: 'detected in go.mod',
              },
            ],
            warnings: [],
          });
          continue;
        }

        const parsed = parseImportPayload(raw, entry.name, dirRel);
        if (parsed.servers.length > 0) {
          found.push({
            relativePath: relPath,
            cwd: dirRel,
            filename: entry.name,
            format: parsed.format,
            suggestedGroupName: parsed.suggestedGroupName || (dirRel === '.' ? 'Workspace Stack' : path.basename(dir)),
            servers: parsed.servers,
            warnings: parsed.warnings,
          });
        }
      } catch {
        // skip malformed file
      }
    }
  };

  walk(startDir, 0);

  return {
    baseRelative: path.relative(WORKSPACE_ROOT, startDir) || '.',
    files: found,
  };
}

export interface BatchSaveInput {
  servers: Array<Partial<ManagedServer>>;
  groupId?: string | null;
  groupName?: string;
  groupDescription?: string;
  autoAssignPorts?: boolean;
  isolatePartitions?: boolean;
  partitionServices?: {
    redis?: boolean;
    database?: boolean;
    databaseEngine?: DatabasePartitionEngine;
    qdrant?: boolean;
  };
}

export function batchSaveServers(
  input: BatchSaveInput,
  deps: {
    store: LocalStore;
    processManager: ProcessManager;
    broadcastEvent: (event: string, data: unknown) => void;
  }
) {
  if (!Array.isArray(input.servers) || input.servers.length === 0) {
    throw new Error('Provide at least one server configuration to batch save.');
  }

  const settings = deps.store.getSettings();
  const existingServers = deps.store.listServerConfigs();
  const usedPorts = new Set<number>([3000]);
  for (const es of existingServers) {
    if (es.port) usedPorts.add(es.port);
  }
  const virtualServers: Array<Pick<ManagedServer, 'id' | 'name' | 'port' | 'partitions'>> = existingServers.map(
    (s) => ({ id: s.id, name: s.name, port: s.port, partitions: s.partitions })
  );

  const validated: Array<{
    id: string;
    name: string;
    runtime: ManagedServer['runtime'];
    command: string;
    cwd: string;
    port: number | null;
    autoRestart: boolean;
    ramLimitMb: number;
    partitions: ServerPartitionsConfig;
    createdAt: string;
    groupId: string | null;
  }> = [];

  const now = new Date().toISOString();

  for (let i = 0; i < input.servers.length; i += 1) {
    const raw = input.servers[i];
    const name = String(raw.name || '').trim();
    const command = String(raw.command || '').trim();
    if (!name || !command) {
      throw new Error(`Row ${i + 1}: server name and launch command are required.`);
    }

    const cwd = String(raw.cwd || '.').trim() || '.';
    const resolved = resolveSafeWorkspacePath(cwd);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Row ${i + 1} (${name}): working directory does not exist in workspace: ${cwd}`);
    }

    let port =
      raw.port !== null && raw.port !== undefined && String(raw.port) !== ''
        ? Number(raw.port)
        : null;
    if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      throw new Error(`Row ${i + 1} (${name}): port must be between 1 and 65535.`);
    }
    if (input.autoAssignPorts && (port === null || usedPorts.has(port))) {
      port = pickNextFreePort(usedPorts, port || 4100 + i * 10);
    }
    if (port !== null) usedPorts.add(port);

    const id = typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID();
    let partitions = normalizePartitionsConfig(raw.partitions);
    if (input.isolatePartitions) {
      const svcs = input.partitionServices || {};
      partitions = allocateServerPartitions(name, virtualServers, {
        serverId: id,
        redis: svcs.redis ?? partitions.redis?.enabled ?? true,
        database: svcs.database ?? partitions.database?.enabled ?? true,
        databaseEngine: svcs.databaseEngine || partitions.database?.engine || 'sqlite',
        qdrant: svcs.qdrant ?? partitions.qdrant?.enabled ?? false,
        existing: partitions,
      });
    }

    const entry = {
      id,
      name,
      runtime: raw.runtime || 'custom',
      command,
      cwd,
      port,
      autoRestart: raw.autoRestart ?? settings.processManagement.defaultAutoRestart,
      ramLimitMb: Number(raw.ramLimitMb) > 0 ? Number(raw.ramLimitMb) : 1024,
      partitions,
      createdAt: raw.createdAt || now,
      groupId: raw.groupId ?? null,
    };
    validated.push(entry);
    virtualServers.push({ id: entry.id, name: entry.name, port: entry.port, partitions: entry.partitions });
  }

  let resolvedGroup: ServerGroup | null = null;
  const trimmedGroupName = typeof input.groupName === 'string' ? input.groupName.trim() : '';

  if (trimmedGroupName) {
    const existingGroup = deps.store
      .listGroups()
      .find((g) => g.name.toLowerCase() === trimmedGroupName.toLowerCase());
    if (existingGroup) {
      resolvedGroup = {
        ...existingGroup,
        serverIds: Array.from(new Set([...existingGroup.serverIds, ...validated.map((s) => s.id)])),
      };
    } else {
      resolvedGroup = {
        id: crypto.randomUUID(),
        name: trimmedGroupName,
        description:
          typeof input.groupDescription === 'string' && input.groupDescription.trim()
            ? input.groupDescription.trim()
            : `Batch configured (${validated.length} services)`,
        rootPath: validated[0]?.cwd || '.',
        serverIds: validated.map((s) => s.id),
        dependencies: [],
        createdAt: now,
      };
    }
    deps.store.upsertGroup(resolvedGroup);
  } else if (input.groupId) {
    const targetGroup = deps.store.listGroups().find((g) => g.id === input.groupId);
    if (targetGroup) {
      resolvedGroup = {
        ...targetGroup,
        serverIds: Array.from(new Set([...targetGroup.serverIds, ...validated.map((s) => s.id)])),
      };
      deps.store.upsertGroup(resolvedGroup);
    }
  }

  for (const s of validated) {
    deps.store.upsertServerConfig({
      ...s,
      groupId: resolvedGroup ? resolvedGroup.id : s.groupId,
      updatedAt: now,
    });
    if (!resolvedGroup && s.groupId) {
      deps.store.syncGroupForServer(s.id, s.groupId);
    }
  }

  deps.store.addActivity({
    id: crypto.randomUUID(),
    type: 'config',
    title: `Batch configured ${validated.length} server${validated.length === 1 ? '' : 's'}`,
    detail: resolvedGroup
      ? `Group "${resolvedGroup.name}": ${validated.map((s) => s.name).join(', ')}`
      : validated.map((s) => s.name).join(', '),
    timestamp: now,
  });

  const servers = deps.processManager.listServers();
  const groups = deps.store.listGroups();
  deps.broadcastEvent('servers', servers);
  deps.broadcastEvent('groups', groups);

  return {
    createdCount: validated.length,
    createdIds: validated.map((s) => s.id),
    group: resolvedGroup,
    servers,
    groups,
  };
}
