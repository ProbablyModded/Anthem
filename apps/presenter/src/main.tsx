import { createRoot } from 'react-dom/client';
import { Control } from './Control';
import { OutputView } from './Output';
import { StageView } from './Stage';
import { WebRemote } from './WebRemote';
import { WebStage } from './WebStage';
import './presenter.css';

const mode = new URLSearchParams(window.location.search).get('mode') ?? 'control';

function App() {
  if (mode === 'output') return <OutputView />;
  if (mode === 'stage') return <StageView />;
  if (mode === 'webstage') return <WebStage />;
  if (mode === 'webremote') return <WebRemote />;
  return <Control />;
}

createRoot(document.getElementById('root')!).render(<App />);
