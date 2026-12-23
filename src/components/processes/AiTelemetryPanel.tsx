import { AlertTriangle, Bot, Cpu, Gpu, Loader2, Trash2 } from 'lucide-react';
import type { AiProcessTelemetryResponse, AiRuntimeTelemetry } from '../../shared/types';
import { formatMb } from '../../lib/format';
import type { LogsNavigationPreset } from '../../context/ServerHubContext';

interface GaugeProps {
  label: string;
  percent: number | null;
  valueText: string;
  subText: string;
  accentColor: string;
  unavailable?: boolean;
}

function RadialGauge({ label, percent, valueText, subText, accentColor, unavailable }: GaugeProps) {
  const size = 88;
  const strokeWidth = 7;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const dashOffset = circumference - (clamped / 100) * circumference;

  const activeStroke =
    unavailable || percent === null
      ? '#52525b'
      : percent >= 90
      ? '#f43f5e'
      : percent >= 75
      ? '#f59e0b'
      : accentColor;

  return (
    <div className="flex flex-col items-center gap-1.5 min-w-[116px]">
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--gauge-track)"
            strokeWidth={strokeWidth}
            strokeDasharray={unavailable ? '4 4' : undefined}
          />
          {!unavailable && percent !== null && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={activeStroke}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-[stroke-dashoffset,stroke] duration-500 ease-out"
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-1">
          <span
            className={`font-mono text-[14px] font-semibold tabular-nums leading-tight ${
              unavailable ? 'text-muted' : 'text-primary'
            }`}
          >
            {valueText}
          </span>
        </div>
      </div>
      <div className="text-center leading-tight">
        <div className="text-[11px] font-medium uppercase tracking-wider text-secondary">{label}</div>
        <div className="text-[11px] font-mono tabular-nums text-muted mt-0.5">{subText}</div>
      </div>
    </div>
  );
}

