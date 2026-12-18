import React, { useMemo, useState } from 'react';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { formatTimestamp } from '../../lib/format';
import { Skeleton } from '../ui/Primitives';

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  values: number[];
  unit?: string;
}

const ZOOM_STEPS = [1, 1.5, 2, 3, 4];

export const TelemetryChart = React.memo(function TelemetryChart({
  title,
  subtitle,
  timestamps,
  series,
  maxY,
  unit = '%',
  height = 200,
  loading = false,
}: {
  title: string;
  subtitle?: string;
  timestamps: string[];
  series: ChartSeries[];
  maxY?: number;
  unit?: string;
  height?: number;
  loading?: boolean;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [zoomFactor, setZoomFactor] = useState<number>(1);
  const [panRatio, setPanRatio] = useState<number>(1);

  const width = 640;
  const padLeft = 42;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const totalCount = timestamps.length;
  const canZoom = totalCount >= 8;

  const windowSlice = useMemo(() => {
    if (!canZoom || zoomFactor <= 1) {
      return { start: 0, end: totalCount };
    }
    const visibleCount = Math.max(6, Math.round(totalCount / zoomFactor));
    const maxStart = Math.max(0, totalCount - visibleCount);
    const start = Math.min(maxStart, Math.max(0, Math.round(maxStart * panRatio)));
    return { start, end: Math.min(totalCount, start + visibleCount) };
  }, [canZoom, panRatio, totalCount, zoomFactor]);

  const visibleTimestamps = useMemo(
    () => timestamps.slice(windowSlice.start, windowSlice.end),
    [timestamps, windowSlice.end, windowSlice.start]
  );

  const visibleSeries = useMemo(
    () =>
      series.map((s) => ({
        ...s,
        values: s.values.slice(windowSlice.start, windowSlice.end),
      })),
    [series, windowSlice.end, windowSlice.start]
  );

  const computedMax = useMemo(() => {
    if (maxY !== undefined) return maxY;
    let peak = 10;
    for (const s of visibleSeries) {
      for (const v of s.values) {
        if (v > peak) peak = v;
      }
    }
    return Math.ceil(peak * 1.15);
  }, [maxY, visibleSeries]);

  const count = visibleTimestamps.length;

  const stepZoom = (dir: 1 | -1, focusRatio = 1) => {
    if (!canZoom) return;
    const curIdx = ZOOM_STEPS.findIndex((z) => z >= zoomFactor);
    const safeIdx = curIdx === -1 ? 0 : curIdx;
    const nextIdx = Math.min(ZOOM_STEPS.length - 1, Math.max(0, safeIdx + dir));
    const nextZoom = ZOOM_STEPS[nextIdx];
    setZoomFactor(nextZoom);
    if (nextZoom <= 1) {
      setPanRatio(1);
    } else {
      setPanRatio((prev) => (zoomFactor <= 1 ? focusRatio : prev));
    }
    setHoverIdx(null);
  };

  const resetZoom = () => {
    setZoomFactor(1);
    setPanRatio(1);
    setHoverIdx(null);
  };

  const seriesPaths = useMemo(() => {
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

    return visibleSeries.map((s) => {
      const linePath = buildPath(s.values);
      let areaPath = '';
      if (s.values.length >= 2) {
        const xEnd = padLeft + plotW;
        const yBase = padTop + plotH;
        areaPath = `${linePath} L ${xEnd.toFixed(1)} ${yBase.toFixed(1)} L ${padLeft.toFixed(1)} ${yBase.toFixed(1)} Z`;
      }
      return {
        id: s.id,
        color: s.color,
        linePath,
        areaPath,
      };
    });
  }, [computedMax, padLeft, padTop, plotH, plotW, visibleSeries]);

  const yTicks = useMemo(
    () => [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(computedMax * t)),
    [computedMax]
  );

  return (
    <div className="rounded-xl border border-border-subtle bg-surface p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-primary">{title}</h3>
          {subtitle && <p className="text-[12px] text-secondary">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {visibleSeries.map((s) => {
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

          {canZoom && (
            <div className="apple-segment-group">
              <button
                type="button"
                aria-label={`Zoom out ${title}`}
                title="Zoom out chart"
                disabled={zoomFactor <= 1}
                onClick={() => stepZoom(-1)}
                className="apple-btn apple-btn-ghost p-1 rounded-full disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 font-mono tabular-nums text-[11px] text-secondary min-w-[34px] text-center">
                {zoomFactor === 1 ? '1x' : `${zoomFactor}x`}
              </span>
              <button
                type="button"
                aria-label={`Zoom in ${title}`}
                title="Zoom in chart"
                disabled={zoomFactor >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
                onClick={() => stepZoom(1)}
                className="apple-btn apple-btn-ghost p-1 rounded-full disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              {zoomFactor > 1 && (
                <button
                  type="button"
                  aria-label={`Reset zoom ${title}`}
                  title="Reset zoom"
                  onClick={resetZoom}
                  className="apple-btn apple-btn-ghost p-1 rounded-full cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {loading && count === 0 ? (
        <div
          aria-busy="true"
          aria-label={`Loading ${title}`}
          style={{ height }}
          className="rounded-lg border border-border-subtle/70 bg-elevated/25 p-3 flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-2.5 w-10" />
            <Skeleton className="h-2.5 w-24" />
          </div>
          <div className="flex items-end gap-1.5 flex-1 py-2">
            {[
              'h-[28%]',
              'h-[42%]',
              'h-[35%]',
              'h-[58%]',
              'h-[48%]',
              'h-[66%]',
              'h-[52%]',
              'h-[74%]',
              'h-[62%]',
              'h-[54%]',
              'h-[68%]',
              'h-[44%]',
            ].map((hClass, idx) => (
              <div key={idx} className="flex-1 h-full flex items-end">
                <Skeleton className={`w-full rounded-sm ${hClass}`} />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between">
            <Skeleton className="h-2.5 w-14" />
            <Skeleton className="h-2.5 w-14" />
            <Skeleton className="h-2.5 w-14" />
          </div>
        </div>
      ) : count === 0 ? (
        <div
          style={{ height }}
          className="flex items-center justify-center rounded-lg border border-dashed border-border-subtle text-[13px] text-muted"
        >
          Collecting telemetry samples...
        </div>
      ) : (
        <div className="space-y-2">
          <div className="relative w-full">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="w-full h-auto overflow-visible select-none apple-surface-zoom"
              onWheel={(e) => {
                if (!canZoom) return;
                if (!e.ctrlKey && !e.metaKey && zoomFactor === 1) return;
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * width;
                const focus = Math.min(1, Math.max(0, (relX - padLeft) / plotW));
                stepZoom(e.deltaY < 0 ? 1 : -1, focus);
              }}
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
                      {formatTimestamp(visibleTimestamps[idx], '24h')}
                    </text>
                  );
                })}

              {/* Areas & Lines */}
              {seriesPaths.map((s) => (
                <g key={s.id}>
                  <path d={s.areaPath} fill={s.color} fillOpacity="0.10" />
                  <path
                    d={s.linePath}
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
                  {visibleSeries.map((s) => {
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

          {zoomFactor > 1 && (
            <div className="flex items-center gap-3 pt-0.5">
              <span className="text-[11px] font-mono tabular-nums text-muted shrink-0">
                Window {windowSlice.start + 1}–{windowSlice.end} / {totalCount}
              </span>
              <input
                type="range"
                aria-label={`Pan ${title} window`}
                min={0}
                max={100}
                value={Math.round(panRatio * 100)}
                onChange={(e) => setPanRatio(Number(e.target.value) / 100)}
                className="apple-range-slider flex-1 cursor-pointer"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
});
