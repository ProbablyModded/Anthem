import { useEffect, useState } from 'react';
import type * as React from 'react';
import { ExternalLink, FileSpreadsheet, RotateCcw, Send } from 'lucide-react';
import { CCLI_COPY_TYPES, CCLI_REPORTING_URL, type CcliCopyType, type CcliReportContent, type CcliReportEdits, type CcliReportingConfig, type CcliSongMeta } from '@anthem/shared';
import { api, formatDate, formatDateTime } from '../api';
import { Field, Spinner, useToast } from './ui';

type Status = 'waiting' | 'ready' | 'submitted' | 'failed' | 'skipped';

interface Report {
  id: string;
  serviceId: string;
  serviceDate: string;
  serviceTitle: string;
  status: Status;
  dueDate: string;
  content: CcliReportContent;
  edits: CcliReportEdits;
  adapter: string;
  reference: string;
  error: string;
  submittedAt: string | null;
}

interface Adapter {
  id: CcliReportingConfig['adapter'];
  label: string;
  sends: boolean;
  available: boolean;
  message: string;
}

interface ReportsResponse {
  today: string;
  config: CcliReportingConfig;
  adapters: Adapter[];
  reports: Report[];
  counts: { waiting: number; ready: number; failed: number; submitted: number };
}

const STATUS_LABEL: Record<Status, string> = {
  waiting: 'Waiting',
  ready: 'Ready to report',
  submitted: 'Reported',
  failed: 'Failed',
  skipped: 'Skipped',
};

const EXCLUSION_LABEL: Record<string, string> = {
  'no-ccli-number': 'No CCLI number in the song library',
  'public-domain': 'Public domain',
  'not-shown': 'Planned but never shown',
  excluded: 'Left out by you',
};

const COPY_COLUMNS = CCLI_COPY_TYPES.map((type) => type.id);

