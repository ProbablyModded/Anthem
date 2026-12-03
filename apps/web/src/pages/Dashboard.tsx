import { useEffect, useMemo, useState } from 'react';
import type * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarPlus, ChevronRight, Film, Music2, Plus, Sparkles, Users } from 'lucide-react';
import type { Service } from '@anthem/shared';
import { api, formatDate } from '../api';
import { PageHeader, StatusBadge } from '../components/Shell';
import { Field, Modal, Spinner, useToast } from '../components/ui';
import { useAuth } from '../auth';
import { PlanningCenterImport } from '../components/PlanningCenterImport';

interface Stats {
  songs: number;
  media: number;
  services: number;
  users: number;
}

interface ServiceTemplateSummary {
  id: string;
  title: string;
  notes: string;
  itemCount: number;
  createdAt: string;
}

/** Services the editor saved on this device for offline use (see ServiceEditor's offline cache). */
function savedServices(): Service[] {
  const result: Service[] = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith('anthem.offline.service.')) continue;
      const parsed = JSON.parse(localStorage.getItem(key) ?? 'null') as { service?: Service } | null;
      if (parsed?.service?.id) result.push(parsed.service);
    }
  } catch {
    return [];
  }
  return result;
}

export function Dashboard() {
  const { user } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const [services, setServices] = useState<Service[]>([]);
  const [templates, setTemplates] = useState<ServiceTemplateSummary[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('Sunday Service');
  const [serviceDate, setServiceDate] = useState(() => nextSunday());
  const [templateId, setTemplateId] = useState('');
  const [repeatWeeks, setRepeatWeeks] = useState(1);
  const [busy, setBusy] = useState(false);
  const [pcoConnected, setPcoConnected] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!user || user.role === 'viewer' || user.role === 'musician') return;
    api<{ connected: boolean; needsReconnect: boolean }>('/api/planning-center/status')
      .then((status) => setPcoConnected(status.connected && !status.needsReconnect))
      .catch(() => setPcoConnected(false));
  }, [user]);

  useEffect(() => {
    Promise.all([
      api<{ services: Service[] }>('/api/services'),
      api<{ stats: Stats }>('/api/stats'),
      api<{ templates: ServiceTemplateSummary[] }>('/api/templates'),
    ])
      .then(([serviceData, statData, templateData]) => {
        setServices(serviceData.services);
        setStats(statData.stats);
        setTemplates(templateData.templates);
      })
      .catch((error) => {
        // Offline: list the services saved on this device by the editor (they open from there).
        const saved = savedServices();
        if (saved.length > 0) setServices(saved);
        else notify(error.message, 'error');
      })
      .finally(() => setLoading(false));
  }, [notify]);

  const { upcoming, past } = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return {
      upcoming: services.filter((service) => service.serviceDate >= today && service.status !== 'archived'),
      past: services.filter((service) => service.serviceDate < today || service.status === 'archived'),
    };
  }, [services]);

  const next = upcoming[upcoming.length - 1] ?? past[0] ?? null;

  const createService = async () => {
    setBusy(true);
    try {
      let firstService: Service | null = null;
      const count = Math.max(1, Math.min(12, repeatWeeks));
      for (let index = 0; index < count; index += 1) {
        const date = new Date(`${serviceDate}T12:00:00`);
        date.setDate(date.getDate() + index * 7);
        const dateValue = date.toISOString().slice(0, 10);
        const data = templateId
          ? await api<{ service: Service }>(`/api/templates/${templateId}/create`, {
              method: 'POST',
              body: { title, serviceDate: dateValue },
            })
          : await api<{ service: Service }>('/api/services', {
              method: 'POST',
              body: { title, serviceDate: dateValue },
            });
        if (!firstService) firstService = data.service;
      }
      if (!firstService) return;
      setCreating(false);
      setTemplateId('');
      setRepeatWeeks(1);
      notify(count > 1 ? `Created ${count} weekly services.` : 'Service created.', 'success');
      navigate(`/services/${firstService.id}`);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not create the service.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="page">
        <Spinner label="Loading services…" />
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow="Planning"
        title="Services"
        description="Prepare the next Sunday, review with the team, and publish it to the booth."
        actions={
          user?.role !== 'viewer' ? (
            <div className="button-row">
              {pcoConnected ? (
                <button type="button" className="button ghost" onClick={() => setImporting(true)}>
                  <CalendarPlus size={17} /> Import from Planning Center
                </button>
              ) : null}
              <button type="button" className="button primary" onClick={() => setCreating(true)}>
                <Plus size={17} /> New service
              </button>
            </div>
          ) : null
        }
      />

      {next ? (
        <Link to={`/services/${next.id}`} className="featured-service">
          <div className="featured-copy">
            <span className="eyebrow"><Sparkles size={14} /> Next up</span>
            <h2>{next.title}</h2>
            <p>
              {formatDate(next.serviceDate, 'long')} · Version {next.version}
              {next.publishedVersion ? ` · Published v${next.publishedVersion}` : ' · Not published yet'}
            </p>
            <div className="featured-meta">
              <StatusBadge status={next.status} />
              {next.version > (next.publishedVersion ?? 0) ? <span className="muted">Unpublished changes</span> : null}
            </div>
          </div>
          <div className="featured-arrow"><ChevronRight size={26} /></div>
        </Link>
      ) : (
        <div className="featured-service empty">
          <div className="featured-copy">
            <span className="eyebrow"><CalendarPlus size={14} /> Get started</span>
            <h2>No services yet</h2>
            <p>Create your first service, add songs and media, then design the slides.</p>
          </div>
        </div>
      )}

      <div className="stat-grid">
        <Stat icon={<Music2 size={18} />} label="Songs" value={stats?.songs ?? 0} to="/songs" />
        <Stat icon={<Film size={18} />} label="Media" value={stats?.media ?? 0} to="/media" />
        <Stat icon={<CalendarPlus size={18} />} label="Services" value={stats?.services ?? 0} to="/" />
        <Stat icon={<Users size={18} />} label="Team" value={stats?.users ?? 0} to={user?.role === 'admin' ? '/users' : '/settings'} />
      </div>

      <section className="section-block">
        <div className="section-heading">
          <h2>Upcoming</h2>
          <span className="muted">{upcoming.length} service{upcoming.length === 1 ? '' : 's'}</span>
        </div>
        {upcoming.length === 0 ? (
          <div className="empty-inline">Nothing scheduled yet. Create a service to get started.</div>
        ) : (
          <div className="service-list">
            {upcoming.map((service) => (
              <ServiceRow key={service.id} service={service} />
            ))}
          </div>
        )}
      </section>

      {past.length > 0 ? (
        <section className="section-block">
          <div className="section-heading">
            <h2>Previous</h2>
            <span className="muted">Keep the history for reference</span>
          </div>
          <div className="service-list">
            {past.slice(0, 12).map((service) => (
              <ServiceRow key={service.id} service={service} />
            ))}
          </div>
        </section>
      ) : null}

      {importing ? (
        <PlanningCenterImport
          open={importing}
          onClose={() => setImporting(false)}
          onImported={(service) => {
            setImporting(false);
            navigate(`/services/${service.id}`);
          }}
        />
      ) : null}

      <Modal
        open={creating}
        title="New service"
        onClose={() => setCreating(false)}
        footer={
          <>
            <button type="button" className="button ghost" onClick={() => setCreating(false)}>Cancel</button>
            <button type="button" className="button primary" disabled={busy} onClick={() => void createService()}>
              {busy ? 'Creating…' : 'Create service'}
            </button>
          </>
        }
      >
        <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void createService(); }}>
          <Field label="Service title">
            <input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required />
          </Field>
          <Field label="Date">
            <input type="date" value={serviceDate} onChange={(event) => setServiceDate(event.target.value)} required />
          </Field>
          <Field label="Start from" hint="Templates copy the plan items and slides into the new service.">
            <select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
              <option value="">Blank service</option>
              {templates.map((template) => (
                <option value={template.id} key={template.id}>
                  {template.title} · {template.itemCount} item{template.itemCount === 1 ? '' : 's'}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Repeat weekly" hint="Create the same service for additional weeks.">
            <input
              type="number"
              min={1}
              max={12}
              value={repeatWeeks}
              onChange={(event) => setRepeatWeeks(Math.max(1, Math.min(12, Number(event.target.value) || 1)))}
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}

function ServiceRow({ service }: { service: Service }) {
  return (
    <Link className="service-row" to={`/services/${service.id}`}>
      <div className="service-date">
        <span>{new Date(`${service.serviceDate}T12:00:00`).toLocaleDateString(undefined, { month: 'short' })}</span>
        <strong>{new Date(`${service.serviceDate}T12:00:00`).getDate()}</strong>
      </div>
      <div className="service-row-main">
        <strong>{service.title}</strong>
        <span>{formatDate(service.serviceDate, 'long')}</span>
      </div>
      <div className="service-row-meta">
        {service.version > (service.publishedVersion ?? 0) ? <span className="dot" title="Unpublished changes" /> : null}
        <StatusBadge status={service.status} />
        <span className="muted">v{service.version}</span>
        <ChevronRight size={18} />
      </div>
    </Link>
  );
}

function Stat({ icon, label, value, to }: { icon: React.ReactNode; label: string; value: number; to: string }) {
  return (
    <Link to={to} className="stat-card">
      <div className="stat-icon">{icon}</div>
      <div>
        <strong>{value}</strong>
        <span>{label}</span>
      </div>
    </Link>
  );
}

function nextSunday(): string {
  const date = new Date();
  const day = date.getDay();
  const diff = day === 0 ? 0 : 7 - day;
  date.setDate(date.getDate() + diff);
  return date.toISOString().slice(0, 10);
}
