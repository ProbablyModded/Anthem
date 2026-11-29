import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CalendarDays, Clock, LockKeyhole, Music2 } from 'lucide-react';
import type { Media, Service, ServiceItem, ServiceSection } from '@anthem/shared';
import { builtInBackgroundUrl, findBuiltInBackground } from '@anthem/shared';
import { formatDate } from '../api';
import { SlideView } from '@anthem/renderer';

interface ShareResponse {
  service: Service;
  items: ServiceItem[];
  media: Media[];
  churchName: string;
}

const sectionLabels: Array<{ id: ServiceSection; label: string }> = [
  { id: 'pre', label: 'Pre-service' },
  { id: 'warmup', label: 'Warm-up' },
  { id: 'service', label: 'Service' },
  { id: 'post', label: 'Post-service' },
];

export function ShareService() {
  const { token = '' } = useParams();
  const [data, setData] = useState<ShareResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/share/${encodeURIComponent(token)}`)
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'This share link is unavailable.');
        setData(payload as ShareResponse);
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'This share link is unavailable.'))
      .finally(() => setLoading(false));
  }, [token]);

  const mediaById = useMemo(() => new Map((data?.media ?? []).map((item) => [item.id, item])), [data]);
  const resolveMedia = (mediaId: string) => {
    const builtIn = builtInBackgroundUrl(mediaId);
    if (builtIn) return builtIn;
    const item = mediaById.get(mediaId);
    if (!item) return undefined;
    return `/api/share/${encodeURIComponent(token)}/media/${encodeURIComponent(item.id)}`;
  };
  const resolveMediaKind = (mediaId: string) => mediaById.get(mediaId)?.kind ?? findBuiltInBackground(mediaId)?.kind;

  if (loading) {
    return (
      <div className="share-page">
        <div className="share-loading">Loading the service…</div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="share-page">
        <div className="share-error">
          <LockKeyhole size={26} />
          <h1>Link unavailable</h1>
          <p>{error || 'Ask your service planner for a new link.'}</p>
        </div>
      </div>
    );
  }

  const { service, items, churchName } = data;
  const ordered = items.slice().sort((a, b) => a.position - b.position);
  const grouped = sectionLabels
    .map((section) => ({ ...section, items: ordered.filter((item) => item.section === section.id) }))
    .filter((section) => section.items.length > 0);

  return (
    <div className="share-page">
      <header className="share-header">
        <div className="share-brand">
          <div className="share-mark">A</div>
          <div>
            <strong>{churchName}</strong>
            <span>Anthem review link</span>
          </div>
        </div>
        <div className="share-readonly">
          <LockKeyhole size={13} /> Read-only
        </div>
      </header>

      <main className="share-main">
        <div className="share-title">
          <span className="eyebrow">Service plan</span>
          <h1>{service.title}</h1>
          <div className="share-meta">
            <span><CalendarDays size={14} /> {formatDate(service.serviceDate, 'long')}</span>
            {service.serviceTime ? <span><Clock size={14} /> {service.serviceTime}</span> : null}
            <span className="share-status">{service.status.replace('_', ' ')}</span>
          </div>
          {service.notes ? <p className="share-service-notes">{service.notes}</p> : null}
        </div>

        {grouped.length === 0 ? (
          <p className="muted">This service has no items yet.</p>
        ) : (
          grouped.map((section) => (
            <section className="share-section" key={section.id}>
              <div className="share-section-head">
                <h2>{section.label}</h2>
                <span>{section.items.length} item{section.items.length === 1 ? '' : 's'}</span>
              </div>
              {section.items.map((item) => (
                <article className="share-item" key={item.id}>
                  <div className="share-item-head">
                    <div>
                      <span className="share-item-type">{item.type === 'song' ? <Music2 size={13} /> : null}{item.type}</span>
                      <h3>{item.title}</h3>
                    </div>
                    <span className="muted">{item.slides.length} slide{item.slides.length === 1 ? '' : 's'}</span>
                  </div>
                  {item.notes ? <p className="share-item-notes">{item.notes}</p> : null}
                  <div className="share-slides">
                    {item.slides.map((slide) => (
                      <div className="share-slide" key={slide.id}>
                        <SlideView
                          slide={slide}
                          resolveMedia={resolveMedia}
                          resolveMediaKind={resolveMediaKind}
                          preview
                        />
                        <span>{slide.label}</span>
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </section>
          ))
        )}
      </main>

      <footer className="share-footer">
        <span>Shared from Anthem</span>
        <span>{churchName}</span>
      </footer>
    </div>
  );
}
