import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import type { HostMetricsSnapshot, PortInfo, ProcessInfo } from '../src/shared/types';

const execFileAsync = promisify(execFile);

interface CpuTimes {
  idle: number;
  total: number;
}

let prevCpuTimes: CpuTimes | null = null;
let prevNetSample: { rxBytes: number; txBytes: number; at: number } | null = null;
let cachedPythonVersion: string | null | undefined;

function readCpuTimes(): CpuTimes {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
  }
  return { idle, total };
}

async function detectPythonVersion(): Promise<string | null> {
  if (cachedPythonVersion !== undefined) return cachedPythonVersion;
  try {
    const { stdout, stderr } = await execFileAsync('python3', ['--version'], { timeout: 1500 });
    const out = (stdout || stderr).trim();
    cachedPythonVersion = out.replace(/^Python\s+/i, '') || null;
  } catch {
    cachedPythonVersion = null;
  }
  return cachedPythonVersion;
}

function readLinuxMemory(): { totalMb: number; usedMb: number; percent: number } {
  const totalBytes = os.totalmem();
  try {
    const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    const totalMatch = meminfo.match(/MemTotal:\s+(\d+)\s+kB/);
    const availMatch = meminfo.match(/MemAvailable:\s+(\d+)\s+kB/);
    if (totalMatch && availMatch) {
      const totalKb = Number(totalMatch[1]);
      const availKb = Number(availMatch[1]);
      const usedKb = Math.max(0, totalKb - availKb);
      const totalMb = Math.round(totalKb / 1024);
      const usedMb = Math.round(usedKb / 1024);
      const percent = totalKb > 0 ? Number(((usedKb / totalKb) * 100).toFixed(1)) : 0;
      return { totalMb, usedMb, percent };
    }
  } catch {
    // Fallback to os.freemem
  }
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const totalMb = Math.round(totalBytes / 1024 / 1024);
  const usedMb = Math.round(usedBytes / 1024 / 1024);
  const percent = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
  return { totalMb, usedMb, percent };
}

async function readDiskUsage(): Promise<{ usedGb: number; totalGb: number; percent: number }> {
  try {
    const { stdout } = await execFileAsync('df', ['-kP', '/'], { timeout: 1500 });
    const lines = stdout.trim().split('\n');
    const parts = lines[lines.length - 1]?.trim().split(/\s+/);
    if (parts && parts.length >= 5) {
      const totalKb = Number(parts[1]);
      const usedKb = Number(parts[2]);
      const totalGb = Number((totalKb / 1024 / 1024).toFixed(1));
      const usedGb = Number((usedKb / 1024 / 1024).toFixed(1));
      const percent = totalKb > 0 ? Number(((usedKb / totalKb) * 100).toFixed(1)) : 0;
      return { usedGb, totalGb, percent };
    }
  } catch {
    // ignore
  }
  return { usedGb: 0, totalGb: 0, percent: 0 };
}

function readNetworkRate(): { rxKbps: number; txKbps: number } {
  try {
    const raw = fs.readFileSync('/proc/net/dev', 'utf8');
    const lines = raw.split('\n').slice(2);
    let rxBytes = 0;
    let txBytes = 0;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('lo:')) continue;
      const parts = trimmed.split(/[:\s]+/);
      if (parts.length >= 10) {
        rxBytes += Number(parts[1]) || 0;
        txBytes += Number(parts[9]) || 0;
      }
    }
    const now = Date.now();
    if (prevNetSample) {
      const dtSec = Math.max(0.2, (now - prevNetSample.at) / 1000);
      const rxKbps = Number(Math.max(0, (rxBytes - prevNetSample.rxBytes) / 1024 / dtSec).toFixed(1));
      const txKbps = Number(Math.max(0, (txBytes - prevNetSample.txBytes) / 1024 / dtSec).toFixed(1));
      prevNetSample = { rxBytes, txBytes, at: now };
      return { rxKbps, txKbps };
    }
    prevNetSample = { rxBytes, txBytes, at: now };
  } catch {
    // ignore
  }
  return { rxKbps: 0, txKbps: 0 };
}

