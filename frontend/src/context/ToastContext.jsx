import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());
  const dismissing = useRef(new Set());

  const dismiss = useCallback((id) => {
    if (dismissing.current.has(id)) return;
    dismissing.current.add(id);
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    const exitTimer = setTimeout(() => {
      timers.current.delete(id);
      dismissing.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 190);
    timers.current.set(id, exitTimer);
  }, []);

  const push = useCallback(
    (type, message) => {
      if (!message) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const duration = type === 'error' ? 7000 : 4500;
      setToasts((prev) => [...prev.slice(-3), { id, type, message, duration }]);
      const timer = setTimeout(() => dismiss(id), duration);
      timers.current.set(id, timer);
    },
    [dismiss]
  );

  const toast = useMemo(
    () => ({
      success: (message) => push('success', message),
      error: (message) => push('error', message),
      info: (message) => push('info', message),
    }),
    [push]
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => {
          const Icon = t.type === 'success' ? CheckCircle2 : t.type === 'error' ? AlertCircle : Info;
          return (
            <div
              key={t.id}
              className={`toast ${t.type}${t.leaving ? ' is-leaving' : ''}`}
              role={t.type === 'error' ? 'alert' : 'status'}
              style={{ '--toast-duration': `${t.duration || 4500}ms` }}
            >
              <span className="toast-icon-wrap" aria-hidden="true">
                <Icon size={16} className="toast-icon" />
              </span>
              <div className="toast-content">{t.message}</div>
              <button type="button" className="toast-close" onClick={() => dismiss(t.id)} aria-label="Cerrar notificación">
                <X size={15} />
              </button>
              <span className="toast-progress" aria-hidden="true" />
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast debe usarse dentro de ToastProvider');
  return ctx.toast;
};
