import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Loader2,
  Search,
  Square,
  X,
  XCircle,
} from 'lucide-react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
  size?: 'xs' | 'sm' | 'md';
  loading?: boolean;
  icon?: React.ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  icon,
  children,
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  const sizeClass =
    size === 'xs'
      ? 'h-7 px-3 text-[12px] gap-1.5 rounded-full'
      : size === 'sm'
      ? 'h-8 px-3.5 text-[13px] gap-1.5 rounded-full'
      : 'h-9 px-4 text-[13px] gap-2 rounded-full';

  const variantClass =
    variant === 'primary'
      ? 'apple-btn-primary'
      : variant === 'danger'
      ? 'apple-btn-danger'
      : variant === 'outline'
      ? 'apple-btn-outline'
      : variant === 'ghost'
      ? 'apple-btn-ghost'
      : 'apple-btn-secondary';

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`apple-btn inline-flex items-center justify-center font-medium whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 disabled:pointer-events-none cursor-pointer ${sizeClass} ${variantClass} ${className}`}
      {...props}
    >
      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : icon ? <span className="shrink-0 flex items-center">{icon}</span> : null}
      {children}
    </button>
  );
}

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  mono?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, mono = false, className = '', id, ...props },
  ref
) {
  const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);
  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && (
        <label htmlFor={inputId} className="text-[13px] font-medium text-primary">
          {label}
        </label>
      )}
      <input
        ref={ref}
        id={inputId}
        className={`h-9 w-full rounded-lg bg-elevated border px-3 text-[13px] text-primary placeholder:text-muted transition-colors focus:outline-none focus:border-accent ${
          error ? 'border-error' : 'border-border-subtle hover:border-border-strong'
        } ${mono ? 'font-mono' : ''} ${className}`}
        {...props}
      />
      {error ? (
        <span className="text-[12px] text-error">{error}</span>
      ) : hint ? (
        <span className="text-[12px] text-muted">{hint}</span>
      ) : null}
    </div>
  );
});

export interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  shortcut?: string;
  className?: string;
  mono?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  ariaLabel?: string;
}

export function SearchField({
  value,
  onChange,
  placeholder = 'Search...',
  shortcut,
  className = '',
  mono = false,
  inputRef,
  ariaLabel,
}: SearchFieldProps) {
  return (
    <div className={`relative flex items-center ${className}`}>
      <Search className="w-4 h-4 text-muted absolute left-3.5 pointer-events-none z-10" />
      <input
        ref={inputRef}
        type="text"
        aria-label={ariaLabel || placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`h-9 w-full rounded-full liquid-glass-search-well pl-9 ${
          value || shortcut ? 'pr-16' : 'pr-3.5'
        } text-[13px] text-primary placeholder:text-muted transition-colors focus:outline-none focus:border-accent ${
          mono ? 'font-mono' : ''
        }`}
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="apple-btn apple-btn-ghost absolute right-2 p-1 rounded-full text-muted hover:text-primary cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      ) : shortcut ? (
        <kbd className="absolute right-2.5 px-2 py-0.5 text-[11px] font-mono text-muted bg-elevated/80 border border-border-subtle rounded-full pointer-events-none">
          {shortcut}
        </kbd>
      ) : null}
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  label?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

