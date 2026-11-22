import { useMemo, useState, type ReactNode } from 'react';
import {
  AudioLines,
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Eye,
  LayoutGrid,
  ListMusic,
  Menu,
  Monitor,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Radio,
  Search,
  Settings2,
  ShieldCheck,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Wifi,
} from 'lucide-react';

type Verse = { label: string; text: string };
type ServiceItem = { id: string; title: string; kind: string; time: string; verses: Verse[]; theme: string };

const service: ServiceItem[] = [
  {
    id: 'welcome', title: 'Welcome loop', kind: 'Announcements', time: '9:45 AM', theme: 'lake',
    verses: [
      { label: 'Welcome', text: 'Welcome to CityHope\nWe are glad you are here' },
      { label: 'Upcoming', text: 'Find your next step\ncityhope.org' },
      { label: 'Giving', text: 'Give online\ncityhope.org/give' },
    ],
  },
  {
    id: 'gathering', title: 'Gathering & prayer', kind: 'Service moment', time: '10:00 AM', theme: 'warm',
    verses: [
      { label: 'Gathering', text: 'Let us gather our hearts\nand worship together' },
      { label: 'Prayer', text: 'God of grace, be present\namong us today' },
    ],
  },
  {
    id: 'amazing-grace', title: 'Amazing Grace', kind: 'Song', time: '10:06 AM', theme: 'mountain',
    verses: [
      { label: 'Verse 1', text: 'Amazing grace, how sweet the sound\nThat saved a wretch like me' },
      { label: 'Chorus', text: 'My chains are gone, I’ve been set free\nMy God, my Savior has ransomed me' },
      { label: 'Verse 2', text: '’Twas grace that taught my heart to fear\nAnd grace my fears relieved' },
      { label: 'Chorus', text: 'My chains are gone, I’ve been set free\nMy God, my Savior has ransomed me' },
      { label: 'Bridge', text: 'The earth shall soon dissolve like snow\nThe sun forbear to shine' },
    ],
  },
  {
    id: 'scripture', title: 'Romans 8:31–39', kind: 'Scripture', time: '10:13 AM', theme: 'scripture',
    verses: [
      { label: 'Romans 8:31', text: 'If God is for us, who can be against us?' },
      { label: 'Romans 8:32', text: 'He who did not spare his own Son, but gave him up for us all...' },
      { label: 'Romans 8:38', text: 'Neither death nor life, angels nor rulers...' },
    ],
  },
  {
    id: 'goodness', title: 'Goodness of God', kind: 'Song', time: '10:17 AM', theme: 'sunrise',
    verses: [
      { label: 'Verse 1', text: 'I love You, Lord\nOh, Your mercy never fails me' },
      { label: 'Chorus', text: 'All my life You have been faithful\nAll my life You have been so, so good' },
      { label: 'Bridge', text: 'Your goodness is running after\nIt’s running after me' },
    ],
  },
  {
    id: 'message', title: 'The table is wide', kind: 'Message', time: '10:24 AM', theme: 'message',
    verses: [
      { label: 'Title', text: 'The table is wide\nRomans 8:31–39' },
      { label: 'Point 1', text: 'Nothing can separate us\nfrom the love of God' },
    ],
  },
  {
    id: 'sending', title: 'Sending & blessing', kind: 'Service moment', time: '10:54 AM', theme: 'warm',
    verses: [
      { label: 'Blessing', text: 'Go in peace, held by grace\nand led by love' },
    ],
  },
];

function Background({ theme, children }: { theme: string; children: ReactNode }) {
  return <div className={`slide-art art-${theme}`}><div className="art-wash" />{children}</div>;
}

function SlideCard({ item, verse, index, selected, onClick }: {
  item: ServiceItem; verse: Verse; index: number; selected: boolean; onClick: () => void;
}) {
  return (
    <button className={`slide-card ${selected ? 'is-selected' : ''}`} onClick={onClick} type="button" aria-pressed={selected}>
      <Background theme={item.theme}><span className="slide-card-copy">{verse.text}</span></Background>
      <span className="slide-card-meta"><span>{verse.label}</span><span>{String(index + 1).padStart(2, '0')}</span></span>
    </button>
  );
}

