import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, LogIn, LogOut } from 'lucide-react';

const SessionTransitionContext = createContext(null);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const prefersReducedMotion = () => {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};

/**
 * Coordina las transiciones de inicio y cierre de sesión con una capa
 * translúcida que cubre el cambio de pantalla.
 */
export function SessionTransitionProvider({ children }) {
  const [state, setState] = useState(null);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const runTransition = useCallback(async (config = {}, action) => {
    const settings = typeof config === 'string' ? { label: config } : (config || {});
    if (busyRef.current) return action?.();
    if (typeof action !== 'function' || prefersReducedMotion()) {
      return action?.();
    }

    busyRef.current = true;
    const variant = settings.variant || 'default';
    setState({
      phase: 'enter',
      label: settings.label || 'Un momento…',
      sublabel: settings.sublabel || '',
      variant,
    });

    await wait(300);
    try {
      await action();
    } catch (error) {
      console.error('[session-transition]', error);
    }

    // Da tiempo a que la nueva pantalla monte y cargue datos antes de revelarla.
    await wait(variant === 'login' ? 480 : 280);
    if (!aliveRef.current) {
      busyRef.current = false;
      return undefined;
    }
    setState((prev) => (prev ? { ...prev, phase: 'exit' } : prev));
    await wait(440);
    if (!aliveRef.current) {
      busyRef.current = false;
      return undefined;
    }
    setState(null);
    busyRef.current = false;
    return undefined;
  }, []);

  const value = useMemo(() => ({ runTransition }), [runTransition]);

  const Icon = state?.variant === 'logout' ? LogOut : state?.variant === 'login' ? LogIn : BarChart3;
  const phaseClass = state?.phase === 'exit' ? 'is-leaving' : 'is-entering';

  return (
    <SessionTransitionContext.Provider value={value}>
      {children}
      {state && (
        <div
          className={`session-transition session-${state.variant} ${phaseClass}`}
          role="status"
          aria-live="polite"
          aria-label={state.label}
        >
          <div className="session-transition-ambient" aria-hidden="true">
            <span className="st-blob st-a" />
            <span className="st-blob st-b" />
            <span className="st-blob st-c" />
          </div>
          <div className="session-transition-panel">
            <div className="session-transition-mark">
              <Icon size={26} />
            </div>
            <div className="session-transition-title">{state.label}</div>
            {state.sublabel && <div className="session-transition-sub">{state.sublabel}</div>}
            <div className="session-transition-progress" aria-hidden="true">
              <span />
            </div>
          </div>
        </div>
      )}
    </SessionTransitionContext.Provider>
  );
}

export function useSessionTransition() {
  const ctx = useContext(SessionTransitionContext);
  if (!ctx) throw new Error('useSessionTransition debe usarse dentro de SessionTransitionProvider');
  return ctx;
}
