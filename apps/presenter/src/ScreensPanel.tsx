import { useMemo, useState } from 'react';
import { AlertTriangle, Copy, Info, MonitorCog, ScanEye, X } from 'lucide-react';
import type { DisplayInfo, ScreenAspect, ScreenFit, ScreenRole, ScreenRoles, ScreenSetupIds } from '@anthem/shared';
import {
  SCREEN_ASPECT_OPTIONS,
  SCREEN_FIT_OPTIONS,
  SCREEN_ROLE_OPTIONS,
  idsFromRoles,
  nearestAspect,
  rolesFromIds,
  setScreenRole,
  validateScreenRoles,
} from '@anthem/shared';

/** Displays numbered left to right, then top to bottom: the numbers Identify shows. */
export function numberDisplays(displays: DisplayInfo[]): Array<{ display: DisplayInfo; number: number }> {
  return [...displays]
    .sort((a, b) => a.x - b.x || a.y - b.y)
    .map((display, index) => ({ display, number: index + 1 }));
}

export function roleLabel(role: ScreenRole): string {
  return SCREEN_ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role;
}

interface ScreensPanelProps {
  displays: DisplayInfo[];
  ids: ScreenSetupIds;
  /** Called with a valid setup; the caller applies it right away. */
  onApply: (next: ScreenSetupIds) => void;
  onIdentify: () => void;
  onClose: () => void;
  stageUrl?: string | null;
  remoteUrl?: string | null;
  onCopy: (text: string, what: string) => void;
  /** Per-screen shape and fit, by display id. */
  shapes: Record<string, { aspect?: ScreenAspect; fit?: ScreenFit } | undefined>;
  onShapeChange: (displayId: number, patch: { aspect?: ScreenAspect; fit?: ScreenFit }) => void;
}