export async function collectHostMetrics(): Promise<HostMetricsSnapshot> {
  const currentCpu = readCpuTimes();
  let cpuPercent = 0;
  if (prevCpuTimes) {
    const idleDiff = currentCpu.idle - prevCpuTimes.idle;
    const totalDiff = currentCpu.total - prevCpuTimes.total;
    if (totalDiff > 0) {
      cpuPercent = Number(Math.min(100, Math.max(0, ((totalDiff - idleDiff) / totalDiff) * 100)).toFixed(1));
    }
  }
  prevCpuTimes = currentCpu;

  const mem = readLinuxMemory();
  const [disk, pythonVersion] = await Promise.all([readDiskUsage(), detectPythonVersion()]);
  const net = readNetworkRate();
  const load = os.loadavg();

  return {
    timestamp: new Date().toISOString(),
    cpuPercent,
    cpuCores: os.cpus().length,
    ramUsedMb: mem.usedMb,
    ramTotalMb: mem.totalMb,
    ramPercent: mem.percent,
    diskUsedGb: disk.usedGb,
    diskTotalGb: disk.totalGb,
    diskPercent: disk.percent,
    loadAvg: [Number(load[0].toFixed(2)), Number(load[1].toFixed(2)), Number(load[2].toFixed(2))],
    uptimeSeconds: Math.floor(os.uptime()),
    networkRxKbps: net.rxKbps,
    networkTxKbps: net.txKbps,
    platform: os.platform(),
    arch: os.arch(),
    hostname: os.hostname(),
    osRelease: os.release(),
    nodeVersion: process.version,
    pythonVersion,
  };
}

export async function listOsProcesses(managedPidMap: Map<number, string>): Promise<ProcessInfo[]> {
  try {
    const { stdout } = await execFileAsync(
      'ps',
      ['-eo', 'pid=,ppid=,user=,pcpu=,rss=,stat=,comm=,args='],
      { timeout: 2500, maxBuffer: 4 * 1024 * 1024 }
    );
    const currentPid = process.pid;
    const results: ProcessInfo[] = [];

    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s*(.*)$/);
      if (!match) continue;
      const pid = Number(match[1]);
      const ppid = Number(match[2]);
      const user = match[3];
      const cpuPercent = Number(match[4]) || 0;
      const rssKb = Number(match[5]) || 0;
      const state = match[6];
      const name = match[7];
      const command = match[8] || name;

      const isProtected = pid <= 1 || pid === currentPid || pid === process.ppid || name === 'ps';
      results.push({
        pid,
        ppid,
        name,
        user,
        cpuPercent,
        ramMb: Number((rssKb / 1024).toFixed(1)),
        state,
        command,
        isProtected,
        managedServerId: managedPidMap.get(pid) ?? null,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export function killOsProcess(pid: number, signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): { ok: boolean; error?: string } {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid || pid === process.ppid) {
    return { ok: false, error: 'Protected system or ServerHub controller process cannot be terminated.' };
  }
  try {
    process.kill(pid, signal);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to signal process' };
  }
}

export async function listActivePorts(
  configuredPorts: Array<{ id: string; port: number | null; pid: number | null }>
): Promise<PortInfo[]> {
  try {
    const { stdout } = await execFileAsync('ss', ['-tulnp'], { timeout: 2000 });
    const ports: PortInfo[] = [];
    const lines = stdout.split('\n').slice(1);

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const cols = trimmed.split(/\s+/);
      if (cols.length < 5) continue;
      const netid = cols[0].toUpperCase();
      const protocol: 'TCP' | 'UDP' = netid.startsWith('UDP') ? 'UDP' : 'TCP';
      const state = cols[1];
      const localAddr = cols[4];

      const lastColon = localAddr.lastIndexOf(':');
      if (lastColon === -1) continue;
      const address = localAddr.slice(0, lastColon).replace(/^\[|\]$/g, '') || '*';
      const port = Number(localAddr.slice(lastColon + 1));
      if (!Number.isFinite(port)) continue;

      const processCol = cols.slice(6).join(' ');
      const pidMatch = processCol.match(/pid=(\d+)/);
      const nameMatch = processCol.match(/"([^"]+)"/);
      const pid = pidMatch ? Number(pidMatch[1]) : null;
      const processName = nameMatch ? nameMatch[1] : 'system';

      const matchingServers = configuredPorts.filter((s) => s.port === port);
      const conflictServerIds = matchingServers.map((s) => s.id);
      const hasConflict =
        matchingServers.length > 1 ||
        matchingServers.some((s) => s.pid !== null && pid !== null && s.pid !== pid);

      ports.push({
        port,
        protocol,
        address,
        state,
        pid,
        processName,
        conflictServerIds,
        hasConflict,
      });
    }

    // Deduplicate identical protocol+port+address tuples while preserving order
    const seen = new Set<string>();
    return ports.filter((p) => {
      const key = `${p.protocol}:${p.address}:${p.port}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  } catch {
    return [];
  }
}
