import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { ContextMenuProvider } from '@anthem/renderer';
import { Control } from './Control';
import { OutputView } from './Output';
import { StageView } from './Stage';
import { WebRemote } from './WebRemote';
import { WebStage } from './WebStage';
import './presenter.css';

const mode = new URLSearchParams(window.location.search).get('mode') ?? 'control';

// Dev-only click-to-annotate overlay for giving Claude UI feedback.
// import.meta.env.DEV is false in `vite build`, so this import is dropped from release builds.
const DevAnnotate = import.meta.env.DEV
  ? lazy(() => import('agentation').then((m) => ({ default: m.Agentation })))
  : null;
const annotateEndpoint = import.meta.env.VITE_AGENTATION_ENDPOINT as string | undefined;

function App() {
  if (mode === 'output') return <OutputView />;
  if (mode === 'stage') return <StageView />;
  if (mode === 'webstage') return <WebStage />;
  if (mode === 'webremote') return <WebRemote />;
  // The control window has right-click menus (cue deck); outputs and stages never do.
  return (
    <ContextMenuProvider>
      <Control />
    </ContextMenuProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    {DevAnnotate && mode !== 'output' && (
      <Suspense fallback={null}>
        <DevAnnotate appName={`Anthem Presenter (${mode})`} endpoint={annotateEndpoint} />
      </Suspense>
    )}
  </>,
);