export function ScreensPanel({
  displays,
  ids,
  onApply,
  onIdentify,
  onClose,
  stageUrl,
  remoteUrl,
  onCopy,
  shapes,
  onShapeChange,
}: ScreensPanelProps) {
  // A change that doesn't validate yet (for example no Control screen) is kept here until it does.
  const [pending, setPending] = useState<ScreenRoles | null>(null);
  const applied = useMemo(() => rolesFromIds(ids, displays), [ids, displays]);
  const roles = pending ?? applied;
  const validation = validateScreenRoles(roles, displays);
  const numbered = numberDisplays(displays);

  const layout = useMemo(() => {
    if (displays.length === 0) return null;
    const minX = Math.min(...displays.map((display) => display.x));
    const minY = Math.min(...displays.map((display) => display.y));
    const maxX = Math.max(...displays.map((display) => display.x + display.width));
    const maxY = Math.max(...displays.map((display) => display.y + display.height));
    const width = 620;
    const maxHeight = 210;
    const scale = Math.min(width / (maxX - minX), maxHeight / (maxY - minY));
    const height = Math.max(70, Math.round((maxY - minY) * scale));
    const offsetX = (width - (maxX - minX) * scale) / 2;
    const offsetY = (height - (maxY - minY) * scale) / 2;
    return { width, height, place: (display: DisplayInfo) => ({
      left: offsetX + (display.x - minX) * scale,
      top: offsetY + (display.y - minY) * scale,
      width: display.width * scale,
      height: display.height * scale,
    }) };
  }, [displays]);

  function change(displayId: number, role: ScreenRole) {
    const next = setScreenRole(roles, displayId, role);
    if (validateScreenRoles(next, displays).errors.length > 0) {
      setPending(next);
      return;
    }
    setPending(null);
    onApply(idsFromRoles(next, displays, ids));
  }

  return (
    <div className="quick-backdrop" onMouseDown={onClose}>
      <div
        className="quick-modal screens-modal"
        role="dialog"
        aria-label="Screens"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="screens-head">
          <div>
            <span className="p-eyebrow"><MonitorCog size={12} /> Screens</span>
            <h2>What each screen is for</h2>
            <p className="setup-hint">
              Changes apply right away and are remembered for next time, even if Windows renumbers the screens.
            </p>
          </div>
          <div className="screens-head-actions">
            <button type="button" className="p-button" onClick={onIdentify} disabled={displays.length === 0}>
              <ScanEye size={14} /> Identify screens
            </button>
            <button type="button" className="top-icon-button" title="Close" aria-label="Close" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        {layout ? (
          <div className="screens-map" style={{ width: layout.width, height: layout.height }}>
            {numbered.map(({ display, number }) => {
              const role = roles[display.id] ?? 'none';
              return (
                <div
                  key={display.id}
                  className={`screens-map-screen role-${role}`}
                  style={layout.place(display)}
                  title={`${display.label} · ${display.width}×${display.height}`}
                >
                  <strong>{number}</strong>
                  <span>{roleLabel(role)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="side-empty">No screens detected.</p>
        )}

        <div className="screens-list">
          {numbered.map(({ display, number }) => {
            const role = roles[display.id] ?? 'none';
            return (
              <div className={`screens-row role-${role}`} key={display.id}>
                <span className="screens-number">{number}</span>
                <span className="screens-name">
                  <strong>{display.label}</strong>
                  <em>
                    {display.width}×{display.height}
                    {display.primary ? ' · Windows main display' : ''}
                    {display.control ? ' · Anthem is here' : ''}
                  </em>
                </span>
                <select
                  className="p-input"
                  aria-label={`Use of screen ${number}`}
                  value={role}
                  onChange={(event) => change(display.id, event.target.value as ScreenRole)}
                >
                  {SCREEN_ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value} title={option.hint}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {role === 'main' || role === 'clean' || role === 'stage' ? (
                  <div className="screens-shape">
                    <label>
                      <span>Aspect ratio</span>
                      <select
                        className="p-input"
                        aria-label={`Aspect ratio of screen ${number}`}
                        value={shapes[String(display.id)]?.aspect ?? 'auto'}
                        onChange={(event) => onShapeChange(display.id, { aspect: event.target.value as ScreenAspect })}
                      >
                        {SCREEN_ASPECT_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.value === 'auto' ? `Auto (${nearestAspect(display.width, display.height)})` : option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    {role !== 'stage' ? (
                      <label>
                        <span>Fit</span>
                        <select
                          className="p-input"
                          aria-label={`Fit mode of screen ${number}`}
                          value={shapes[String(display.id)]?.fit ?? 'smart'}
                          title={SCREEN_FIT_OPTIONS.find((option) => option.value === (shapes[String(display.id)]?.fit ?? 'smart'))?.hint}
                          onChange={(event) => onShapeChange(display.id, { fit: event.target.value as ScreenFit })}
                        >
                          {SCREEN_FIT_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value} title={option.hint}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    <em>
                      {role === 'stage'
                        ? 'The confidence layout is drawn in this shape.'
                        : SCREEN_FIT_OPTIONS.find((option) => option.value === (shapes[String(display.id)]?.fit ?? 'smart'))?.hint}
                    </em>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        {validation.errors.length > 0 || validation.warnings.length > 0 ? (
          <div className="screens-notes">
            {validation.errors.map((message) => (
              <p className="screens-error" key={message}><AlertTriangle size={13} /> {message} Not applied yet.</p>
            ))}
            {validation.warnings.map((message) => (
              <p className="screens-warning" key={message}><Info size={13} /> {message}</p>
            ))}
          </div>
        ) : null}

        <dl className="screens-legend">
          {SCREEN_ROLE_OPTIONS.filter((option) => option.value !== 'none').map((option) => (
            <div key={option.value}>
              <dt className={`role-${option.value}`}>{option.label}</dt>
              <dd>{option.hint}</dd>
            </div>
          ))}
        </dl>

        {stageUrl || remoteUrl ? (
          <div className="screens-web">
            <span className="field-label">Screens on other devices</span>
            {stageUrl ? (
              <div className="screens-web-row">
                <span>Confidence monitor in a browser (tablet, TV, another computer)</span>
                <code>{stageUrl}</code>
                <button type="button" className="top-icon-button" title="Copy address" onClick={() => onCopy(stageUrl, 'Stage address')}>
                  <Copy size={13} />
                </button>
              </div>
            ) : null}
            {remoteUrl ? (
              <div className="screens-web-row">
                <span>Remote control from a phone</span>
                <code>{remoteUrl}</code>
                <button type="button" className="top-icon-button" title="Copy address" onClick={() => onCopy(remoteUrl, 'Remote address')}>
                  <Copy size={13} />
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        <p className="setup-hint">
          Sound, output profiles (scale, offset, color) and test patterns are in Presenter settings → Screens.
        </p>
      </div>
    </div>
  );
}
