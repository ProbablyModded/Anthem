import { useCallback, useEffect, useState } from 'react';
import type { BuiltInStyleState, SlideStyle } from '@anthem/shared';
import { setBuiltInStyleState, setCustomStyles } from '@anthem/shared';
import { api } from './api';

/** Loads themes and templates and registers the saved ones (and built-in edits) for slide generation. */
export function useSlideStyles() {
  const [styles, setStyles] = useState<SlideStyle[]>([]);
  const [builtInState, setBuiltInState] = useState<BuiltInStyleState>({ overrides: {}, deleted: [] });
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const data = await api<{ styles: SlideStyle[]; builtInState?: BuiltInStyleState }>('/api/themes');
      setBuiltInStyleState(data.builtInState);
      setBuiltInState(data.builtInState ?? { overrides: {}, deleted: [] });
      setCustomStyles(data.styles.filter((style) => !style.builtIn));
      setStyles(data.styles);
      return data.styles;
    } catch {
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { styles, loading, reload, builtInState };
}