function RuntimeGaugeCard({
  data,
  accentColor,
  iconBg,
  isFiltered,
  onToggleFilter,
  onOpenLogs,
  unloadingModel,
  unloadingAll,
  onUnloadModel,
  onUnloadAll,
}: {
  data: AiRuntimeTelemetry;
  accentColor: string;
  iconBg: string;
  isFiltered: boolean;
  onToggleFilter: () => void;
  onOpenLogs?: (preset: LogsNavigationPreset) => void;
  unloadingModel?: string | null;
  unloadingAll?: boolean;
  onUnloadModel?: (model: string) => void;
  onUnloadAll?: () => void;
}) {
  const isOllama = data.id === 'ollama';
  const Icon = isOllama ? Bot : Cpu;

  const hasVramRatio =
    data.vramUsedMb !== null && data.vramTotalMb !== null && data.vramTotalMb > 0;
  const vramPercent = hasVramRatio ? (data.vramUsedMb! / data.vramTotalMb!) * 100 : null;
  const vramUnavailable = data.vramUsedMb === null;
  const vramValueText = vramUnavailable
    ? 'N/A'
    : vramPercent !== null
    ? `${vramPercent.toFixed(0)}%`
    : formatMb(data.vramUsedMb!);
  const vramSubText = vramUnavailable
    ? 'Unavailable'
    : data.vramTotalMb !== null && data.vramTotalMb > 0
    ? `${formatMb(data.vramUsedMb!)} / ${formatMb(data.vramTotalMb)}`
    : data.vramSource === 'ollama-api'
    ? `${formatMb(data.vramUsedMb!)} (Ollama)`
    : formatMb(data.vramUsedMb!);

  const cpuUnavailable = data.cpuPercent === null;
  const cpuValueText = cpuUnavailable ? 'N/A' : `${data.cpuPercent!.toFixed(1)}%`;
  const cpuSubText = cpuUnavailable
    ? data.processCount === 0
      ? 'No process'
      : 'Unavailable'
    : `${data.processCount} proc${data.processCount === 1 ? '' : 's'}${
        data.ramMb !== null ? ` · ${formatMb(data.ramMb)} RAM` : ''
      }`;

  const active = data.reachable || data.processCount > 0;
  const statusLabel = active
    ? data.processCount > 0
      ? `${data.processCount} active`
      : 'Endpoint online'
    : 'Offline';

  return (
    <div
      className={`rounded-xl border bg-surface/90 p-4 flex flex-col gap-3.5 transition-colors ${
        isFiltered ? 'border-accent/60' : 'border-border-subtle'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`inline-flex items-center justify-center w-9 h-9 rounded-xl border shrink-0 ${iconBg}`}>
            <Icon className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-semibold text-primary">{data.label}</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-secondary">
                <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-success' : 'bg-muted/50'}`} />
                {statusLabel}
              </span>
            </div>
            <div className="text-[11px] font-mono text-muted truncate selectable-text">{data.endpoint}</div>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleFilter}
          disabled={data.processCount === 0 && !isFiltered}
          className={`apple-btn text-[11px] px-2.5 py-1 rounded-md border shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-default ${
            isFiltered
              ? 'border-accent bg-accent/15 text-accent'
              : 'border-border-subtle bg-elevated/60 text-secondary hover:text-primary'
          }`}
        >
          {isFiltered ? 'Showing' : 'Filter'}
        </button>
      </div>

      <div className="flex items-center justify-around gap-4 py-1">
        <RadialGauge
          label="GPU VRAM"
          percent={vramPercent}
          valueText={vramValueText}
          subText={vramSubText}
          accentColor={accentColor}
          unavailable={vramUnavailable}
        />
        <div className="h-16 w-px bg-border-subtle/70 shrink-0" />
        <RadialGauge
          label="CPU Util"
          percent={cpuUnavailable ? null : Math.min(100, data.cpuPercent!)}
          valueText={cpuValueText}
          subText={cpuSubText}
          accentColor={accentColor}
          unavailable={cpuUnavailable}
        />
      </div>

      {data.loadedModels.length > 0 && (
        <div className="border-t border-border-subtle/70 pt-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[10px] uppercase tracking-wider text-muted font-medium">
              Loaded Models
            </div>
            {isOllama && data.loadedModels.length > 1 && onUnloadAll && (
              <button
                type="button"
                disabled={Boolean(unloadingAll || unloadingModel)}
                onClick={onUnloadAll}
                className="apple-btn text-[10px] font-medium px-1.5 py-0.5 rounded border border-border-subtle text-secondary hover:text-error hover:border-error/40 disabled:opacity-45 cursor-pointer inline-flex items-center gap-1"
              >
                {unloadingAll ? (
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                ) : (
                  <Trash2 className="w-2.5 h-2.5" />
                )}
                <span>Unload All</span>
              </button>
            )}
          </div>
          {data.loadedModels.map((model) => {
            const isBusy = Boolean(unloadingAll || unloadingModel === model.name);
            return (
              <div
                key={model.name}
                className="flex items-center justify-between gap-2 text-[12px] font-mono rounded-md px-1.5 py-1 hover:bg-elevated/45"
              >
                <span className="text-primary truncate selectable-text min-w-0">{model.name}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-secondary tabular-nums text-[11px]">
                    {model.sizeVramMb !== null ? `${formatMb(model.sizeVramMb)} VRAM` : 'Loaded'}
                    {model.gpuSharePercent !== null ? ` (${model.gpuSharePercent}%)` : ''}
                  </span>
                  {isOllama && onUnloadModel && (
                    <button
                      type="button"
                      disabled={Boolean(unloadingAll || unloadingModel)}
                      onClick={() => onUnloadModel(model.name)}
                      title={`Unload ${model.name} from memory to free VRAM`}
                      aria-label={`Unload model ${model.name}`}
                      className="apple-btn text-[10px] font-sans font-medium px-2 py-0.5 rounded border border-border-subtle bg-elevated/60 text-secondary hover:text-error hover:border-error/40 disabled:opacity-45 cursor-pointer inline-flex items-center gap-1"
                    >
                      {isBusy ? (
                        <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-2.5 h-2.5" />
                      )}
                      <span>Unload</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {data.vramAlert && data.vramAlert.level !== 'none' && (
        <div
          className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] leading-snug ${
            data.vramAlert.level === 'critical'
              ? 'border-error/40 bg-error/10 text-error'
              : 'border-warning/40 bg-warning/10 text-warning'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="flex-1">{data.vramAlert.message}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {isOllama && data.loadedModels.length > 0 && onUnloadAll && (
              <button
                type="button"
                disabled={Boolean(unloadingAll || unloadingModel)}
                onClick={onUnloadAll}
                className={`apple-btn text-[10px] font-medium px-2 py-0.5 rounded border cursor-pointer disabled:opacity-45 inline-flex items-center gap-1 ${
                  data.vramAlert.level === 'critical'
                    ? 'border-error/50 hover:bg-error/15'
                    : 'border-warning/50 hover:bg-warning/15'
                }`}
              >
                {unloadingAll && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                <span>Unload All</span>
              </button>
            )}
            {onOpenLogs && (
              <button
                type="button"
                onClick={() => onOpenLogs({ source: data.id, preset: 'oom' })}
                className={`apple-btn text-[10px] font-medium px-2 py-0.5 rounded border cursor-pointer ${
                  data.vramAlert.level === 'critical'
                    ? 'border-error/40 hover:bg-error/15'
                    : 'border-warning/40 hover:bg-warning/15'
                }`}
              >
                Logs
              </button>
            )}
          </div>
        </div>
      )}

      {data.recentOomWarning && (
        <div className="rounded-lg border border-error/40 bg-error/10 px-2.5 py-2 flex items-start justify-between gap-2 text-[11px] leading-snug text-error">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-medium">OOM / GPU memory warning in logs</div>
              <div className="font-mono text-[10px] text-error/90 truncate selectable-text">
                {data.recentOomWarning}
              </div>
            </div>
          </div>
          {onOpenLogs && (
            <button
              type="button"
              onClick={() => onOpenLogs({ source: data.id, preset: 'oom' })}
              className="apple-btn text-[10px] font-medium px-2 py-0.5 rounded border border-error/40 hover:bg-error/15 shrink-0 cursor-pointer"
            >
              Logs
            </button>
          )}
        </div>
      )}

      {data.note && (
        <div className="text-[11px] text-muted border-t border-border-subtle/60 pt-2 leading-snug">
          {data.note}
        </div>
      )}
    </div>
  );
}

export function AiTelemetryPanel({
  telemetry,
  runtimeFilter,
  onSelectRuntimeFilter,
  onOpenLogs,
  unloadingOllamaModel,
  unloadingAllOllama,
  onUnloadOllamaModel,
  onUnloadAllOllama,
}: {
  telemetry: AiProcessTelemetryResponse | null;
  runtimeFilter: 'all' | 'ollama' | 'llama-cpp';
  onSelectRuntimeFilter: (next: 'all' | 'ollama' | 'llama-cpp') => void;
  onOpenLogs?: (preset: LogsNavigationPreset) => void;
  unloadingOllamaModel?: string | null;
  unloadingAllOllama?: boolean;
  onUnloadOllamaModel?: (model: string) => void;
  onUnloadAllOllama?: () => void;
}) {
  if (!telemetry) return null;

  const primaryGpu = telemetry.gpus[0];
  const gpuSummary = telemetry.gpuAvailable
    ? telemetry.gpus.length === 1 && primaryGpu
      ? `${primaryGpu.name} · ${
          primaryGpu.vramUsedMb !== null && primaryGpu.vramTotalMb !== null
            ? `${formatMb(primaryGpu.vramUsedMb)} / ${formatMb(primaryGpu.vramTotalMb)} VRAM`
            : 'VRAM unavailable'
        }${primaryGpu.utilizationPercent !== null ? ` · ${primaryGpu.utilizationPercent.toFixed(0)}% GPU` : ''}`
      : `${telemetry.gpus.length} GPUs · ${
          telemetry.totalVramUsedMb !== null && telemetry.totalVramMb !== null
            ? `${formatMb(telemetry.totalVramUsedMb)} / ${formatMb(telemetry.totalVramMb)} total VRAM`
            : 'VRAM unavailable'
        }`
    : 'GPU telemetry unavailable (no nvidia-smi or rocm-smi detected)';

  return (
    <section className="space-y-2.5" aria-label="Local AI model compute telemetry">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2 text-[12px] font-medium text-secondary">
          <Gpu className="w-4 h-4 text-muted" />
          <span>Local AI Model Compute</span>
        </div>
        <div className="text-[11px] font-mono text-muted">{gpuSummary}</div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <RuntimeGaugeCard
          data={telemetry.ollama}
          accentColor="#14b8a6"
          iconBg="text-teal-700 dark:text-teal-300 bg-teal-500/12 border-teal-500/25"
          isFiltered={runtimeFilter === 'ollama'}
          onToggleFilter={() =>
            onSelectRuntimeFilter(runtimeFilter === 'ollama' ? 'all' : 'ollama')
          }
          onOpenLogs={onOpenLogs}
          unloadingModel={unloadingOllamaModel}
          unloadingAll={unloadingAllOllama}
          onUnloadModel={onUnloadOllamaModel}
          onUnloadAll={onUnloadAllOllama}
        />
        <RuntimeGaugeCard
          data={telemetry.llamaCpp}
          accentColor="#8b5cf6"
          iconBg="text-violet-700 dark:text-violet-300 bg-violet-500/12 border-violet-500/25"
          isFiltered={runtimeFilter === 'llama-cpp'}
          onToggleFilter={() =>
            onSelectRuntimeFilter(runtimeFilter === 'llama-cpp' ? 'all' : 'llama-cpp')
          }
          onOpenLogs={onOpenLogs}
        />
      </div>
    </section>
  );
}
