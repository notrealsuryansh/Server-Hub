import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AiLoadedModelInfo,
  AiProcessTelemetryResponse,
  AiRuntimeTelemetry,
  GpuDeviceInfo,
  ProcessInfo,
} from '../src/shared/types';
import { checkLlamaCppStatus } from './localAiLogsService';

const execFileAsync = promisify(execFile);

const OLLAMA_PROC_RE = /\bollama(?:_llama_server)?\b/i;
const LLAMA_PROC_RE = /\b(llama-server|llama\.cpp|llama-cli|llama_cpp|llamafile|gguf)\b/i;

function validateHttpEndpoint(rawUrl: string, fallback: string): string {
  const parsed = new URL(rawUrl || fallback);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Endpoint must use http or https protocol.');
  }
  if (parsed.hostname === '169.254.169.254' || parsed.hostname.startsWith('169.254.')) {
    throw new Error('Restricted metadata address is not allowed.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function parseFiniteNonNeg(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s*(MiB|MB|%)$/i, '');
  if (!cleaned || /^\[?N\/A\]?$/i.test(cleaned) || cleaned === '-') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

interface GpuSnapshot {
  source: 'nvidia-smi' | 'rocm-smi' | 'none';
  gpus: GpuDeviceInfo[];
  perPidVramMb: Map<number, number>;
}

async function queryNvidiaSmi(): Promise<GpuSnapshot | null> {
  try {
    const { stdout: gpuOut } = await execFileAsync(
      'nvidia-smi',
      [
        '--query-gpu=index,name,memory.used,memory.total,utilization.gpu',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 2500, windowsHide: true, maxBuffer: 1024 * 1024 }
    );

    const gpus: GpuDeviceInfo[] = [];
    for (const line of gpuOut.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(',').map((p) => p.trim());
      if (parts.length < 4) continue;
      const index = Number(parts[0]);
      gpus.push({
        index: Number.isFinite(index) ? index : gpus.length,
        name: parts[1] || `GPU ${gpus.length}`,
        vramUsedMb: parseFiniteNonNeg(parts[2]),
        vramTotalMb: parseFiniteNonNeg(parts[3]),
        utilizationPercent: parseFiniteNonNeg(parts[4]),
        source: 'nvidia-smi',
      });
    }

    if (gpus.length === 0) return null;

    const perPidVramMb = new Map<number, number>();
    try {
      const { stdout: appOut } = await execFileAsync(
        'nvidia-smi',
        ['--query-compute-apps=pid,process_name,used_memory', '--format=csv,noheader,nounits'],
        { timeout: 2000, windowsHide: true, maxBuffer: 1024 * 1024 }
      );
      for (const line of appOut.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const parts = trimmed.split(',').map((p) => p.trim());
        if (parts.length < 3) continue;
        const pid = Number(parts[0]);
        const memMb = parseFiniteNonNeg(parts[2]);
        if (Number.isInteger(pid) && pid > 0 && memMb !== null) {
          perPidVramMb.set(pid, Number(((perPidVramMb.get(pid) || 0) + memMb).toFixed(1)));
        }
      }
    } catch {
      // Driver/device may report GPU memory without per-PID compute app metrics.
    }

    return { source: 'nvidia-smi', gpus, perPidVramMb };
  } catch {
    return null;
  }
}

async function queryRocmSmi(): Promise<GpuSnapshot | null> {
  if (process.platform === 'win32') return null;
  try {
    const { stdout } = await execFileAsync(
      'rocm-smi',
      ['--showmeminfo', 'vram', '--showuse', '--showproductname', '--json'],
      { timeout: 2500, maxBuffer: 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout) as Record<string, Record<string, unknown>>;
    const gpus: GpuDeviceInfo[] = [];
    let idx = 0;
    for (const [key, card] of Object.entries(parsed)) {
      if (!key.toLowerCase().startsWith('card') || !card || typeof card !== 'object') continue;
      const totalBytes = parseFiniteNonNeg(String(card['VRAM Total Memory (B)'] ?? ''));
      const usedBytes = parseFiniteNonNeg(String(card['VRAM Total Used Memory (B)'] ?? ''));
      const util = parseFiniteNonNeg(String(card['GPU use (%)'] ?? ''));
      const name = String(card['Card Series'] || card['Card Model'] || `AMD GPU ${idx}`);
      gpus.push({
        index: idx,
        name,
        vramUsedMb: usedBytes !== null ? Number((usedBytes / 1024 / 1024).toFixed(1)) : null,
        vramTotalMb: totalBytes !== null ? Number((totalBytes / 1024 / 1024).toFixed(1)) : null,
        utilizationPercent: util,
        source: 'rocm-smi',
      });
      idx += 1;
    }
    if (gpus.length === 0) return null;
    return { source: 'rocm-smi', gpus, perPidVramMb: new Map() };
  } catch {
    return null;
  }
}

async function collectGpuSnapshot(): Promise<GpuSnapshot> {
  const nvidia = await queryNvidiaSmi();
  if (nvidia) return nvidia;
  const rocm = await queryRocmSmi();
  if (rocm) return rocm;
  return { source: 'none', gpus: [], perPidVramMb: new Map() };
}

interface OllamaPsResult {
  reachable: boolean;
  url: string;
  models: AiLoadedModelInfo[];
  totalVramMb: number | null;
}

async function queryOllamaRunningModels(rawUrl: string): Promise<OllamaPsResult> {
  let baseUrl = 'http://127.0.0.1:11434';
  try {
    baseUrl = validateHttpEndpoint(rawUrl, baseUrl);
  } catch {
    return { reachable: false, url: rawUrl, models: [], totalVramMb: null };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${baseUrl}/api/ps`, { signal: controller.signal });
    if (!res.ok) {
      return { reachable: false, url: baseUrl, models: [], totalVramMb: null };
    }
    const json = (await res.json()) as {
      models?: Array<{ name?: string; model?: string; size?: number; size_vram?: number }>;
    };
    const rawModels = Array.isArray(json.models) ? json.models : [];
    const models: AiLoadedModelInfo[] = rawModels.map((m) => {
      const sizeBytes = typeof m.size === 'number' && Number.isFinite(m.size) && m.size >= 0 ? m.size : null;
      const vramBytes =
        typeof m.size_vram === 'number' && Number.isFinite(m.size_vram) && m.size_vram >= 0
          ? m.size_vram
          : null;
      const sizeTotalMb = sizeBytes !== null ? Number((sizeBytes / 1024 / 1024).toFixed(1)) : null;
      const sizeVramMb = vramBytes !== null ? Number((vramBytes / 1024 / 1024).toFixed(1)) : null;
      const gpuSharePercent =
        sizeBytes !== null && sizeBytes > 0 && vramBytes !== null
          ? Number(Math.min(100, (vramBytes / sizeBytes) * 100).toFixed(0))
          : null;
      return {
        name: String(m.name || m.model || 'unknown'),
        sizeTotalMb,
        sizeVramMb,
        gpuSharePercent,
      };
    });

    const hasAnyVram = models.some((m) => m.sizeVramMb !== null);
    const totalVramMb =
      models.length === 0
        ? 0
        : hasAnyVram
        ? Number(models.reduce((acc, m) => acc + (m.sizeVramMb || 0), 0).toFixed(1))
        : null;

    return { reachable: true, url: baseUrl, models, totalVramMb };
  } catch {
    return { reachable: false, url: baseUrl, models: [], totalVramMb: null };
  } finally {
    clearTimeout(timer);
  }
}

function classifyAiRuntime(proc: ProcessInfo): 'ollama' | 'llama-cpp' | null {
  const haystack = `${proc.name} ${proc.command}`;
  // Check Ollama runner first because `ollama_llama_server` contains `llama`
  if (OLLAMA_PROC_RE.test(haystack)) return 'ollama';
  if (LLAMA_PROC_RE.test(haystack)) return 'llama-cpp';
  return null;
}

function sumNullable(values: Array<number | null>): number | null {
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid.length === 0) return null;
  return Number(valid.reduce((acc, v) => acc + v, 0).toFixed(1));
}

export async function enrichProcessesWithAiTelemetry(options: {
  processes: ProcessInfo[];
  ollamaUrl: string;
  llamaUrl?: string;
  vramWarnThresholdPercent?: number;
  vramCriticalThresholdPercent?: number;
  recentOllamaOom?: string | null;
  recentLlamaOom?: string | null;
}): Promise<{ processes: ProcessInfo[]; aiTelemetry: AiProcessTelemetryResponse }> {
  const llamaUrl = options.llamaUrl || process.env.LLAMA_CPP_URL || 'http://127.0.0.1:8080';
  const warnThreshold = Math.min(99, Math.max(10, Number(options.vramWarnThresholdPercent) || 80));
  const criticalThreshold = Math.min(
    100,
    Math.max(warnThreshold + 1, Number(options.vramCriticalThresholdPercent) || 92)
  );

  const [gpu, ollamaPs, llamaHealth] = await Promise.all([
    collectGpuSnapshot(),
    queryOllamaRunningModels(options.ollamaUrl),
    checkLlamaCppStatus(llamaUrl),
  ]);

  const enrichedProcesses = options.processes.map((proc) => {
    const aiRuntime = classifyAiRuntime(proc);
    const gpuVramMb = gpu.perPidVramMb.has(proc.pid) ? gpu.perPidVramMb.get(proc.pid)! : null;
    return {
      ...proc,
      aiRuntime,
      gpuVramMb,
    };
  });

  const totalVramMb =
    gpu.gpus.length > 0 ? sumNullable(gpu.gpus.map((g) => g.vramTotalMb)) : null;
  const totalVramUsedMb =
    gpu.gpus.length > 0 ? sumNullable(gpu.gpus.map((g) => g.vramUsedMb)) : null;

  const buildVramAlert = (
    label: string,
    usedMb: number | null,
    totalMb: number | null
  ): AiRuntimeTelemetry['vramAlert'] => {
    if (usedMb === null || totalMb === null || totalMb <= 0) {
      return {
        level: 'none',
        percent: null,
        thresholdPercent: warnThreshold,
        message: '',
      };
    }
    const percent = Number(((usedMb / totalMb) * 100).toFixed(1));
    if (percent >= criticalThreshold) {
      return {
        level: 'critical',
        percent,
        thresholdPercent: criticalThreshold,
        message: `${label} VRAM at ${percent}% (critical threshold ${criticalThreshold}%). Risk of CUDA/GPU OOM.`,
      };
    }
    if (percent >= warnThreshold) {
      return {
        level: 'warning',
        percent,
        thresholdPercent: warnThreshold,
        message: `${label} VRAM at ${percent}% (warning threshold ${warnThreshold}%).`,
      };
    }
    return {
      level: 'none',
      percent,
      thresholdPercent: warnThreshold,
      message: '',
    };
  };

  const buildRuntimeTelemetry = (
    id: 'ollama' | 'llama-cpp',
    label: string,
    endpoint: string,
    reachable: boolean,
    loadedModels: AiLoadedModelInfo[],
    apiVramMb: number | null,
    recentOomWarning: string | null
  ): AiRuntimeTelemetry => {
    const matched = enrichedProcesses.filter((p) => p.aiRuntime === id);
    const cpuPercent = matched.length > 0 ? sumNullable(matched.map((p) => p.cpuPercent)) : null;
    const ramMb = matched.length > 0 ? sumNullable(matched.map((p) => p.ramMb)) : null;
    const nvidiaPidVram =
      matched.length > 0 ? sumNullable(matched.map((p) => p.gpuVramMb ?? null)) : null;

    let vramUsedMb: number | null = null;
    let vramSource: AiRuntimeTelemetry['vramSource'] = 'unavailable';
    if (nvidiaPidVram !== null) {
      vramUsedMb = nvidiaPidVram;
      vramSource = 'nvidia-smi';
    } else if (id === 'ollama' && reachable && apiVramMb !== null) {
      vramUsedMb = apiVramMb;
      vramSource = 'ollama-api';
    }

    const vramAlert = buildVramAlert(label, vramUsedMb, totalVramMb);

    let note: string | null = null;
    if (matched.length === 0 && !reachable) {
      note = `No running ${label} process or endpoint detected.`;
    } else if (vramUsedMb === null) {
      note =
        gpu.source === 'none'
          ? 'Per-process GPU VRAM unavailable (no nvidia-smi / rocm-smi detected).'
          : `GPU detected (${gpu.source}), but per-PID VRAM was not reported for ${label}.`;
    } else if (totalVramMb === null && vramSource === 'ollama-api') {
      note = 'Model VRAM reported by Ollama /api/ps; total GPU capacity unavailable.';
    }

    return {
      id,
      label,
      reachable,
      endpoint,
      processCount: matched.length,
      pids: matched.map((p) => p.pid),
      cpuPercent,
      ramMb,
      vramUsedMb,
      vramTotalMb: totalVramMb,
      vramSource,
      loadedModels,
      note,
      vramAlert,
      recentOomWarning,
    };
  };

  const llamaModels: AiLoadedModelInfo[] = llamaHealth.models.map((name) => ({
    name,
    sizeTotalMb: null,
    sizeVramMb: null,
    gpuSharePercent: null,
  }));

  const ollama = buildRuntimeTelemetry(
    'ollama',
    'Ollama',
    ollamaPs.url,
    ollamaPs.reachable,
    ollamaPs.models,
    ollamaPs.totalVramMb,
    options.recentOllamaOom || null
  );
  const llamaCpp = buildRuntimeTelemetry(
    'llama-cpp',
    'llama.cpp',
    llamaHealth.url,
    llamaHealth.reachable,
    llamaModels,
    null,
    options.recentLlamaOom || null
  );

  return {
    processes: enrichedProcesses,
    aiTelemetry: {
      sampledAt: new Date().toISOString(),
      gpuAvailable: gpu.gpus.length > 0,
      gpuSource: gpu.source,
      gpus: gpu.gpus,
      totalVramUsedMb,
      totalVramMb,
      vramWarnThresholdPercent: warnThreshold,
      vramCriticalThresholdPercent: criticalThreshold,
      ollama,
      llamaCpp,
    },
  };
}
