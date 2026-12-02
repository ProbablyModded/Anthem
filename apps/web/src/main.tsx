import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// Dev-only click-to-annotate overlay for giving Claude UI feedback.
// import.meta.env.DEV is false in `vite build`, so this import is dropped from release builds.
const DevAnnotate = import.meta.env.DEV
  ? lazy(() => import('agentation').then((m) => ({ default: m.Agentation })))
  : null;
const annotateEndpoint = import.meta.env.VITE_AGENTATION_ENDPOINT as string | undefined;

/** Tracks the current route so annotations name the page they came from. */
function useRoutePath(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    const wrap = (method: 'pushState' | 'replaceState') => {
      const original = history[method];
      history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
        const result = original.apply(this, args);
        update();
        return result;
      } as History['pushState'];
      return () => {
        history[method] = original;
      };
    };
    const unwrapPush = wrap('pushState');
    const unwrapReplace = wrap('replaceState');
    window.addEventListener('popstate', update);
    return () => {
      unwrapPush();
      unwrapReplace();
      window.removeEventListener('popstate', update);
    };
  }, []);
  return path;
}

function DevAnnotateOverlay() {
  const route = useRoutePath();
  if (!DevAnnotate) return null;
  return (
    <Suspense fallback={null}>
      <DevAnnotate appName={`Anthem Web (${route})`} endpoint={annotateEndpoint} />
    </Suspense>
  );
}

// Offline: a service worker keeps the app itself on this device so it opens again while the
// server is unreachable (see public/sw.js). Release builds only, in a browser (Anthem Presenter
// has its own offline copy), and only where browsers allow it (HTTPS or localhost).
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext && !('anthemPresenter' in window)) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {DevAnnotate ? <DevAnnotateOverlay /> : null}
  </StrictMode>,
);
