import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { SECTION_KINDS, defaultSectionColor, sectionKindFor, setSectionColors } from '@anthem/shared';
import { api } from './api';
import { useAuth } from './auth';
import { useToast } from './components/ui';

/**
 * Section colors (verse, chorus, bridge…) for the whole church. Loaded from Settings and
 * registered so groupColor() everywhere uses them; right-click any section label or chip to
 * change the color for that kind of section.
 */
interface SectionColorsValue {
  /** Changes whenever the colors change, so colored labels re-render. */
  version: number;
  openMenu: (event: MouseEvent, label: string) => void;
}

const SectionColorsContext = createContext<SectionColorsValue>({ version: 0, openMenu: () => undefined });

const SWATCHES = ['#a5d8ff', '#ffb3c1', '#ffd8a8', '#d0bfff', '#b2f2bb', '#99e9f2', '#c5cae9', '#e9d8c4', '#ffec99', '#fcc2d7', '#ced4da', '#96f2d7'];

export function SectionColorsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { notify } = useToast();
  const [colors, setColors] = useState<Record<string, string>>({});
  const [version, setVersion] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; kindId: string; kindName: string } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const canEdit = Boolean(user) && user?.role !== 'viewer';

  const apply = useCallback((next: Record<string, string>) => {
    setSectionColors(next);
    setColors(next);
    setVersion((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!user) return;
    api<{ settings: { sectionColors?: Record<string, string> } }>('/api/settings')
      .then((data) => apply(data.settings.sectionColors ?? {}))
      .catch(() => undefined);
  }, [user, apply]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      if (event.type === 'pointerdown' && menuRef.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  const openMenu = useCallback(
    (event: MouseEvent, label: string) => {
      if (!canEdit || !label.trim()) return;
      event.preventDefault();
      event.stopPropagation();
      const kind = sectionKindFor(label);
      setMenu({ x: Math.min(event.clientX, window.innerWidth - 230), y: Math.min(event.clientY, window.innerHeight - 190), kindId: kind.id, kindName: kind.name });
    },
    [canEdit],
  );

  const save = async (kindId: string, color: string | null) => {
    const next = { ...colors };
    if (color) next[kindId] = color.toLowerCase();
    else delete next[kindId];
    const previous = colors;
    apply(next);
    try {
      const data = await api<{ sectionColors: Record<string, string> }>('/api/settings/section-colors', { method: 'PUT', body: { colors: next } });
      apply(data.sectionColors);
    } catch (caught) {
      apply(previous);
      notify(caught instanceof Error ? caught.message : 'Could not save the section color.', 'error');
    }
  };

  // The custom picker fires while dragging: show it live, save once it settles.
  const customTimer = useRef<number | null>(null);
  const previewCustom = (kindId: string, color: string) => {
    apply({ ...colors, [kindId]: color.toLowerCase() });
    if (customTimer.current) window.clearTimeout(customTimer.current);
    customTimer.current = window.setTimeout(() => void save(kindId, color), 450);
  };

  const value = useMemo(() => ({ version, openMenu }), [version, openMenu]);
  const current = menu ? (colors[menu.kindId] ?? defaultSectionColor(menu.kindId)) : '#ffffff';

  return (
    <SectionColorsContext.Provider value={value}>
      {children}
      {menu ? (
        <div ref={menuRef} className="section-color-menu" role="menu" style={{ left: menu.x, top: menu.y }} aria-label={`${menu.kindName} color`}>
          <strong>{menu.kindName} color</strong>
          <small>Used for every {menu.kindName.toLowerCase()} label</small>
          <div className="section-color-swatches">
            {SWATCHES.map((swatch) => (
              <button
                type="button"
                key={swatch}
                role="menuitemradio"
                aria-checked={current === swatch}
                className={current === swatch ? 'active' : ''}
                style={{ background: swatch }}
                title={swatch}
                onClick={() => {
                  void save(menu.kindId, swatch);
                  setMenu(null);
                }}
              />
            ))}
          </div>
          <div className="section-color-row">
            <label>
              Custom
              <input type="color" value={current} onChange={(event) => previewCustom(menu.kindId, event.target.value)} />
            </label>
            <button
              type="button"
              className="button small ghost"
              disabled={!colors[menu.kindId]}
              onClick={() => {
                void save(menu.kindId, null);
                setMenu(null);
              }}
            >
              Reset to default
            </button>
          </div>
        </div>
      ) : null}
    </SectionColorsContext.Provider>
  );
}

export function useSectionColors() {
  return useContext(SectionColorsContext);
}

export { SECTION_KINDS };
