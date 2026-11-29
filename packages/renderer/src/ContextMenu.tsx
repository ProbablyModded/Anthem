import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * One right-click menu for the web editor and the presenter: styled with the app's CSS
 * variables, keyboard accessible (arrows, Home/End, Enter/Space, Right/Left for submenus, Esc),
 * closes on click-away, blur, scroll or resize, and replaces the browser's own menu wherever
 * it is used. Destructive items can ask for confirmation.
 */
export interface ContextMenuItem {
  label: string;
  /** Shown on the right (e.g. a shortcut or the current value). */
  hint?: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Red, and normally last. */
  danger?: boolean;
  /** Asks this question (window.confirm) before running. */
  confirm?: string;
  checked?: boolean;
  /** A color swatch shown before the label. */
  swatch?: string;
  onSelect?: () => void;
  submenu?: ContextMenuEntry[];
}

export type ContextMenuEntry = ContextMenuItem | 'separator' | { heading: string };

interface OpenMenu {
  x: number;
  y: number;
  items: ContextMenuEntry[];
}

const ContextMenuContext = createContext<{ open: (event: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: ContextMenuEntry[]) => void } | null>(null);

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const open = useCallback((event: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: ContextMenuEntry[]) => {
    event.preventDefault?.();
    event.stopPropagation?.();
    if (items.length === 0) return;
    setMenu({ x: event.clientX, y: event.clientY, items });
  }, []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <ContextMenuContext.Provider value={value}>
      <style>{CONTEXT_MENU_CSS}</style>
      {children}
      {menu ? <MenuPanel x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} root /> : null}
    </ContextMenuContext.Provider>
  );
}

/**
 * Returns a handler for onContextMenu. Without a provider it does nothing, so the browser's
 * own menu shows (components stay usable outside the editor).
 */
