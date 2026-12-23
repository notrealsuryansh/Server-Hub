import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ClipboardPaste,
  Copy,
  RotateCw,
  Search,
  Settings,
  TextSelect,
} from 'lucide-react';
import { isTauriRuntime } from '../../lib/tauriBridge';
import { useServerHub } from '../../context/ServerHubContext';

interface MenuState {
  x: number;
  y: number;
  hasSelection: boolean;
  isEditable: boolean;
  targetEl: HTMLElement | null;
}

export function DesktopContextMenu() {
  const { setRoute, openCommandPalette, refreshAll } = useServerHub();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const shouldIntercept = import.meta.env.PROD || isTauriRuntime();
    if (!shouldIntercept) return;

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable)
      );
      const selection = window.getSelection()?.toString() || '';
      const hasSelection = selection.trim().length > 0;

      const menuWidth = 210;
      const menuHeight = isEditable || hasSelection ? 260 : 190;
      const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuWidth - 8));
      const y = Math.min(e.clientY, Math.max(8, window.innerHeight - menuHeight - 8));

      setMenu({ x, y, hasSelection, isEditable, targetEl: target });
    };

    const close = () => setMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close();
      }
    };

    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, []);

  if (!menu) return null;

  const handleCopy = async () => {
    const selected = window.getSelection()?.toString() || '';
    if (selected) {
      try {
        await navigator.clipboard.writeText(selected);
      } catch {
        // ignore clipboard denial
      }
    }
    setMenu(null);
  };

  const handlePaste = async () => {
    const target = menu.targetEl;
    if (target && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      try {
        const text = await navigator.clipboard.readText();
        const start = target.selectionStart ?? target.value.length;
        const end = target.selectionEnd ?? target.value.length;
        const nextValue = target.value.slice(0, start) + text + target.value.slice(end);
        const proto =
          target instanceof HTMLInputElement
            ? window.HTMLInputElement.prototype
            : window.HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        setter?.call(target, nextValue);
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.focus();
      } catch {
        // ignore clipboard read denial
      }
    }
    setMenu(null);
  };

  const handleSelectAll = () => {
    const target = menu.targetEl;
    if (target && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      target.focus();
      target.select();
    } else if (target) {
      const range = document.createRange();
      range.selectNodeContents(target);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    setMenu(null);
  };

  const itemCls =
    'w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-[12px] text-primary hover:bg-hover transition-colors text-left cursor-pointer';

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: menu.x, top: menu.y }}
      className="fixed z-[120] w-[204px] p-1.5 rounded-xl desktop-glass-surface shadow-[0_18px_42px_rgba(0,0,0,0.58)] select-none"
    >
      {(menu.hasSelection || menu.isEditable) && (
        <>
          {menu.hasSelection && (
            <button type="button" role="menuitem" className={itemCls} onClick={() => void handleCopy()}>
              <span className="inline-flex items-center gap-2">
                <Copy className="w-3.5 h-3.5 text-secondary" />
                Copy
              </span>
              <span className="text-[10.5px] font-mono text-muted">Ctrl+C</span>
            </button>
          )}
          {menu.isEditable && (
            <button type="button" role="menuitem" className={itemCls} onClick={() => void handlePaste()}>
              <span className="inline-flex items-center gap-2">
                <ClipboardPaste className="w-3.5 h-3.5 text-secondary" />
                Paste
              </span>
              <span className="text-[10.5px] font-mono text-muted">Ctrl+V</span>
            </button>
          )}
          <button type="button" role="menuitem" className={itemCls} onClick={handleSelectAll}>
            <span className="inline-flex items-center gap-2">
              <TextSelect className="w-3.5 h-3.5 text-secondary" />
              Select All
            </span>
            <span className="text-[10.5px] font-mono text-muted">Ctrl+A</span>
          </button>
          <div className="my-1 h-px bg-border-subtle" />
        </>
      )}

      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => {
          openCommandPalette('');
          setMenu(null);
        }}
      >
        <span className="inline-flex items-center gap-2">
          <Search className="w-3.5 h-3.5 text-secondary" />
          Quick Search
        </span>
        <span className="text-[10.5px] font-mono text-muted">Ctrl+K</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => {
          void refreshAll();
          setMenu(null);
        }}
      >
        <span className="inline-flex items-center gap-2">
          <RotateCw className="w-3.5 h-3.5 text-secondary" />
          Refresh Telemetry
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => {
          window.history.back();
          setMenu(null);
        }}
      >
        <span className="inline-flex items-center gap-2">
          <ArrowLeft className="w-3.5 h-3.5 text-secondary" />
          Back
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => {
          window.history.forward();
          setMenu(null);
        }}
      >
        <span className="inline-flex items-center gap-2">
          <ArrowRight className="w-3.5 h-3.5 text-secondary" />
          Forward
        </span>
      </button>

      <div className="my-1 h-px bg-border-subtle" />

      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => {
          setRoute('settings');
          setMenu(null);
        }}
      >
        <span className="inline-flex items-center gap-2">
          <Settings className="w-3.5 h-3.5 text-secondary" />
          Settings
        </span>
        <span className="text-[10.5px] font-mono text-muted">Ctrl+,</span>
      </button>
    </div>
  );
}
