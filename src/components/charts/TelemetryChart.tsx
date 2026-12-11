import React, { useMemo, useState } from 'react';
import { formatTimestamp } from '../../lib/format';

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  values: number[];
  unit?: string;
}

export function TelemetryChart({
  title,
  subtitle,
  timestamps,
  series,
  maxY,
  unit = '%',
  height = 200,
}: {
  title: string;
  subtitle?: string;
  timestamps: string[];
  series: ChartSeries[];
  maxY?: number;
  unit?: string;
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 640;
  const padLeft = 42;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const computedMax = useMemo(() => {
    if (maxY !== undefined) return maxY;
    let peak = 10;
    for (const s of series) {
      for (const v of s.values) {
        if (v > peak) peak = v;
      }
    }
    return Math.ceil(peak * 1.15);
  }, [maxY, series]);

  const count = timestamps.length;

  const buildPath = (values: number[]) => {
    if (values.length === 0) return '';
    if (values.length === 1) {
      const y = padTop + plotH - (Math.min(computedMax, values[0]) / computedMax) * plotH;
      return `M ${padLeft} ${y} L ${padLeft + plotW} ${y}`;
    }
    return values
      .map((val, i) => {
        const x = padLeft + (i / (values.length - 1)) * plotW;
        const y = padTop + plotH - (Math.min(computedMax, Math.max(0, val)) / computedMax) * plotH;
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const buildArea = (values: number[]) => {
    if (values.length < 2) return '';
    const line = buildPath(values);
    const xEnd = padLeft + plotW;
    const yBase = padTop + plotH;
    return `${line} L ${xEnd.toFixed(1)} ${yBase.toFixed(1)} L ${padLeft.toFixed(1)} ${yBase.toFixed(1)} Z`;
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(computedMax * t));

  return (
    <div className="rounded-xl border border-border-subtle bg-surface p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-primary">{title}</h3>
          {subtitle && <p className="text-[12px] text-secondary">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {series.map((s) => {
            const latest =
              hoverIdx !== null && s.values[hoverIdx] !== undefined
                ? s.values[hoverIdx]
                : s.values[s.values.length - 1];
            return (
              <div key={s.id} className="flex items-center gap-2 text-[12px]">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
                <span className="text-secondary">{s.label}</span>
                <span className="font-mono tabular-nums font-medium text-primary">
                  {latest !== undefined ? `${latest.toFixed(1)}${s.unit || unit}` : '—'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {count === 0 ? (
        <div
          style={{ height }}
          className="flex items-center justify-center rounded-lg border border-dashed border-border-subtle text-[13px] text-muted"
        >
          Collecting telemetry samples...
        </div>
      ) : (
        <div className="relative w-full">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto overflow-visible select-none"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * width;
              const ratio = Math.min(1, Math.max(0, (relX - padLeft) / plotW));
              setHoverIdx(Math.min(count - 1, Math.max(0, Math.round(ratio * (count - 1)))));
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Horizontal grid & Y axis labels */}
            {yTicks.map((tick) => {
              const y = padTop + plotH - (tick / computedMax) * plotH;
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={padLeft + plotW}
                    y2={y}
                    stroke="var(--border-subtle)"
                    strokeWidth="1"
                    strokeDasharray={tick === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 4}
                    textAnchor="end"
                    fill="var(--text-muted)"
                    fontSize="10"
                    className="font-mono tabular-nums"
                  >
                    {tick}
                    {unit}
                  </text>
                </g>
              );
            })}

            {/* X axis start/mid/end labels */}
            {[0, Math.floor((count - 1) / 2), count - 1]
              .filter((v, idx, arr) => arr.indexOf(v) === idx)
              .map((idx) => {
                const x = count === 1 ? padLeft : padLeft + (idx / (count - 1)) * plotW;
                return (
                  <text
                    key={idx}
                    x={x}
                    y={height - 6}
                    textAnchor={idx === 0 ? 'start' : idx === count - 1 ? 'end' : 'middle'}
                    fill="var(--text-muted)"
                    fontSize="10"
                    className="font-mono tabular-nums"
                  >
                    {formatTimestamp(timestamps[idx], '24h')}
                  </text>
                );
              })}

            {/* Areas & Lines */}
            {series.map((s) => (
              <g key={s.id}>
                <path d={buildArea(s.values)} fill={s.color} fillOpacity="0.10" />
                <path
                  d={buildPath(s.values)}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            ))}

            {/* Hover crosshair */}
            {hoverIdx !== null && count > 0 && (
              <g>
                <line
                  x1={count === 1 ? padLeft : padLeft + (hoverIdx / (count - 1)) * plotW}
                  y1={padTop}
                  x2={count === 1 ? padLeft : padLeft + (hoverIdx / (count - 1)) * plotW}
                  y2={padTop + plotH}
                  stroke="var(--border-strong)"
                  strokeWidth="1"
                />
                {series.map((s) => {
                  const val = s.values[hoverIdx] ?? 0;
                  const x = count === 1 ? padLeft : padLeft + (hoverIdx / (count - 1)) * plotW;
                  const y =
                    padTop + plotH - (Math.min(computedMax, Math.max(0, val)) / computedMax) * plotH;
                  return (
                    <circle
                      key={s.id}
                      cx={x}
                      cy={y}
                      r="3.5"
                      fill={s.color}
                      stroke="var(--bg-surface)"
                      strokeWidth="1.5"
                    />
                  );
                })}
              </g>
            )}
          </svg>
        </div>
      )}
    </div>
  );
}
