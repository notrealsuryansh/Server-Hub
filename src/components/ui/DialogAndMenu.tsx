import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-black/70 backdrop-blur-md apple-backdrop-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxWidth} rounded-[24px] liquid-glass-panel liquid-glass-modal shadow-2xl overflow-hidden flex flex-col max-h-[92vh] apple-modal-zoom`}
      >
        <div className="shrink-0 flex items-start justify-between gap-4 px-5 py-3.5 border-b border-border-subtle">
          <div>
            <h2 className="text-[16px] font-semibold text-primary">{title}</h2>
            {description && <p className="text-[12.5px] text-secondary mt-0.5">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="apple-btn apple-btn-ghost p-1.5 rounded-full text-muted hover:text-primary cursor-pointer"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>
        <div className="min-h-0 flex-1 px-5 py-3.5 overflow-y-auto overscroll-contain sidebar-flat-scroll">
          {children}
        </div>
        {footer && (
          <div className="shrink-0 flex items-center justify-end gap-2.5 px-5 py-3 border-t border-border-subtle bg-elevated/40">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export function ContextMenu({
  triggerIcon,
  triggerLabel = 'More options',
  items,
}: {
  triggerIcon: React.ReactNode;
  triggerLabel?: string;
  items: ContextMenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handleClick);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handleClick);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-flex">
      <button
        type="button"
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="apple-btn apple-btn-ghost inline-flex items-center justify-center h-7 px-2.5 text-[12px] rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
      >
        {triggerIcon}
      </button>
      {open && (
        <div
          role="menu"
          className="apple-menu-surface apple-popover-zoom origin-top-right absolute right-0 top-full mt-1.5 w-48 rounded-2xl p-1.5 z-50 space-y-0.5"
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              className={`apple-menu-item w-full flex items-center gap-2 px-2.5 py-1.5 text-[13px] text-left disabled:opacity-40 cursor-pointer ${
                item.danger
                  ? 'text-error hover:bg-error/14'
                  : 'text-primary'
              }`}
            >
              {item.icon && <span className="shrink-0">{item.icon}</span>}
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ResizableSplit({
  left,
  right,
  initialRightWidth = 380,
  minRightWidth = 300,
  maxRightWidth = 620,
}: {
  left: React.ReactNode;
  right: React.ReactNode;
  initialRightWidth?: number;
  minRightWidth?: number;
  maxRightWidth?: number;
}) {
  const [rightWidth, setRightWidth] = useState(initialRightWidth);
  const draggingRef = useRef(false);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(maxRightWidth, Math.max(minRightWidth, window.innerWidth - e.clientX - 24));
      setRightWidth(next);
    };
    const onUp = () => {
      draggingRef.current = false;
      document.body.style.cursor = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [maxRightWidth, minRightWidth]);

  return (
    <div className="flex flex-col lg:flex-row gap-4 min-h-0 items-stretch">
      <div className="flex-1 min-w-0">{left}</div>
      <div
        role="separator"
        aria-orientation="vertical"
        onMouseDown={() => {
          draggingRef.current = true;
          document.body.style.cursor = 'col-resize';
        }}
        className="hidden lg:flex w-1.5 cursor-col-resize items-center justify-center rounded-full hover:bg-accent/40 transition-colors shrink-0"
        title="Drag to resize panel"
      />
      <div className="w-full lg:shrink-0" style={{ width: typeof window !== 'undefined' && window.innerWidth >= 1024 ? rightWidth : undefined }}>
        {right}
      </div>
    </div>
  );
}
