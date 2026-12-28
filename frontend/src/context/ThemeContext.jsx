import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { session } from '../api/client';

const ThemeContext = createContext(null);

const getSystemTheme = () => {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
};

const normalizePreference = (value) => (
  value === 'light' || value === 'dark' || value === 'auto' ? value : 'auto'
);

export function ThemeProvider({ children }) {
  // Preferencia del usuario: 'light', 'dark' o 'auto' (sigue al sistema).
  const [preference, setPreference] = useState(() => {
    const saved = session.getTheme();
    if (saved === 'light' || saved === 'dark' || saved === 'auto') return saved;
    return 'auto';
  });
  const [systemTheme, setSystemTheme] = useState(getSystemTheme);

  useEffect(() => {
    if (preference !== 'auto') return undefined;
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return undefined;
    const onChange = () => setSystemTheme(media.matches ? 'dark' : 'light');
    onChange();
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, [preference]);

  const theme = preference === 'auto' ? systemTheme : preference;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    session.setTheme(preference);
  }, [theme, preference]);

  const setTheme = useCallback((next) => {
    setPreference(normalizePreference(next));
  }, []);

  const toggleTheme = useCallback(
    (event) => {
      const next = theme === 'dark' ? 'light' : 'dark';
      const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const canAnimate =
        typeof document !== 'undefined' &&
        typeof document.startViewTransition === 'function' &&
        !reduced;

      if (!canAnimate) {
        setPreference(next);
        return;
      }

      const x = typeof event?.clientX === 'number' ? event.clientX : window.innerWidth - 42;
      const y = typeof event?.clientY === 'number' ? event.clientY : 42;
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

      document.documentElement.classList.add('theme-transitioning');
      const cleanup = () => document.documentElement.classList.remove('theme-transitioning');

      try {
        const transition = document.startViewTransition(() => {
          flushSync(() => setPreference(next));
        });
        transition.ready
          ?.then(() => {
            document.documentElement.animate(
              {
                clipPath: [
                  `circle(0px at ${x}px ${y}px)`,
                  `circle(${radius}px at ${x}px ${y}px)`,
                ],
              },
              {
                duration: 620,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                pseudoElement: '::view-transition-new(root)',
              }
            );
          })
          .catch(() => {});
        transition.finished?.finally(cleanup);
        transition.updateCallbackDone?.catch(() => {});
      } catch {
        cleanup();
        setPreference(next);
      }
    },
    [theme]
  );

  const value = useMemo(
    () => ({ theme, preference, setTheme, toggleTheme }),
    [theme, preference, setTheme, toggleTheme]
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme debe usarse dentro de ThemeProvider');
  return ctx;
};
