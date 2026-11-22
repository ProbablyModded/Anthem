import { useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, Monitor, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { Service, SignageSign } from '@anthem/shared';
import { api } from '../api';
import { PageHeader } from '../components/Shell';
import { Field, Modal, Spinner, useToast } from '../components/ui';

interface SignageScreen {
  id: string;
  name: string;
  token: string;
  url: string;
  pairCode: string;
  slides: unknown[];
  slideCount?: number;
  intervalSeconds: number;
  showClock: boolean;
  active: boolean;
  signId?: string;
  online?: boolean;
  lastSeenAt?: string | null;
  updatedAt: string;
}

export function SignageManager({
  embedded = false,
  signs = [],
  onChanged,
}: {
  embedded?: boolean;
  signs?: SignageSign[];
  onChanged?: () => void;
} = {}) {
  const { notify } = useToast();
  const [screens, setScreens] = useState<SignageScreen[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('Lobby signage');
  const [interval, setIntervalSeconds] = useState(10);
  const [showClock, setShowClock] = useState(true);
  const [importServiceId, setImportServiceId] = useState('');

  const selected = useMemo(() => screens.find((screen) => screen.id === selectedId) ?? null, [screens, selectedId]);

  const load = async () => {
    try {
      const [screenData, serviceData] = await Promise.all([
        api<{ screens: SignageScreen[] }>('/api/signage'),
        api<{ services: Service[] }>('/api/services'),
      ]);
      setScreens(screenData.screens);
      setServices(serviceData.services);
      setSelectedId((current) => current || screenData.screens[0]?.id || '');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load signage screens.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const createScreen = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const data = await api<{ screen: SignageScreen }>('/api/signage', {
        method: 'POST',
        body: { name, intervalSeconds: interval, showClock },
      });
      setScreens((current) => [data.screen, ...current]);
      setSelectedId(data.screen.id);
      setCreateOpen(false);
      setName('Lobby signage');
      onChanged?.();
      notify('Signage screen created. Import slides or design them in a service and import again.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create the screen.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const patchScreen = async (patch: Record<string, unknown>) => {
    if (!selected) return;
    try {
      const data = await api<{ screen: SignageScreen }>(`/api/signage/${selected.id}`, {
        method: 'PATCH',
        body: patch,
      });
      setScreens((current) => current.map((screen) => (screen.id === data.screen.id ? data.screen : screen)));
      notify('Signage screen saved.', 'success');
      onChanged?.();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the screen.', 'error');
    }
  };

  const importSlides = async () => {
    if (!selected || !importServiceId) return;
    setBusy(true);
    try {
      const data = await api<{ items: Array<{ slides: unknown[] }> }>(`/api/services/${importServiceId}`);
      const slides = data.items.flatMap((item) => item.slides);
      await patchScreen({ slides });
      notify(`Imported ${slides.length} slides from the service.`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not import slides.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteScreen = async (screen: SignageScreen) => {
    if (!window.confirm(`Delete ${screen.name}? The Android TV link will stop working.`)) return;
    await api(`/api/signage/${screen.id}`, { method: 'DELETE' }).catch(() => undefined);
    setScreens((current) => current.filter((entry) => entry.id !== screen.id));
    setSelectedId('');
    onChanged?.();
  };

  if (loading) return <div className="page"><Spinner label="Loading signage…" /></div>;

  const assignedSign = selected?.signId ? signs.find((sign) => sign.id === selected.signId) : undefined;

  return (
    <div className={embedded ? '' : 'page'}>
      {embedded ? (
        <div className="studio-stage-head" style={{ marginBottom: 10 }}>
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            Pair an Android TV with its six-digit code, or open the screen link on any computer connected to a TV.
          </p>
          <button type="button" className="button primary" onClick={() => setCreateOpen(true)}>
            <Plus size={17} /> New screen
          </button>
        </div>
      ) : (
        <PageHeader
          eyebrow="Lobby"
          title="Signage"
          description="Create a signage screen, import the slides you designed in a service, then display it with the Anthem Android TV app."
          actions={
            <button type="button" className="button primary" onClick={() => setCreateOpen(true)}>
              <Plus size={17} /> New screen
            </button>
          }
        />
      )}

      <div className="signage-manager">
        <aside className="panel signage-screen-list">
          {screens.length === 0 ? (
            <div className="empty-inline">No signage screens yet.</div>
          ) : (
            screens.map((screen) => (
              <button
                type="button"
                key={screen.id}
                className={screen.id === selectedId ? 'signage-screen-row active' : 'signage-screen-row'}
                onClick={() => setSelectedId(screen.id)}
              >
                <Monitor size={16} />
                <span>
                  <strong>{screen.name}</strong>
                  <em>
                    {screen.online ? '● Online · ' : ''}
                    {screen.signId
                      ? `Sign: ${signs.find((sign) => sign.id === screen.signId)?.name ?? 'assigned'}`
                      : `${screen.slideCount ?? screen.slides.length} slides · ${screen.intervalSeconds}s`}
                  </em>
                </span>
              </button>
            ))
          )}
        </aside>

        {selected ? (
          <section className="panel signage-detail">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Android TV</span>
                <h2>{selected.name}</h2>
              </div>
              <button type="button" className="button small danger" onClick={() => void deleteScreen(selected)}>
                <Trash2 size={14} /> Delete
              </button>
            </div>

            <div className="signage-tv-card">
              <div>
                <span className="eyebrow">Pairing code</span>
                <strong>{selected.pairCode}</strong>
                <p>Enter this six-digit code in the Anthem Signage app on the Android TV.</p>
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className="button ghost"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(selected.url)
                      .then(() => notify('TV link copied.', 'success'))
                  }
                >
                  <Copy size={14} /> Copy TV link
                </button>
                <a className="button ghost" href={`/signage/${selected.token}`} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> Preview
                </a>
              </div>
            </div>

            <div className="form-stack">
              <Field
                label="What this screen shows"
                hint={
                  selected.lastSeenAt
                    ? `Last checked in ${new Date(selected.lastSeenAt).toLocaleString()}.`
                    : 'This screen has not connected yet.'
                }
              >
                <select
                  value={selected.signId ?? ''}
                  onChange={(event) => void patchScreen({ signId: event.target.value })}
                >
                  <option value="">Slide rotation (imported slides below)</option>
                  {signs.map((sign) => <option key={sign.id} value={sign.id}>Sign: {sign.name}</option>)}
                </select>
              </Field>
              {assignedSign ? (
                <p className="muted">This screen plays the sign “{assignedSign.name}”. Edit it in step 3, Signs &amp; screens.</p>
              ) : null}
              <div className="grid-2">
                <Field label="Screen name">
                  <input
                    value={selected.name}
                    onChange={(event) =>
                      setScreens((current) =>
                        current.map((screen) =>
                          screen.id === selected.id ? { ...screen, name: event.target.value } : screen,
                        ),
                      )
                    }
                    onBlur={() => void patchScreen({ name: selected.name })}
                  />
                </Field>
                <Field label="Slide duration seconds">
                  <input
                    type="number"
                    min={3}
                    max={300}
                    value={selected.intervalSeconds}
                    onChange={(event) =>
                      setScreens((current) =>
                        current.map((screen) =>
                          screen.id === selected.id
                            ? { ...screen, intervalSeconds: Number(event.target.value) || 10 }
                            : screen,
                        ),
                      )
                    }
                    onBlur={() => void patchScreen({ intervalSeconds: selected.intervalSeconds })}
                  />
                </Field>
              </div>
              <label className="toggle-row">
                <span>Show clock</span>
                <input
                  type="checkbox"
                  checked={selected.showClock}
                  onChange={(event) => {
                    setScreens((current) =>
                      current.map((screen) =>
                        screen.id === selected.id ? { ...screen, showClock: event.target.checked } : screen,
                      ),
                    );
                    void patchScreen({ showClock: event.target.checked });
                  }}
                />
              </label>
              <div className="signage-import">
                <Field label="Import slides from a service" hint="Design the slides in the service editor, then import them here. Re-import after changes.">
                  <select value={importServiceId} onChange={(event) => setImportServiceId(event.target.value)}>
                    <option value="">Choose a service</option>
                    {services.map((service) => (
                      <option value={service.id} key={service.id}>{service.title} · {service.serviceDate}</option>
                    ))}
                  </select>
                </Field>
                <button type="button" className="button primary" onClick={() => void importSlides()} disabled={!importServiceId || busy}>
                  <RefreshCw size={14} /> {busy ? 'Importing…' : 'Import slides'}
                </button>
              </div>
              <p className="muted">
                TV link: <code>{selected.url}</code>
              </p>
            </div>
          </section>
        ) : (
          <section className="panel signage-detail empty-state">
            <Monitor size={28} />
            <h2>Create a signage screen</h2>
            <p>Then import slides you designed in the web service editor and pair the Android TV app.</p>
          </section>
        )}
      </div>

      <Modal open={createOpen} title="New signage screen" onClose={() => setCreateOpen(false)}>
        <form className="form-stack" onSubmit={createScreen}>
          <Field label="Name">
            <input value={name} onChange={(event) => setName(event.target.value)} required autoFocus />
          </Field>
          <div className="grid-2">
            <Field label="Seconds per slide">
              <input type="number" min={3} max={300} value={interval} onChange={(event) => setIntervalSeconds(Number(event.target.value) || 10)} />
            </Field>
            <label className="toggle-row">
              <span>Show clock</span>
              <input type="checkbox" checked={showClock} onChange={(event) => setShowClock(event.target.checked)} />
            </label>
          </div>
          <div className="modal-inline-actions">
            <button type="button" className="button ghost" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" className="button primary" disabled={busy}>{busy ? 'Creating…' : 'Create screen'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
