import React, { useMemo } from 'react';

interface AnsiStyle {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
}

const STANDARD_COLORS_DARK: Record<number, string> = {
  0: '#4b5563',
  1: '#f87171',
  2: '#4ade80',
  3: '#facc15',
  4: '#60a5fa',
  5: '#c084fc',
  6: '#22d3ee',
  7: '#e4e4e7',
  8: '#71717a',
  9: '#fca5a5',
  10: '#86efac',
  11: '#fde047',
  12: '#93c5fd',
  13: '#d8b4fe',
  14: '#67e8f9',
  15: '#ffffff',
};

const STANDARD_COLORS_LIGHT: Record<number, string> = {
  0: '#18181b',
  1: '#b91c1c',
  2: '#15803d',
  3: '#a16207',
  4: '#1d4ed8',
  5: '#7e22ce',
  6: '#0e7490',
  7: '#52525b',
  8: '#71717a',
  9: '#dc2626',
  10: '#16a34a',
  11: '#ca8a04',
  12: '#2563eb',
  13: '#9333ea',
  14: '#0891b2',
  15: '#09090b',
};

function xterm256ToHex(n: number, light: boolean): string {
  if (n < 16) {
    return (light ? STANDARD_COLORS_LIGHT : STANDARD_COLORS_DARK)[n] || '#e4e4e7';
  }
  if (n >= 232) {
    const gray = 8 + (n - 232) * 10;
    return `rgb(${gray}, ${gray}, ${gray})`;
  }
  const idx = n - 16;
  const r = Math.floor(idx / 36);
  const g = Math.floor((idx % 36) / 6);
  const b = idx % 6;
  const conv = (v: number) => (v === 0 ? 0 : 55 + v * 40);
  return `rgb(${conv(r)}, ${conv(g)}, ${conv(b)})`;
}

function applySgr(codes: number[], style: AnsiStyle, light: boolean): AnsiStyle {
  const next: AnsiStyle = { ...style };
  const palette = light ? STANDARD_COLORS_LIGHT : STANDARD_COLORS_DARK;
  let i = 0;
  if (codes.length === 0) return {};

  while (i < codes.length) {
    const c = codes[i];
    if (c === 0) {
      return {};
    } else if (c === 1) {
      next.bold = true;
    } else if (c === 2) {
      next.dim = true;
    } else if (c === 3) {
      next.italic = true;
    } else if (c === 4) {
      next.underline = true;
    } else if (c === 7) {
      next.inverse = true;
    } else if (c === 22) {
      next.bold = false;
      next.dim = false;
    } else if (c === 23) {
      next.italic = false;
    } else if (c === 24) {
      next.underline = false;
    } else if (c === 27) {
      next.inverse = false;
    } else if (c >= 30 && c <= 37) {
      next.fg = palette[c - 30];
    } else if (c === 39) {
      next.fg = undefined;
    } else if (c >= 40 && c <= 47) {
      next.bg = palette[c - 40];
    } else if (c === 49) {
      next.bg = undefined;
    } else if (c >= 90 && c <= 97) {
      next.fg = palette[c - 90 + 8];
    } else if (c >= 100 && c <= 107) {
      next.bg = palette[c - 100 + 8];
    } else if ((c === 38 || c === 48) && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
      const hex = xterm256ToHex(codes[i + 2], light);
      if (c === 38) next.fg = hex;
      else next.bg = hex;
      i += 2;
    } else if (
      (c === 38 || c === 48) &&
      codes[i + 1] === 2 &&
      codes[i + 4] !== undefined
    ) {
      const rgb = `rgb(${codes[i + 2]}, ${codes[i + 3]}, ${codes[i + 4]})`;
      if (c === 38) next.fg = rgb;
      else next.bg = rgb;
      i += 4;
    }
    i += 1;
  }
  return next;
}

function normalizeCarriageReturns(text: string): string {
  // Collapse `\r` progress-bar updates inside each line while preserving real newlines
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) return line;
      const parts = line.split('\r');
      return parts[parts.length - 1];
    })
    .join('\n');
}

interface Segment {
  text: string;
  style: AnsiStyle;
}

function parseAnsi(raw: string, light: boolean): Segment[] {
  const input = normalizeCarriageReturns(raw);
  // Match SGR color sequences and strip other common non-printable escape sequences (OSC, cursor moves)
  const re = /\x1b\[([0-9;]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
  const segments: Segment[] = [];
  let style: AnsiStyle = {};
  let lastIndex = 0;

  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    if (m.index > lastIndex) {
      segments.push({ text: input.slice(lastIndex, m.index), style });
    }
    if (m[2] === 'm') {
      const nums = m[1]
        ? m[1]
            .split(';')
            .map((v) => (v === '' ? 0 : Number(v)))
            .filter((n) => !Number.isNaN(n))
        : [0];
      style = applySgr(nums, style, light);
    }
    lastIndex = re.lastIndex;
  }
  if (lastIndex < input.length) {
    segments.push({ text: input.slice(lastIndex), style });
  }
  return segments;
}

export const AnsiOutput = React.memo(function AnsiOutput({
  text,
  light = false,
}: {
  text: string;
  light?: boolean;
}) {
  const segments = useMemo(() => parseAnsi(text, light), [text, light]);

  return (
    <>
      {segments.map((seg, idx) => {
        const hasStyle =
          seg.style.fg ||
          seg.style.bg ||
          seg.style.bold ||
          seg.style.dim ||
          seg.style.italic ||
          seg.style.underline ||
          seg.style.inverse;

        if (!hasStyle) return <React.Fragment key={idx}>{seg.text}</React.Fragment>;

        const className = [
          seg.style.bold ? 'font-semibold' : '',
          seg.style.dim ? 'opacity-55' : '',
          seg.style.italic ? 'italic' : '',
          seg.style.underline ? 'underline' : '',
          seg.style.inverse ? (light ? 'bg-zinc-900 text-zinc-50' : 'bg-zinc-100 text-zinc-950') : '',
        ]
          .filter(Boolean)
          .join(' ');

        return (
          <span
            key={idx}
            className={className || undefined}
            style={{
              color: seg.style.inverse ? undefined : seg.style.fg,
              backgroundColor: seg.style.inverse ? undefined : seg.style.bg,
            }}
          >
            {seg.text}
          </span>
        );
      })}
    </>
  );
});