export function useContextMenu() {
  const context = useContext(ContextMenuContext);
  return useCallback(
    (event: ReactMouseEvent | { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: ContextMenuEntry[] | (() => ContextMenuEntry[])) => {
      if (!context) return;
      context.open(event, typeof items === 'function' ? items() : items);
    },
    [context],
  );
}

function isItem(entry: ContextMenuEntry): entry is ContextMenuItem {
  return typeof entry === 'object' && 'label' in entry;
}

function MenuPanel({
  x,
  y,
  items,
  onClose,
  root = false,
  onBack,
}: {
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
  root?: boolean;
  onBack?: () => void;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  const [active, setActive] = useState(() => items.findIndex((entry) => isItem(entry) && !entry.disabled));
  const [sub, setSub] = useState<{ index: number; x: number; y: number } | null>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  // Keep the menu on screen.
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const left = Math.max(4, Math.min(x, window.innerWidth - rect.width - 4));
    const top = Math.max(4, Math.min(y, window.innerHeight - rect.height - 4));
    setPosition({ left, top });
  }, [x, y, items]);

  useEffect(() => {
    if (active >= 0) buttons.current[active]?.focus();
  }, [active]);

  useEffect(() => {
    if (!root) return;
    const away = (event: Event) => {
      const target = event.target as Node | null;
      if (target && document.querySelector('[data-anthem-context-menu]')?.contains(target)) return;
      if (target instanceof Element && target.closest('[data-anthem-context-menu]')) return;
      onClose();
    };
    const close = () => onClose();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', away, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', away, true);
    };
  }, [root, onClose]);

  const run = (entry: ContextMenuItem, index: number) => {
    if (entry.disabled) return;
    if (entry.submenu) {
      const rect = buttons.current[index]?.getBoundingClientRect();
      setSub({ index, x: rect ? rect.right - 2 : x, y: rect ? rect.top - 4 : y });
      return;
    }
    if (entry.confirm && !window.confirm(entry.confirm)) return;
    onClose();
    entry.onSelect?.();
  };

  const move = (step: number) => {
    const count = items.length;
    let next = active;
    for (let tries = 0; tries < count; tries += 1) {
      next = (next + step + count) % count;
      const entry = items[next]!;
      if (isItem(entry) && !entry.disabled) break;
    }
    setActive(next);
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (sub) return;
    if (event.key === 'ArrowDown') move(1);
    else if (event.key === 'ArrowUp') move(-1);
    else if (event.key === 'Home') {
      setActive(items.findIndex((entry) => isItem(entry) && !entry.disabled));
    } else if (event.key === 'End') {
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const entry = items[index]!;
        if (isItem(entry) && !entry.disabled) {
          setActive(index);
          break;
        }
      }
    } else if (event.key === 'Escape') {
      if (onBack) onBack();
      else onClose();
    } else if (event.key === 'ArrowLeft' && onBack) onBack();
    else if ((event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') && active >= 0) {
      const entry = items[active]!;
      if (isItem(entry) && (event.key !== 'ArrowRight' || entry.submenu)) run(entry, active);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const content = (
    <div
      ref={panel}
      className="anthem-context-menu"
      role="menu"
      data-anthem-context-menu=""
      style={{ position: 'fixed', left: position.left, top: position.top, zIndex: 3000 }}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {items.map((entry, index) => {
        if (entry === 'separator') return <div key={`s${index}`} className="anthem-context-separator" role="separator" />;
        if (!isItem(entry)) return <div key={`h${index}`} className="anthem-context-heading">{entry.heading}</div>;
        return (
          <button
            type="button"
            key={`${entry.label}-${index}`}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            role={entry.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={entry.checked}
            aria-haspopup={entry.submenu ? 'menu' : undefined}
            aria-expanded={entry.submenu ? sub?.index === index : undefined}
            disabled={entry.disabled}
            tabIndex={index === active ? 0 : -1}
            className={`anthem-context-item${entry.danger ? ' danger' : ''}${index === active ? ' active' : ''}`}
            onMouseEnter={() => {
              setActive(index);
              if (entry.submenu && !entry.disabled) run(entry, index);
              else if (sub && sub.index !== index) setSub(null);
            }}
            onClick={() => run(entry, index)}
          >
            <span className="anthem-context-icon" aria-hidden="true">
              {entry.swatch ? <i style={{ background: entry.swatch }} /> : entry.checked ? '✓' : entry.icon ?? null}
            </span>
            <span className="anthem-context-label">{entry.label}</span>
            {entry.hint ? <span className="anthem-context-hint">{entry.hint}</span> : null}
            {entry.submenu ? <span className="anthem-context-arrow" aria-hidden="true">›</span> : null}
          </button>
        );
      })}
      {sub && isItem(items[sub.index]!) ? (
        <MenuPanel
          x={sub.x}
          y={sub.y}
          items={(items[sub.index] as ContextMenuItem).submenu ?? []}
          onClose={onClose}
          onBack={() => {
            const index = sub.index;
            setSub(null);
            buttons.current[index]?.focus();
          }}
        />
      ) : null}
    </div>
  );
  return root ? createPortal(content, document.body) : content;
}

/** Default look; apps can restyle the classes. Uses the app's CSS variables when present. */
export const CONTEXT_MENU_CSS = `
.anthem-context-menu { min-width: 200px; max-width: 320px; padding: 5px; border-radius: 9px; background: var(--panel-2, #151a24); color: var(--text, #e7ebf3); border: 1px solid var(--border, rgba(255,255,255,0.12)); box-shadow: 0 16px 40px rgba(0,0,0,0.5); font: 12.5px/1.3 system-ui, "Segoe UI", sans-serif; display: flex; flex-direction: column; outline: none; }
.anthem-context-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.anthem-context-item.active, .anthem-context-item:focus-visible { background: var(--panel-3, rgba(255,255,255,0.08)); outline: none; }
.anthem-context-item:disabled { opacity: 0.4; cursor: default; }
.anthem-context-item.danger { color: var(--danger, #f87171); }
.anthem-context-icon { width: 16px; display: inline-flex; justify-content: center; flex: none; opacity: 0.85; }
.anthem-context-icon i { width: 12px; height: 12px; border-radius: 3px; display: block; border: 1px solid rgba(255,255,255,0.25); }
.anthem-context-label { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.anthem-context-hint { color: var(--muted, #8b93a7); font-size: 11px; }
.anthem-context-arrow { color: var(--muted, #8b93a7); }
.anthem-context-separator { height: 1px; margin: 4px 6px; background: var(--border, rgba(255,255,255,0.12)); }
.anthem-context-heading { padding: 5px 8px 2px; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted, #8b93a7); }
.anthem-context-menu .anthem-context-menu { position: fixed; }
`;
