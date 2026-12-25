import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { session } from '../api/client';

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(() => {
    const saved = session.getTheme();
    if (saved === 'light' || saved === 'dark') return saved;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    session.setTheme(theme);
  }, [theme]);

  const setTheme = useCallback((next) => {
    setThemeState(next === 'dark' ? 'dark' : 'light');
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
        setThemeState(next);
        return;
      }

      const x = typeof event?.clientX === 'number' ? event.clientX : window.innerWidth - 42;
      const y = typeof event?.clientY === 'number' ? event.clientY : 42;
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

      document.documentElement.classList.add('theme-transitioning');
      const cleanup = () => document.documentElement.classList.remove('theme-transitioning');

      try {
        const transition = document.startViewTransition(() => {
          flushSync(() => setThemeState(next));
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
        setThemeState(next);
      }
    },
    [theme]
  );

  const value = useMemo(() => ({ theme, setTheme, toggleTheme }), [theme, setTheme, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme debe usarse dentro de ThemeProvider');
  return ctx;
};