export function Select({
  value,
  onChange,
  options,
  label,
  disabled,
  className = '',
  ariaLabel,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const toggleMenu = () => {
    if (!open && rootRef.current) {
      const rect = rootRef.current.getBoundingClientRect();
      setAlignRight(rect.left > window.innerWidth * 0.55);
      setOpenUp(window.innerHeight - rect.bottom < 220 && rect.top > 240);
    }
    setOpen((prev) => !prev);
  };

  const currentOption = options.find((opt) => opt.value === value) || options[0];

  return (
    <div ref={rootRef} className={`flex flex-col gap-1.5 relative ${className}`}>
      {label && <span className="text-[13px] font-medium text-primary">{label}</span>}
      <div className="relative">
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={ariaLabel || label || 'Select option'}
          disabled={disabled}
          onClick={toggleMenu}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!options.length) return;
              const idx = Math.max(0, options.findIndex((o) => o.value === value));
              const nextIdx =
                e.key === 'ArrowDown'
                  ? (idx + 1) % options.length
                  : (idx - 1 + options.length) % options.length;
              onChange(options[nextIdx].value);
            }
          }}
          className="apple-select-trigger apple-btn h-9 w-full rounded-full pl-3.5 pr-8 text-[13px] text-primary text-left flex items-center justify-between focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 cursor-pointer"
        >
          <span className="truncate">{currentOption ? currentOption.label : 'Select...'}</span>
          <ChevronDown
            className={`w-4 h-4 text-muted absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>

        {open && (
          <div
            role="listbox"
            aria-label={ariaLabel || label || 'Options'}
            className={`apple-menu-surface apple-popover-zoom absolute ${
              alignRight ? 'right-0' : 'left-0'
            } ${
              openUp ? 'bottom-full mb-1.5 origin-bottom' : 'top-full mt-1.5 origin-top'
            } rounded-2xl p-1.5 z-50 max-h-72 overflow-y-auto min-w-full w-max max-w-[280px] space-y-0.5`}
          >
            {options.map((opt, idx) => {
              const selected = opt.value === value;
              return (
                <button
                  key={`${opt.value}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-selected={selected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`apple-menu-item w-full flex items-center justify-between gap-3 px-2.5 py-1.5 text-[13px] text-left whitespace-nowrap cursor-pointer ${
                    selected ? 'text-primary font-medium' : 'text-secondary hover:text-primary'
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {selected && <Check className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  disabled?: boolean;
  ariaLabel?: string;
}

export function Checkbox({ checked, onChange, label, disabled = false, ariaLabel }: CheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel || label || 'Checkbox'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 text-[13px] text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 cursor-pointer"
    >
      <span
        className={`apple-checkbox w-4 h-4 rounded-[5px] flex items-center justify-center border shrink-0 ${
          checked
            ? 'bg-[var(--accent-fill)] border-transparent text-[var(--accent-contrast)] shadow-sm'
            : 'bg-elevated border-border-strong text-transparent hover:border-secondary'
        }`}
      >
        <Check className="w-3 h-3 stroke-[2.6]" />
      </span>
      {label && <span>{label}</span>}
    </button>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  ariaLabel?: string;
}

export function Switch({ checked, onChange, disabled = false, label, ariaLabel }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || label || 'Toggle switch'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`apple-btn relative inline-flex h-[24px] w-11 shrink-0 items-center rounded-full border transition-[background-color,border-color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 cursor-pointer ${
        checked
          ? 'bg-[var(--accent-fill)] border-white/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]'
          : 'bg-[var(--glass-pill-bg)] border-[var(--glass-border)]'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-[18px] w-[18px] rounded-full bg-gradient-to-b from-white to-white/90 shadow-[0_2px_6px_rgba(0,0,0,0.32),inset_0_1px_0_#ffffff] transition-transform duration-150 ${
          checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

export interface TabItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  count?: number;
}

export function Tabs({
  tabs,
  activeId,
  onChange,
  variant = 'underline',
}: {
  tabs: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  variant?: 'underline' | 'segmented';
}) {
  if (variant === 'segmented') {
    return (
      <div className="apple-segment-group">
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <button
              key={tab.id}
              type="button"
              data-active={active}
              onClick={() => onChange(tab.id)}
              className={`apple-segment-item inline-flex items-center gap-1.5 h-7 px-3 text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'text-primary' : 'text-secondary hover:text-primary'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              {tab.count !== undefined && (
                <span className="text-[11px] font-mono tabular-nums text-muted">({tab.count})</span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 border-b border-border-subtle overflow-x-auto">
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`apple-btn inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium whitespace-nowrap shrink-0 border-b-2 rounded-t-lg cursor-pointer ${
              active
                ? 'border-accent text-primary bg-elevated/35'
                : 'border-transparent text-secondary hover:text-primary hover:bg-hover/40'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span className="text-[11px] font-mono tabular-nums text-muted">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Tooltip({ content, children }: { content: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open && (
        <div
          role="tooltip"
          className="liquid-glass-panel apple-popover-zoom origin-bottom absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-3 py-1 rounded-full border text-[12px] text-primary whitespace-nowrap z-50 pointer-events-none"
        >
          {content}
        </div>
      )}
    </div>
  );
}

export function StatusIndicator({
  status,
  label,
}: {
  status: 'running' | 'online' | 'stopped' | 'offline' | 'warning' | 'error' | 'unknown';
  label?: string;
}) {
  const map = {
    running: { color: 'text-success', Icon: CheckCircle2, text: label || 'Running' },
    online: { color: 'text-success', Icon: CheckCircle2, text: label || 'Online' },
    stopped: { color: 'text-muted', Icon: Square, text: label || 'Stopped' },
    offline: { color: 'text-error', Icon: XCircle, text: label || 'Offline' },
    warning: { color: 'text-warning', Icon: AlertTriangle, text: label || 'Warning' },
    error: { color: 'text-error', Icon: XCircle, text: label || 'Error' },
    unknown: { color: 'text-muted', Icon: CircleDashed, text: label || 'Unchecked' },
  };
  const cfg = map[status];
  const Icon = cfg.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap ${cfg.color}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{cfg.text}</span>
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  primaryAction,
  secondaryAction,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  primaryAction?: React.ReactNode;
  secondaryAction?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center rounded-xl border border-border-subtle bg-surface px-6 py-14">
      <div className="w-11 h-11 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center text-secondary mb-4">
        {icon}
      </div>
      <h3 className="text-[16px] font-semibold text-primary mb-1.5">{title}</h3>
      <p className="text-[13px] text-secondary max-w-md mb-6 leading-relaxed">{description}</p>
      {(primaryAction || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {primaryAction}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`skeleton-shimmer rounded-md bg-elevated/85 border border-border-subtle/50 ${className}`}
    />
  );
}

export function StatCardsSkeleton({
  count = 4,
  columnsClassName = 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4',
}: {
  count?: number;
  columnsClassName?: string;
}) {
  return (
    <div aria-busy="true" aria-label="Loading summary metrics" className={`grid gap-3.5 ${columnsClassName}`}>
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-4 w-4 rounded-md" />
          </div>
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-3 w-32" />
        </div>
      ))}
    </div>
  );
}

export function ListRowsSkeleton({
  rows = 5,
  compact = false,
}: {
  rows?: number;
  compact?: boolean;
}) {
  const widths = ['w-3/5', 'w-2/3', 'w-1/2', 'w-4/5', 'w-3/4'];
  return (
    <div aria-busy="true" aria-label="Loading list" className="divide-y divide-border-subtle">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className={`flex items-center justify-between gap-3 ${compact ? 'py-2' : 'py-3'}`}>
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={`h-3.5 ${widths[idx % widths.length]}`} />
            <Skeleton className="h-2.5 w-2/5" />
          </div>
          <Skeleton className="h-3.5 w-14 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function PanelSkeleton({
  lines = 5,
  heightClass = 'min-h-[210px]',
}: {
  lines?: number;
  heightClass?: string;
}) {
  const widths = ['w-4/5', 'w-3/5', 'w-11/12', 'w-2/3', 'w-3/4'];
  return (
    <div
      aria-busy="true"
      aria-label="Loading panel"
      className={`rounded-xl border border-border-subtle bg-surface p-4 flex flex-col justify-between gap-3 ${heightClass}`}
    >
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-3.5 w-20" />
      </div>
      <div className="space-y-2.5 flex-1 flex flex-col justify-center">
        {Array.from({ length: lines }).map((_, idx) => (
          <Skeleton key={idx} className={`h-3 ${widths[idx % widths.length]}`} />
        ))}
      </div>
    </div>
  );
}

export function SettingsRow({
  label,
  description,
  children,
  icon,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 border-b border-border-subtle last:border-b-0">
      <div className="flex items-start gap-3 min-w-0 max-w-lg">
        {icon && <span className="mt-0.5 text-muted shrink-0">{icon}</span>}
        <div className="min-w-0">
          <div className="text-[14px] font-medium text-primary">{label}</div>
          {description && (
            <div className="text-[13px] text-secondary mt-0.5 leading-snug">{description}</div>
          )}
        </div>
      </div>
      <div className="shrink-0 flex items-center gap-2 sm:justify-end">{children}</div>
    </div>
  );
}

export function FilterBar({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 ${className}`}>
      {children}
    </div>
  );
}
