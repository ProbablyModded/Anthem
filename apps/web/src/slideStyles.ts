import { useCallback, useEffect, useState } from 'react';
import type { SlideStyle } from '@anthem/shared';
import { setCustomStyles } from '@anthem/shared';
import { api } from './api';

/** Loads themes and templates and registers the saved ones for slide generation. */
export function useSlideStyles() {
  const [styles, setStyles] = useState<SlideStyle[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const data = await api<{ styles: SlideStyle[] }>('/api/themes');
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

  return { styles, loading, reload };
}