/** Read-only CCLI details imported with a song (writers, copyright holders, administrators…). */
export function CcliSongDetails({ meta }: { meta: CcliSongMeta }) {
  const rows: Array<[string, string]> = [
    ['CCLI song #', meta.songNumber],
    ['Artist', meta.artist],
    ['Writers', meta.writers.join(', ')],
    ['Copyright', [meta.copyrightYear, meta.copyrights.join(', ')].filter(Boolean).join(' ')],
    ['Administered by', meta.administrators.join(', ')],
    ['Themes', meta.themes.join(', ')],
  ].filter((row): row is [string, string] => Boolean(row[1]));
  if (meta.publicDomain) rows.push(['Status', 'Public domain (not reported to CCLI)']);
  if (!rows.length) return null;
  return (
    <div className="ccli-details">
      <span className="eyebrow">CCLI details{meta.importedFrom ? ` · from ${meta.importedFrom === 'songselect' ? 'SongSelect' : meta.importedFrom}` : ''}</span>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Settings → CCLI reporting: the church's license and reporting choices, then one report per past
 * service built from the songs the presenter actually showed. An admin reviews each one, enters it
 * at reporting.ccli.com (CCLI has no public reporting API), and marks it reported.
 */
export function CcliReporting({ isAdmin }: { isAdmin: boolean }) {
  const { notify } = useToast();
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [config, setConfig] = useState<CcliReportingConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [csvFrom, setCsvFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [csvTo, setCsvTo] = useState(`${new Date().getFullYear()}-12-31`);

  const load = async () => {
    setLoading(true);
    try {
      const next = await api<ReportsResponse>('/api/ccli/reports');
      setData(next);
      setConfig(next.config);
      setOpenId((current) => current ?? next.reports.find((report) => report.status === 'ready' || report.status === 'failed')?.id ?? null);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not load CCLI reports.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  if (!isAdmin) {
    return <p className="muted">Only administrators can review and send CCLI reports.</p>;
  }
  if (!data || !config) return loading ? <Spinner label="Loading CCLI reports…" /> : null;

  const adapter = data.adapters.find((entry) => entry.id === config.adapter) ?? data.adapters[0]!;
  const manual = !adapter.sends;

  const saveConfig = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setSaving(true);
    try {
      await api('/api/ccli/config', { method: 'PUT', body: config });
      notify('CCLI reporting settings saved.', 'success');
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const replaceReport = (report: Report | undefined) => {
    if (!report) return;
    setData((current) => (current ? { ...current, reports: current.reports.map((entry) => (entry.id === report.id ? report : entry)) } : current));
  };

  const act = async (report: Report, action: 'submit' | 'skip' | 'reopen') => {
    setBusyId(report.id);
    try {
      const result = await api<{ report: Report }>(`/api/ccli/reports/${encodeURIComponent(report.id)}/${action}`, { method: 'POST' });
      replaceReport(result.report);
      if (action === 'submit') notify(manual ? 'Marked as reported to CCLI.' : 'Sent to CCLI.', 'success');
      if (action !== 'reopen') setOpenId(data.reports.find((entry) => entry.id !== report.id && (entry.status === 'ready' || entry.status === 'failed'))?.id ?? null);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'That did not work.', 'error');
      void load();
    } finally {
      setBusyId(null);
    }
  };

  const saveEdits = async (report: Report, edits: CcliReportEdits) => {
    setBusyId(report.id);
    try {
      const result = await api<{ report: Report }>(`/api/ccli/reports/${encodeURIComponent(report.id)}`, { method: 'PUT', body: { edits } });
      replaceReport(result.report);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not change the report.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const downloadCsv = async () => {
    try {
      const response = await fetch(`/api/ccli/reports.csv?from=${encodeURIComponent(csvFrom)}&to=${encodeURIComponent(csvTo)}&status=all`, { credentials: 'include' });
      if (!response.ok) throw new Error(`Download failed (${response.status}).`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `anthem-ccli-report-${csvFrom}-to-${csvTo}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not download the report.', 'error');
    }
  };

  const toggleType = (type: CcliCopyType) => {
    const has = config.copyTypes.includes(type);
    const next = has ? config.copyTypes.filter((entry) => entry !== type) : [...config.copyTypes, type];
    if (next.length) setConfig({ ...config, copyTypes: next });
  };

  const pending = data.reports.filter((report) => report.status === 'ready' || report.status === 'failed' || report.status === 'waiting');
  const done = data.reports.filter((report) => report.status === 'submitted' || report.status === 'skipped');
  const visible = showDone ? [...pending, ...done] : pending;

  return (
    <div className="ccli-reporting" id="ccli">
      <p className="muted">
        Anthem counts every song whose lyrics reached the audience screens in the presenter (even when it ran offline) and
        prepares one report per service, {config.delayDays} day{config.delayDays === 1 ? '' : 's'} after it. CCLI only lets its
        approved software partners send reports automatically, so for now you review each report here, enter it at{' '}
        <a href={CCLI_REPORTING_URL} target="_blank" rel="noreferrer">reporting.ccli.com</a>, and mark it reported.
      </p>

      <form className="ccli-config" onSubmit={saveConfig}>
        <div className="ccli-config-grid">
          <Field label="CCLI license number" hint="Church Copyright License (CCL) number. Filled in from a SongSelect file if empty.">
            <input inputMode="numeric" value={config.licenseNumber} onChange={(event) => setConfig({ ...config, licenseNumber: event.target.value.replace(/\D/g, '') })} placeholder="1234567" />
          </Field>
          <Field label="Streaming license number" hint="Only if the church has a CCLI Streaming License.">
            <input inputMode="numeric" value={config.streamingLicenseNumber} onChange={(event) => setConfig({ ...config, streamingLicenseNumber: event.target.value.replace(/\D/g, '') })} placeholder="Optional" />
          </Field>
          <Field label="Report after" hint="Days after the service, so late changes are still counted.">
            <input type="number" min={0} max={30} value={config.delayDays} onChange={(event) => setConfig({ ...config, delayDays: Number(event.target.value) || 0 })} />
          </Field>
          <Field label="Send reports" hint={adapter.message}>
            <select value={config.adapter} onChange={(event) => setConfig({ ...config, adapter: event.target.value as CcliReportingConfig['adapter'] })}>
              {data.adapters.map((entry) => (
                <option key={entry.id} value={entry.id} disabled={!entry.available && entry.id !== config.adapter}>
                  {entry.label}{entry.available ? '' : ' (not available yet)'}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="ccli-copy-types">
          <span className="field-label">Each song shown counts as</span>
          {CCLI_COPY_TYPES.map((type) => (
            <label key={type.id} className="ccli-check" title={type.hint}>
              <input
                type="checkbox"
                checked={config.copyTypes.includes(type.id)}
                disabled={type.id === 'stream' && !config.streamingLicenseNumber}
                onChange={() => toggleType(type.id)}
              />
              {type.label}
            </label>
          ))}
        </div>
        <label className="ccli-check">
          <input type="checkbox" checked={config.enabled} onChange={(event) => setConfig({ ...config, enabled: event.target.checked })} />
          Prepare CCLI reports
        </label>
        <label className="ccli-check">
          <input type="checkbox" checked={config.countPlannedWhenNotShown} onChange={(event) => setConfig({ ...config, countPlannedWhenNotShown: event.target.checked })} />
          When the presenter recorded nothing for a service, count its planned songs
        </label>
        {adapter.sends ? (
          <label className="ccli-check">
            <input type="checkbox" checked={config.autoSubmit} onChange={(event) => setConfig({ ...config, autoSubmit: event.target.checked })} />
            Send ready reports without review
          </label>
        ) : null}
        <button type="submit" className="button primary align-self-start" disabled={saving}>
          {saving ? 'Saving…' : 'Save CCLI settings'}
        </button>
      </form>

      <div className="ccli-reports-head">
        <p className="report-summary">
          <strong>{data.counts.ready + data.counts.failed}</strong> ready to report · <strong>{data.counts.waiting}</strong> waiting ·{' '}
          <strong>{data.counts.submitted}</strong> reported
        </p>
        <label className="ccli-check">
          <input type="checkbox" checked={showDone} onChange={(event) => setShowDone(event.target.checked)} /> Show reported and skipped
        </label>
      </div>

      {visible.length === 0 ? (
        <p className="muted">{data.reports.length ? 'Everything is reported.' : 'No services with songs yet. Reports appear here after a service.'}</p>
      ) : (
        <div className="ccli-report-list">
          {visible.map((report) => (
            <ReportCard
              key={report.id}
              report={report}
              open={openId === report.id}
              busy={busyId === report.id}
              manual={manual}
              licenseNumber={config.licenseNumber}
              onToggle={() => setOpenId(openId === report.id ? null : report.id)}
              onAction={(action) => void act(report, action)}
              onEdits={(edits) => void saveEdits(report, edits)}
            />
          ))}
        </div>
      )}

      <div className="report-controls">
        <Field label="From">
          <input type="date" value={csvFrom} onChange={(event) => setCsvFrom(event.target.value)} />
        </Field>
        <Field label="To">
          <input type="date" value={csvTo} onChange={(event) => setCsvTo(event.target.value)} />
        </Field>
        <button type="button" className="button ghost" onClick={() => void downloadCsv()}>
          <FileSpreadsheet size={15} /> Download CSV (one row per song)
        </button>
      </div>
    </div>
  );
}

function ReportCard({
  report,
  open,
  busy,
  manual,
  licenseNumber,
  onToggle,
  onAction,
  onEdits,
}: {
  report: Report;
  open: boolean;
  busy: boolean;
  manual: boolean;
  licenseNumber: string;
  onToggle: () => void;
  onAction: (action: 'submit' | 'skip' | 'reopen') => void;
  onEdits: (edits: CcliReportEdits) => void;
}) {
  const locked = report.status === 'submitted' || report.status === 'skipped';
  const columns = COPY_COLUMNS.filter((type) => type !== 'stream' || report.content.streamingLicenseNumber);
  const setCount = (songId: string, type: CcliCopyType, value: number) => {
    const line = report.content.lines.find((entry) => entry.songId === songId);
    onEdits({ ...report.edits, counts: { ...report.edits.counts, [songId]: { ...(line?.counts ?? {}), ...(report.edits.counts[songId] ?? {}), [type]: Math.max(0, value) } } });
  };
  const leaveOut = (songId: string) => onEdits({ ...report.edits, excludedSongIds: [...report.edits.excludedSongIds, songId] });
  const putBack = (songId: string) => onEdits({ ...report.edits, excludedSongIds: report.edits.excludedSongIds.filter((id) => id !== songId) });

  return (
    <article className={`ccli-report ccli-${report.status}`}>
      <button type="button" className="ccli-report-head" onClick={onToggle} aria-expanded={open}>
        <span className={`ccli-status ccli-status-${report.status}`}>{STATUS_LABEL[report.status]}</span>
        <strong>{report.serviceTitle || 'Service'}</strong>
        <span className="muted">{formatDate(report.serviceDate, 'short')}</span>
        <span className="muted">
          {report.content.lines.length} song{report.content.lines.length === 1 ? '' : 's'}
          {report.status === 'waiting' ? ` · ready ${formatDate(report.dueDate, 'short')}` : ''}
          {report.status === 'submitted' && report.submittedAt ? ` · ${formatDateTime(report.submittedAt)}` : ''}
        </span>
      </button>
      {open ? (
        <div className="ccli-report-body">
          {report.error ? <p className="error-text">{report.error}</p> : null}
          {report.content.lines.length ? (
            <div className="report-scroll">
              <table className="report-table">
                <thead>
                  <tr>
                    <th>CCLI #</th>
                    <th>Song</th>
                    {columns.map((type) => (
                      <th key={type}>{CCLI_COPY_TYPES.find((entry) => entry.id === type)!.label}</th>
                    ))}
                    {locked ? null : <th />}
                  </tr>
                </thead>
                <tbody>
                  {report.content.lines.map((line) => (
                    <tr key={line.ccli}>
                      <td className="ccli-number">{line.ccli}</td>
                      <td>
                        {line.title}
                        {line.author ? <span className="muted"> · {line.author}</span> : null}
                        {line.shown ? null : <span className="muted"> (planned)</span>}
                      </td>
                      {columns.map((type) => (
                        <td key={type}>
                          {locked ? (
                            line.counts[type] || ''
                          ) : (
                            <input
                              className="ccli-count"
                              type="number"
                              min={0}
                              max={10000}
                              value={line.counts[type]}
                              disabled={busy}
                              onChange={(event) => setCount(line.songId, type, Number(event.target.value) || 0)}
                            />
                          )}
                        </td>
                      ))}
                      {locked ? null : (
                        <td>
                          <button type="button" className="tiny-button" disabled={busy} onClick={() => leaveOut(line.songId)}>
                            Leave out
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">Nothing in this service needs reporting.</p>
          )}
          {report.content.excluded.length ? (
            <ul className="ccli-excluded">
              {report.content.excluded.map((entry) => (
                <li key={`${entry.songId}-${entry.reason}`}>
                  <span>{entry.title}</span>
                  <span className="muted"> · {EXCLUSION_LABEL[entry.reason] ?? entry.reason}</span>
                  {entry.reason === 'excluded' && !locked ? (
                    <button type="button" className="tiny-button" disabled={busy} onClick={() => putBack(entry.songId)}>
                      Put back
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {report.content.excluded.some((entry) => entry.reason === 'no-ccli-number') ? (
            <p className="muted">Add the missing CCLI numbers in Songs; this report picks them up until it is reported.</p>
          ) : null}
          <div className="ccli-report-actions">
            {locked ? (
              <>
                {report.reference ? <span className="muted">{report.reference}</span> : null}
                <button type="button" className="button ghost" disabled={busy} onClick={() => onAction('reopen')}>
                  <RotateCcw size={14} /> Reopen
                </button>
              </>
            ) : (
              <>
                {manual ? (
                  <a className="button ghost" href={CCLI_REPORTING_URL} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} /> Open CCLI Reporting{licenseNumber ? ` (license ${licenseNumber})` : ''}
                  </a>
                ) : null}
                <button type="button" className="button primary" disabled={busy || report.content.lines.length === 0} onClick={() => onAction('submit')}>
                  <Send size={14} /> {manual ? 'I entered this at CCLI: mark reported' : 'Send to CCLI'}
                </button>
                <button type="button" className="button ghost" disabled={busy} onClick={() => onAction('skip')}>
                  Skip
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </article>
  );
}
