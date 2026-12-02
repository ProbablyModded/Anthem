import { useEffect, useState } from 'react';
import { Globe2, KeyRound, Loader2, Plus } from 'lucide-react';
import type { BibleTranslation } from '@anthem/shared';
import { api } from '../api';
import { useToast } from './ui';

interface Status {
  configured: boolean;
  fromEnvironment?: boolean;
  keyHint: string;
}

interface Available {
  id: string;
  name: string;
  abbreviation: string;
  language: string;
  description: string;
}

const LANGUAGES: Array<[string, string]> = [
  ['eng', 'English'],
  ['spa', 'Spanish'],
  ['por', 'Portuguese'],
  ['fra', 'French'],
  ['deu', 'German'],
  ['kor', 'Korean'],
  ['zho', 'Chinese'],
  ['', 'All languages'],
];

/**
 * API.Bible: licensed translations looked up live with the church's own key (the key stays on
 * the server). Administrators set the key; editors add translations from the key's plan.
 */
export function ApiBiblePanel({ isAdmin, translations, onAdded }: { isAdmin: boolean; translations: BibleTranslation[]; onAdded: (translation: BibleTranslation) => void }) {
  const { notify } = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [keyDraft, setKeyDraft] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [language, setLanguage] = useState('eng');
  const [available, setAvailable] = useState<Available[] | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [adding, setAdding] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api<Status>('/api/bibles/apibible').then(setStatus).catch(() => setStatus(null));
  }, []);

  const loadAvailable = async (lang = language) => {
    setLoadingList(true);
    try {
      const data = await api<{ bibles: Available[] }>(`/api/bibles/apibible/available${lang ? `?language=${lang}` : ''}`);
      setAvailable(data.bibles);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not reach API.Bible.', 'error');
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (open && status?.configured && available === null) void loadAvailable();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, status?.configured]);

  const saveKey = async (key: string) => {
    setSavingKey(true);
    try {
      const data = await api<Status>('/api/bibles/apibible', { method: 'PUT', body: { key } });
      setStatus(data);
      setKeyDraft('');
      setAvailable(null);
      notify(key ? 'API.Bible key saved.' : 'API.Bible key removed.', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not save the key.', 'error');
    } finally {
      setSavingKey(false);
    }
  };

  const add = async (bible: Available) => {
    setAdding(bible.id);
    try {
      const data = await api<{ translation: BibleTranslation }>('/api/bibles/apibible/add', { method: 'POST', body: { bibleId: bible.id } });
      onAdded(data.translation);
      notify(`${bible.abbreviation || bible.name} added. Passages are looked up from API.Bible when you need them.`, 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Could not add that Bible.', 'error');
    } finally {
      setAdding('');
    }
  };

  if (!status) return null;
  const added = new Set(translations.filter((entry) => entry.provider === 'api.bible').map((entry) => entry.name));

  return (
    <div className="apibible-panel">
      <button type="button" className="apibible-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Globe2 size={15} />
        <span>
          <strong>API.Bible</strong> {status.configured ? `· key ${status.keyHint}` : '· not set up'}
        </span>
      </button>
      {open ? (
        <div className="apibible-body">
          <p className="muted">
            Look up licensed translations (NIV, ESV, NLT and others in your plan) live with the church's own API.Bible key,
            instead of importing files. Scripture added to a service is saved on its slides, so Sunday doesn't depend on it.
          </p>
          {isAdmin && !status.fromEnvironment ? (
            <form
              className="apibible-key"
              onSubmit={(event) => {
                event.preventDefault();
                if (keyDraft.trim()) void saveKey(keyDraft.trim());
              }}
            >
              <KeyRound size={14} />
              <input
                type="password"
                value={keyDraft}
                onChange={(event) => setKeyDraft(event.target.value)}
                placeholder={status.configured ? 'Replace the API key…' : 'Paste the API key from api.bible'}
                autoComplete="off"
                aria-label="API.Bible key"
              />
              <button type="submit" className="button small primary" disabled={savingKey || !keyDraft.trim()}>
                {savingKey ? 'Checking…' : 'Save'}
              </button>
              {status.configured ? (
                <button type="button" className="button small ghost" onClick={() => void saveKey('')} disabled={savingKey}>
                  Remove
                </button>
              ) : null}
            </form>
          ) : !status.configured ? (
            <p className="muted">Ask an administrator to add the church's API.Bible key.</p>
          ) : null}
          {status.configured ? (
            <>
              <div className="apibible-filter">
                <select
                  value={language}
                  onChange={(event) => {
                    setLanguage(event.target.value);
                    void loadAvailable(event.target.value);
                  }}
                  aria-label="Language"
                >
                  {LANGUAGES.map(([code, name]) => <option value={code} key={code}>{name}</option>)}
                </select>
                {loadingList ? <Loader2 className="spin" size={15} /> : null}
              </div>
              <div className="apibible-list">
                {(available ?? []).map((bible) => (
                  <div className="apibible-row" key={bible.id}>
                    <div>
                      <strong>{bible.abbreviation || bible.name}</strong>
                      <span>{bible.name}{bible.language ? ` · ${bible.language}` : ''}</span>
                    </div>
                    {added.has(bible.name) ? (
                      <span className="muted">Added</span>
                    ) : (
                      <button type="button" className="button small ghost" onClick={() => void add(bible)} disabled={adding === bible.id}>
                        <Plus size={13} /> Add
                      </button>
                    )}
                  </div>
                ))}
                {available && available.length === 0 ? <p className="muted">No Bibles in this language for this key.</p> : null}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