export function App() {
  const [activeId, setActiveId] = useState('amazing-grace');
  const [activeSlide, setActiveSlide] = useState(2);
  const [view, setView] = useState<'flow' | 'single'>('flow');
  const [content, setContent] = useState<'slides' | 'lyrics'>('slides');
  const [isDemoLive, setIsDemoLive] = useState(false);
  const [isBlack, setIsBlack] = useState(false);
  const [isClear, setIsClear] = useState(false);
  const [query, setQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeIndex = Math.max(0, service.findIndex((item) => item.id === activeId));
  const current = service[activeIndex];
  const nextItem = service[activeIndex + 1];
  const verse = current.verses[Math.min(activeSlide, current.verses.length - 1)] ?? { label: '', text: '' };
  const filtered = useMemo(() => service.filter((item) => item.title.toLowerCase().includes(query.toLowerCase())), [query]);

  function selectItem(item: ServiceItem) {
    setActiveId(item.id);
    setActiveSlide(0);
    setIsBlack(false);
    setIsClear(false);
    setMobileMenuOpen(false);
  }

  function changeSlide(next: number) {
    setActiveSlide(Math.max(0, Math.min(current.verses.length - 1, next)));
    setIsBlack(false);
    setIsClear(false);
  }

  function selectNextItem() {
    if (nextItem) selectItem(nextItem);
  }

  function renderContent(item: ServiceItem, itemIndex: number, compact = false) {
    const activeForItem = item.id === activeId;
    return (
      <section className={`flow-section ${activeForItem ? 'section-current' : ''}`} key={item.id}>
        <button className="flow-section-heading" type="button" onClick={() => selectItem(item)}>
          <span className="flow-index">{String(itemIndex + 1).padStart(2, '0')}</span>
          <span className="flow-heading-copy"><strong>{item.title}</strong><small>{item.kind} <span>·</span> {item.time}</small></span>
          {activeForItem ? <span className="current-tag"><span /> Current</span> : <ChevronRight size={16} />}
        </button>
        {content === 'slides' ? (
          <div className={`slide-grid ${compact ? 'slide-grid-compact' : ''}`}>
            {item.verses.map((entry, index) => <SlideCard key={`${item.id}-${index}`} item={item} verse={entry} index={index} selected={activeForItem && activeSlide === index} onClick={() => { setActiveId(item.id); setActiveSlide(index); setIsBlack(false); setIsClear(false); }} />)}
          </div>
        ) : (
          <div className="lyric-list">
            {item.verses.map((entry, index) => (
                <button type="button" className={`lyric-row ${activeForItem && activeSlide === index ? 'lyric-selected' : ''}`} key={`${item.id}-${index}`} onClick={() => { setActiveId(item.id); setActiveSlide(index); setIsBlack(false); setIsClear(false); }}>
                <span className="lyric-label">{entry.label}</span><span className="lyric-text">{entry.text}</span>
                {activeForItem && activeSlide === index ? <span className="lyric-current"><Radio size={13} /> Selected</span> : null}
              </button>
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="mobile-menu icon-button" type="button" aria-label="Toggle service list" onClick={() => setMobileMenuOpen(!mobileMenuOpen)}><Menu size={19} /></button>
        <div className="brand-lockup"><span className="brand-mark"><AudioLines size={18} strokeWidth={2.4} /></span><span className="brand-name">anthem</span><span className="brand-divider" /><span className="product-name">Presenter</span></div>
        <div className="topbar-center"><span className="church-name">CityHope Church</span><ChevronDown size={14} /><span className="topbar-separator" /><span className="service-date">Sunday, November 22</span></div>
        <div className="topbar-actions"><span className="prototype-chip"><Sparkles size={13} /> Prototype</span><span className="connection-chip"><Wifi size={14} /> Local demo</span><button className="icon-button top-help" type="button" aria-label="Help"><CircleHelp size={18} /></button><button className="avatar" type="button" aria-label="Account">N</button></div>
      </header>

      <div className="workbench">
        <aside className={`service-sidebar ${mobileMenuOpen ? 'sidebar-open' : ''}`}>
          <div className="sidebar-head"><div><span className="eyebrow">Live service</span><h1>Sunday gathering</h1></div><button className="icon-button subtle" type="button" aria-label="Service options"><MoreHorizontal size={18} /></button></div>
          <div className="service-time"><span className="time-dot" /><span>10:00 AM</span><span className="time-divider">·</span><span>7 items</span><button type="button" className="service-time-more" aria-label="Service settings"><Settings2 size={15} /></button></div>
          <label className="service-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find in service" /><kbd>/</kbd></label>
          <div className="service-list-label"><span>ORDER OF SERVICE</span><button type="button" aria-label="Reorder service"><SlidersHorizontal size={14} /></button></div>
          <nav className="service-list" aria-label="Service order">
            {filtered.map((item) => {
              const originalIndex = service.findIndex((entry) => entry.id === item.id);
              const selected = item.id === activeId;
              const passed = originalIndex < activeIndex;
              return (
                <button className={`service-row ${selected ? 'service-row-active' : ''}`} type="button" key={item.id} onClick={() => selectItem(item)} aria-current={selected ? 'step' : undefined}>
                  <span className={`service-number ${passed ? 'is-complete' : ''}`}>{passed ? <Check size={13} /> : String(originalIndex + 1).padStart(2, '0')}</span>
                  <span className="service-row-copy"><strong>{item.title}</strong><small>{item.kind}</small></span>
                  {selected ? <span className="service-row-live"><span /> Now</span> : <span className="service-row-time">{item.time}</span>}
                </button>
              );
            })}
          </nav>
          <button className="add-item" type="button"><span>+</span> Add to service</button>
          <div className="sidebar-bottom"><div className="rehearsal-card"><div className="rehearsal-icon"><ShieldCheck size={17} /></div><div><strong>Ready for service</strong><span>All local content is available</span></div><Check size={15} className="rehearsal-check" /></div><button className="sidebar-settings" type="button"><Settings2 size={16} /> Presentation settings <ChevronRight size={15} /></button></div>
        </aside>

        <main className="main-workspace">
          <div className="workspace-toolbar">
            <div className="workspace-label"><span className="eyebrow">Presentation</span><span className="toolbar-dot">/</span><span className="toolbar-current">{view === 'flow' ? 'Service flow' : 'Focused item'}</span></div>
            <div className="toolbar-controls">
              <div className="segmented" role="group" aria-label="Service view">
                <button type="button" className={view === 'flow' ? 'selected' : ''} aria-pressed={view === 'flow'} onClick={() => setView('flow')}><ListMusic size={15} /> Flow</button>
                <button type="button" className={view === 'single' ? 'selected' : ''} aria-pressed={view === 'single'} onClick={() => setView('single')}><Music2 size={15} /> Item</button>
              </div>
              <span className="toolbar-divider" />
              <div className="segmented view-segment" role="group" aria-label="Content view">
                <button type="button" className={content === 'slides' ? 'selected' : ''} aria-pressed={content === 'slides'} onClick={() => setContent('slides')}><LayoutGrid size={15} /> Slides</button>
                <button type="button" className={content === 'lyrics' ? 'selected' : ''} aria-pressed={content === 'lyrics'} onClick={() => setContent('lyrics')}><ListMusic size={15} /> Lyrics</button>
              </div>
            </div>
          </div>

          <div className="content-scroll">
            <div className="item-title-row"><div><span className="eyebrow">CURRENT ITEM <span className="eyebrow-separator">·</span> {current.kind.toUpperCase()}</span><h2>{current.title}</h2><p>{current.time} <span>·</span> {current.verses.length} slides <span>·</span> Arrangement: <strong>Default</strong> <ChevronDown size={13} /></p></div><button type="button" className="outline-button item-more"><MoreHorizontal size={17} /> <span>More</span></button></div>

            {view === 'single' ? (
              <div className="focused-view">
                <div className="focused-head"><div><strong>{current.title}</strong><span>{current.verses.length} slides in this item</span></div><button type="button" className="text-button">Edit song <ChevronRight size={14} /></button></div>
                {renderContent(current, activeIndex)}
                {nextItem ? <button className="next-item-banner" type="button" onClick={selectNextItem}><span className="next-item-icon"><SkipForward size={17} /></span><span><small>UP NEXT</small><strong>{nextItem.title}</strong></span><span className="next-item-type">{nextItem.kind}</span><ChevronRight size={17} /></button> : null}
              </div>
            ) : (
              <div className="flow-view">
                {service.slice(activeIndex, Math.min(service.length, activeIndex + 3)).map((item, offset) => renderContent(item, activeIndex + offset, offset > 0))}
                {activeIndex + 3 < service.length ? <button className="show-rest-button" type="button" onClick={() => setView('single')}>Continue through service order <ChevronRight size={15} /></button> : null}
              </div>
            )}
          </div>
          <footer className="workspace-footer"><span><kbd>←</kbd><kbd>→</kbd> Navigate slides</span><span><kbd>Space</kbd> Next slide</span><span><kbd>B</kbd> Black screen</span><span className="footer-save"><Check size={14} /> Changes saved locally</span></footer>
        </main>

        <aside className="output-panel">
          <div className="output-panel-head"><div><span className="eyebrow">AUDIENCE OUTPUT</span><div className="output-target"><Monitor size={16} /><strong>Sanctuary screen</strong><ChevronDown size={14} /></div></div><button className="icon-button subtle" type="button" aria-label="Output options"><MoreHorizontal size={18} /></button></div>
          <div className={`audience-preview ${isBlack ? 'preview-black' : ''}`}>
            <div className="preview-top-label"><span className={isDemoLive ? 'on-air' : 'preview-label'}><span />{isDemoLive ? 'LIVE · DEMO' : 'PREVIEW'}</span><button type="button" className="expand-preview" aria-label="Expand preview"><Eye size={15} /></button></div>
            {!isBlack ? <Background theme={current.theme}><div className={`audience-lyrics ${isClear ? 'lyrics-cleared' : ''}`}><span>{verse.label}</span><p>{verse.text}</p></div></Background> : <div className="black-screen-label">Black screen active</div>}
          </div>
          <div className="preview-caption"><span>Preview updates as you browse</span><span className="resolution">16:9</span></div>
          <div className="output-status"><span className="status-icon"><Monitor size={16} /></span><span><strong>Demo output</strong><small>Simulated screen · 1920 × 1080</small></span><span className="status-ready"><span /> Ready</span></div>
          <div className="output-controls">
            <div className="transport-controls"><button type="button" className="transport-side" onClick={() => changeSlide(activeSlide - 1)} disabled={activeSlide === 0} aria-label="Previous slide"><SkipBack size={18} /></button><button type="button" className="go-live-button" onClick={() => setIsDemoLive(!isDemoLive)}>{isDemoLive ? <><Pause size={16} /> End demo</> : <><Play size={16} fill="currentColor" /> Go live</>}</button><button type="button" className="transport-side" onClick={() => activeSlide < current.verses.length - 1 ? changeSlide(activeSlide + 1) : selectNextItem()} aria-label="Next slide"><SkipForward size={18} /></button></div>
            <div className="slide-position"><span>{String(activeSlide + 1).padStart(2, '0')} <i>/</i> {String(current.verses.length).padStart(2, '0')}</span><div className="progress-track"><span style={{ width: `${((activeSlide + 1) / current.verses.length) * 100}%` }} /></div></div>
            <div className="quick-actions"><button className={isBlack ? 'quick-active' : ''} type="button" onClick={() => { setIsBlack(!isBlack); setIsClear(false); }}><Square size={15} /> Black</button><button className={isClear ? 'quick-active' : ''} type="button" onClick={() => { setIsClear(!isClear); setIsBlack(false); }}><Eye size={15} /> Clear</button><button type="button"><Bell size={15} /> Alert</button></div>
          </div>
          <div className="up-next-card"><div className="up-next-heading"><span>UP NEXT</span><button type="button" aria-label="Next item options"><MoreHorizontal size={16} /></button></div>{nextItem ? <button className="up-next-content" type="button" onClick={selectNextItem}><span className="up-next-art"><Background theme={nextItem.theme}><Music2 size={17} /></Background></span><span className="up-next-copy"><strong>{nextItem.title}</strong><small>{nextItem.kind} <span>·</span> {nextItem.time}</small></span><ChevronRight size={16} /></button> : <div className="no-next">You have reached the end of the service.</div>}</div>
          <div className="panel-bottom"><button type="button"><AudioLines size={15} /> Audio <span>On</span><ChevronDown size={14} /></button><button type="button"><Settings2 size={15} /> Output setup</button></div>
        </aside>
      </div>
      <div className="mobile-live-bar"><button type="button" className="mobile-prev" onClick={() => changeSlide(activeSlide - 1)} aria-label="Previous slide"><ChevronLeft size={20} /></button><button type="button" className="mobile-next" onClick={() => activeSlide < current.verses.length - 1 ? changeSlide(activeSlide + 1) : selectNextItem()}><span>Next</span><ChevronRight size={19} /></button><button type="button" className={`mobile-go ${isDemoLive ? 'mobile-go-live' : ''}`} onClick={() => setIsDemoLive(!isDemoLive)}>{isDemoLive ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}{isDemoLive ? 'End demo' : 'Go live'}</button></div>
    </div>
  );
}
