import { useEffect, useState } from 'react';
import type { Service } from '@anthem/shared';
import { api, ApiError } from '../api';
import { Field, Modal, Spinner, useToast } from './ui';

interface ServiceType {
  id: string;
  name: string;
}

interface Plan {
  id: string;
  title: string;
  seriesTitle: string;
  dates: string;
  itemsCount: number;
  imported: { id: string; title: string } | null;
}

interface Step {
  pcoItemId: string;
  section: string;
  type: 'song' | 'note';
  title: string;
  match: 'ccli' | 'title' | 'created' | 'missing' | null;
}

interface Preview {
  steps: Step[];
  team: Array<{ id: string; name: string; position: string; status: string }>;
  imported: { id: string; title: string } | null;
}

const MATCH_LABEL: Record<string, string> = {
  ccli: 'In library (CCLI)',
  title: 'In library (title)',
  created: 'Added to library from Planning Center lyrics',
  missing: 'Not in library',
};

const SECTION_LABEL: Record<string, string> = { pre: 'Pre-Service', service: 'Service', post: 'Post-Service', warmup: 'Warm-up' };

/** Dashboard → Import from Planning Center: service type → plan → preview → import. */
export function PlanningCenterImport({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (service: Service) => void }) {
  const { notify } = useToast();
  const [types, setTypes] = useState<ServiceType[] | null>(null);
  const [typeId, setTypeId] = useState('');
  const [filter, setFilter] = useState<'future' | 'past'>('future');
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [planId, setPlanId] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [createMissingSongs, setCreateMissingSongs] = useState(true);
  const [songsOnly, setSongsOnly] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || types) return;
    api<{ serviceTypes: ServiceType[] }>('/api/planning-center/service-types')
      .then((data) => {
        setTypes(data.serviceTypes);
        if (data.serviceTypes[0]) setTypeId(data.serviceTypes[0].id);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : 'Could not reach Planning Center.'));
  }, [open, types]);

  useEffect(() => {
    if (!open || !typeId) return;
    setPlans(null);
    setPlanId('');
    setPreview(null);
    api<{ plans: Plan[] }>(`/api/planning-center/service-types/${typeId}/plans?filter=${filter}`)
      .then((data) => setPlans(data.plans))
      .catch((reason) => setError(reason instanceof Error ? reason.message : 'Could not load plans.'));
  }, [open, typeId, filter]);

  useEffect(() => {
    if (!open || !typeId || !planId) return;
    setPreview(null);
    api<Preview>(`/api/planning-center/service-types/${typeId}/plans/${planId}/preview`, {
      method: 'POST',
      body: { createMissingSongs, songsOnly },
    })
      .then(setPreview)
      .catch((reason) => setError(reason instanceof Error ? reason.message : 'Could not load the plan.'));
  }, [open, typeId, planId, createMissingSongs, songsOnly]);

  const runImport = async (force = false) => {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ service: Service; summary: { songs: number; createdSongs: number; missingSongs: number } }>(
        `/api/planning-center/service-types/${typeId}/plans/${planId}/import`,
        {
          method: 'POST',
          body: { createMissingSongs, songsOnly, force, serviceTypeName: types?.find((type) => type.id === typeId)?.name ?? '' },
        },
      );
      const { summary } = result;
      notify(
        `Imported ${summary.songs} song${summary.songs === 1 ? '' : 's'}${summary.createdSongs ? `, ${summary.createdSongs} new to the library` : ''}${summary.missingSongs ? `, ${summary.missingSongs} still missing` : ''}.`,
        'success',
      );
      onImported(result.service);
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409 && !force && window.confirm(`${reason.message} Import it again as another service?`)) {
        await runImport(true);
        return;
      }
      setError(reason instanceof Error ? reason.message : 'The import failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Import from Planning Center"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="button ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="button primary" disabled={busy || !preview} onClick={() => void runImport()}>
            {busy ? 'Importing…' : 'Import plan'}
          </button>
        </>
      }
    >
      <div className="form-stack">
        {error ? <div className="form-error">{error}</div> : null}
        {!types && !error ? <Spinner label="Connecting to Planning Center…" /> : null}
        {types ? (
          <div className="grid-2">
            <Field label="Service type">
              <select value={typeId} onChange={(event) => setTypeId(event.target.value)}>
                {types.map((type) => (
                  <option key={type.id} value={type.id}>{type.name}</option>
                ))}
              </select>
            </Field>
            <Field label="Plans">
              <select value={filter} onChange={(event) => setFilter(event.target.value === 'past' ? 'past' : 'future')}>
                <option value="future">Upcoming</option>
                <option value="past">Past</option>
              </select>
            </Field>
          </div>
        ) : null}
        {plans ? (
          <Field label="Plan">
            <select value={planId} onChange={(event) => setPlanId(event.target.value)}>
              <option value="">Choose a plan</option>
              {plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.dates} · {plan.title || plan.seriesTitle || 'Untitled'} · {plan.itemsCount} items{plan.imported ? ' · imported' : ''}
                </option>
              ))}
            </select>
          </Field>
        ) : typeId && !error ? <Spinner label="Loading plans…" /> : null}

        {planId ? (
          <>
            <label className="toggle-row">
              <span>Add songs that aren&apos;t in the library, using their Planning Center lyrics</span>
              <input type="checkbox" checked={createMissingSongs} onChange={(event) => setCreateMissingSongs(event.target.checked)} />
            </label>
            <label className="toggle-row">
              <span>Songs only (skip headers and other items)</span>
              <input type="checkbox" checked={songsOnly} onChange={(event) => setSongsOnly(event.target.checked)} />
            </label>
          </>
        ) : null}

        {planId && !preview && !error ? <Spinner label="Reading the plan…" /> : null}
        {preview ? (
          <div className="report-scroll">
            {preview.imported ? <div className="form-error">Already imported as “{preview.imported.title}”.</div> : null}
            <table className="report-table">
              <thead><tr><th>Section</th><th>Item</th><th>Song library</th></tr></thead>
              <tbody>
                {preview.steps.map((step) => (
                  <tr key={step.pcoItemId}>
                    <td>{SECTION_LABEL[step.section] ?? step.section}</td>
                    <td>{step.title}</td>
                    <td className={step.match === 'missing' ? 'muted' : undefined}>{step.match ? MATCH_LABEL[step.match] : step.type === 'note' ? 'Note' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.team.length ? (
              <p className="muted">
                Team: {preview.team.map((member) => `${member.name}${member.position ? ` (${member.position})` : ''}`).join(', ')}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
