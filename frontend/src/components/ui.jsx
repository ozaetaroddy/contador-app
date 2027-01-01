import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Loader2,
} from 'lucide-react';
import { cn } from '../lib/format';

export function Button({
  variant = 'secondary',
  size,
  icon: Icon,
  children,
  loading = false,
  className,
  type = 'button',
  disabled,
  ...props
}) {
  return (
    <button
      type={type}
      className={cn(
        'btn',
        `btn-${variant}`,
        size === 'sm' && 'btn-sm',
        size === 'lg' && 'btn-lg',
        !children && 'btn-icon',
        !children && size === 'sm' && 'btn-icon',
        className
      )}
      disabled={disabled || loading}
      {...props}
    >
      {loading ? <Loader2 size={16} className="spin-icon" style={{ animation: 'spin 0.8s linear infinite' }} /> : Icon ? <Icon size={16} /> : null}
      {children}
    </button>
  );
}

export function IconButton({ icon: Icon, label, variant = 'ghost', size, ...props }) {
  return (
    <Button variant={variant} size={size} aria-label={label} title={label} {...props}>
      <Icon size={size === 'sm' ? 15 : 17} />
    </Button>
  );
}

export function Field({ label, hint, required, error, children, className, optional }) {
  return (
    <div className={cn('field', className)}>
      {label && (
        <label className="field-label">
          {label}
          {required && <span className="field-required">*</span>}
          {optional && <span className="tertiary xsmall" style={{ fontWeight: 400 }}>(opcional)</span>}
        </label>
      )}
      {children}
      {error && <span className="field-error">{error}</span>}
      {hint && !error && (
        <span className="field-hint">
          <Info size={12} />
          <span>{hint}</span>
        </span>
      )}
    </div>
  );
}

export const Input = React.forwardRef(function Input({ className, error, ...props }, ref) {
  return <input ref={ref} className={cn('input', error && 'error', className)} {...props} />;
});

export const Textarea = React.forwardRef(function Textarea({ className, error, ...props }, ref) {
  return <textarea ref={ref} className={cn('textarea', error && 'error', className)} {...props} />;
});

export const Select = React.forwardRef(function Select({ className, error, children, ...props }, ref) {
  return (
    <select ref={ref} className={cn('select', error && 'error', className)} {...props}>
      {children}
    </select>
  );
});

export function Checkbox({ label, description, checked, onChange, disabled, name }) {
  return (
    <label className="checkbox-row">
      <input
        type="checkbox"
        name={name}
        checked={Boolean(checked)}
        onChange={(e) => onChange?.(e.target.checked, e)}
        disabled={disabled}
      />
      <span>
        {label && <strong>{label}</strong>}
        {description && <small>{description}</small>}
      </span>
    </label>
  );
}

export function Switch({ checked, onChange, label, description, disabled }) {
  return (
    <div className="row between top" style={{ gap: 16 }}>
      <div className="grow">
        {label && <div className="strong" style={{ fontSize: 13 }}>{label}</div>}
        {description && <div className="small muted" style={{ marginTop: 2, lineHeight: 1.45 }}>{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(checked)}
        aria-label={label}
        className={cn('switch', checked && 'on')}
        onClick={() => !disabled && onChange?.(!checked)}
        disabled={disabled}
      />
    </div>
  );
}

export function Card({ children, className, ...props }) {
  return (
    <section className={cn('card', className)} {...props}>
      {children}
    </section>
  );
}

export function CardHeader({ title, subtitle, action, bordered = false }) {
  return (
    <div className={cn('card-header', bordered && 'bordered')}>
      <div>
        {title && <h2 className="card-title">{title}</h2>}
        {subtitle && <p className="card-subtitle">{subtitle}</p>}
      </div>
      {action && <div className="row gap-8">{action}</div>}
    </div>
  );
}

export function CardBody({ children, flush = false, className }) {
  return <div className={cn('card-body', flush && 'flush', className)}>{children}</div>;
}

export function PageHeader({ title, subtitle, actions, onBack, backLabel, children }) {
  return (
    <div className="page-header">
      <div>
        {onBack && (
          <button type="button" className="back-link" onClick={onBack}>
            <ChevronLeft size={15} /> {backLabel || 'Volver'}
          </button>
        )}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
        {children}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Badge({ tone = 'neutral', children, dot = false, style }) {
  return (
    <span className={`badge badge-${tone}`} style={style}>
      {dot && <span className="status-dot" />}
      {children}
    </span>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, description, action }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">
        <Icon size={22} />
      </div>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="mt-8">{action}</div>}
    </div>
  );
}

export function Spinner({ large = false }) {
  return <span className={cn('spinner', large && 'lg')} aria-label="Cargando" />;
}

export function Loading({ label = 'Cargando…' }) {
  return (
    <div className="loading-inline">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}

export function FullScreenLoading({ label = 'Cargando…' }) {
  return (
    <div className="loading-screen">
      <Spinner large />
      <span>{label}</span>
    </div>
  );
}

export function Alert({ tone = 'info', title, children, action, icon, className, style }) {
  const Icon =
    icon ||
    (tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
      ? AlertTriangle
      : tone === 'danger'
      ? AlertCircle
      : Info);
  return (
    <div className={cn(`alert alert-${tone}`, className)} style={style} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon size={17} />
      <div className="grow">
        {title && <strong>{title}</strong>}
        {title && children ? <div style={{ marginTop: 2 }}>{children}</div> : children}
      </div>
      {action}
    </div>
  );
}

export function DraftNotice({ restored, savedAt, onDiscard, label = 'Borrador restaurado' }) {
  if (!restored) return null;
  let detail = 'Recuperamos lo que estabas escribiendo. Se guarda automáticamente en este dispositivo.';
  if (savedAt) {
    try {
      detail = `Recuperamos lo que estabas escribiendo (${new Date(savedAt).toLocaleString('es-EC')}). Se guarda automáticamente en este dispositivo.`;
    } catch {
      /* fecha inválida */
    }
  }
  return (
    <Alert
      tone="info"
      title={label}
      className="draft-notice"
      action={
        onDiscard ? (
          <Button variant="secondary" size="sm" onClick={onDiscard}>
            Descartar borrador
          </Button>
        ) : null
      }
    >
      <span className="small">{detail}</span>
    </Alert>
  );
}

export function Tabs({ tabs, value, onChange }) {
  const listRef = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const [indicator, setIndicator] = useState({ ready: false, left: 0, top: 0, width: 0, height: 0 });

  const updateEdges = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = {
      left: el.scrollLeft > 4,
      right: max > 4 && el.scrollLeft < max - 4,
    };
    setEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, []);

  // Indicador deslizante estilo iOS: una única pastilla que se desplaza con
  // física suave hasta la pestaña activa en lugar de encenderse de golpe.
  const syncIndicator = useCallback(() => {
    const el = listRef.current;
    const active = el?.querySelector('.tab.active');
    if (!el || !active) return;
    const listRect = el.getBoundingClientRect();
    const tabRect = active.getBoundingClientRect();
    const next = {
      ready: true,
      left: tabRect.left - listRect.left - el.clientLeft + el.scrollLeft,
      top: tabRect.top - listRect.top - el.clientTop + el.scrollTop,
      width: tabRect.width,
      height: tabRect.height,
    };
    setIndicator((prev) => (
      prev.ready &&
      Math.abs(prev.left - next.left) < 0.5 &&
      Math.abs(prev.top - next.top) < 0.5 &&
      Math.abs(prev.width - next.width) < 0.5 &&
      Math.abs(prev.height - next.height) < 0.5
        ? prev
        : next
    ));
  }, []);

  useLayoutEffect(() => {
    syncIndicator();
  }, [value, tabs, syncIndicator]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return undefined;
    updateEdges();
    el.addEventListener('scroll', updateEdges, { passive: true });
    let observer;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        updateEdges();
        syncIndicator();
      });
      observer.observe(el);
    }
    window.addEventListener('resize', updateEdges);
    return () => {
      el.removeEventListener('scroll', updateEdges);
      observer?.disconnect();
      window.removeEventListener('resize', updateEdges);
    };
  }, [updateEdges, tabs, syncIndicator]);

  useEffect(() => {
    const el = listRef.current;
    const active = el?.querySelector('.tab.active');
    if (!el || !active) return;
    const listRect = el.getBoundingClientRect();
    const tabRect = active.getBoundingClientRect();
    if (tabRect.left < listRect.left || tabRect.right > listRect.right) {
      const target = el.scrollLeft + (tabRect.left - listRect.left) - (listRect.width - tabRect.width) / 2;
      el.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
    }
  }, [value, tabs]);

  const overflowClass = edges.left && edges.right
    ? 'has-overflow-left has-overflow-right'
    : edges.left
      ? 'has-overflow-left'
      : edges.right
        ? 'has-overflow-right'
        : '';

  return (
    <div ref={listRef} className={cn('tabs has-indicator', overflowClass)} role="tablist">
      <span
        className={cn('tab-indicator', indicator.ready && 'is-ready')}
        style={{
          width: indicator.width,
          height: indicator.height,
          transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
        }}
        aria-hidden="true"
      />
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={value === tab.value}
            className={cn('tab', value === tab.value && 'active')}
            onClick={() => onChange(tab.value)}
          >
            {Icon && <Icon size={14} />}
            {tab.label}
            {tab.count !== undefined && (
              <span className="xsmall" style={{ opacity: 0.65 }}>{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Buscar…', onClear }) {
  return (
    <div className="input-affix">
      <Search size={16} />
      <input
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      {value && onClear && (
        <button
          type="button"
          onClick={onClear}
          aria-label="Limpiar búsqueda"
          style={{
            position: 'absolute',
            right: 8,
            top: '50%',
            transform: 'translateY(-50%)',
            border: 0,
            background: 'transparent',
            color: 'var(--text-tertiary)',
            display: 'inline-flex',
            padding: 3,
          }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export function Pagination({ page = 1, pages = 1, total = 0, limit = 20, onChange, onLimitChange }) {
  const safePages = Math.max(1, pages || 1);
  const safePage = Math.min(Math.max(1, page || 1), safePages);
  const start = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const end = Math.min(total, safePage * limit);

  let pageNumbers = [];
  if (safePages <= 7) {
    pageNumbers = Array.from({ length: safePages }, (_, i) => i + 1);
  } else {
    const set = new Set([1, safePages, safePage, safePage - 1, safePage + 1]);
    if (safePage <= 3) [2, 3, 4].forEach((n) => set.add(n));
    if (safePage >= safePages - 2) [safePages - 1, safePages - 2, safePages - 3].forEach((n) => set.add(n));
    pageNumbers = Array.from(set).filter((n) => n >= 1 && n <= safePages).sort((a, b) => a - b);
  }

  return (
    <div className="pagination">
      <div>
        Mostrando <strong>{start}–{end}</strong> de <strong>{total}</strong>
        {onLimitChange && (
          <span style={{ marginLeft: 12 }}>
            <select
              className="select input-sm"
              style={{ width: 'auto', display: 'inline-block', minHeight: 28, padding: '2px 26px 2px 8px' }}
              value={limit}
              onChange={(e) => onLimitChange(Number(e.target.value))}
              aria-label="Registros por página"
            >
              {[10, 20, 50, 100].map((n) => (
                <option key={n} value={n}>{n} por página</option>
              ))}
            </select>
          </span>
        )}
      </div>
      <div className="pagination-controls">
        <button
          type="button"
          className="page-btn"
          disabled={safePage <= 1}
          onClick={() => onChange(safePage - 1)}
          aria-label="Página anterior"
        >
          <ChevronLeft size={15} />
        </button>
        {pageNumbers.map((n, idx) => {
          const prev = pageNumbers[idx - 1];
          const gap = prev && n - prev > 1;
          return (
            <React.Fragment key={n}>
              {gap && <span className="tertiary xsmall" style={{ padding: '0 2px' }}>…</span>}
              <button
                type="button"
                className={cn('page-btn', n === safePage && 'active')}
                onClick={() => onChange(n)}
              >
                {n}
              </button>
            </React.Fragment>
          );
        })}
        <button
          type="button"
          className="page-btn"
          disabled={safePage >= safePages}
          onClick={() => onChange(safePage + 1)}
          aria-label="Página siguiente"
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}

// Pila compartida de modales abiertos: solo el superior responde a Escape y
// el bloqueo de scroll se restaura cuando se cierra el último.
const modalStack = [];
let savedBodyOverflow = '';

export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md', closeOnBackdrop = true }) {
  const titleId = useId();
  const modalId = useId();
  const [rendered, setRendered] = useState(open);
  const closeTimer = useRef(null);
  // Conserva el último contenido visible para que la animación de salida no
  // dependa de props que el padre ya limpió al cerrar el modal.
  const snapshotRef = useRef({ title, subtitle, children, footer, size });
  if (open) snapshotRef.current = { title, subtitle, children, footer, size };

  // Mantiene el modal montado unos milisegundos al cerrarse para reproducir
  // una salida suave sin bloquear la interacción con la pantalla.
  useEffect(() => {
    clearTimeout(closeTimer.current);
    if (open) {
      setRendered(true);
      return undefined;
    }
    if (!rendered) return undefined;
    closeTimer.current = setTimeout(() => setRendered(false), 260);
    return () => clearTimeout(closeTimer.current);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return undefined;
    modalStack.push(modalId);
    if (modalStack.length === 1) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (modalStack[modalStack.length - 1] !== modalId) return;
      onClose?.();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const idx = modalStack.lastIndexOf(modalId);
      if (idx >= 0) modalStack.splice(idx, 1);
      if (modalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow;
      }
    };
  }, [open, onClose, modalId]);

  if (!open && !rendered) return null;
  const closing = !open;
  const view = open ? { title, subtitle, children, footer, size } : snapshotRef.current;
  const sizeClass = view.size === 'sm' ? 'modal-sm' : view.size === 'lg' ? 'modal-lg' : view.size === 'xl' ? 'modal-xl' : '';

  return createPortal(
    <div
      className={cn('modal-backdrop', closing && 'is-closing')}
      onMouseDown={(e) => {
        if (closeOnBackdrop && !closing && e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className={cn('modal', sizeClass, closing && 'is-closing')} role="dialog" aria-modal="true" aria-labelledby={view.title ? titleId : undefined}>
        {(view.title || onClose) && (
          <div className="modal-header">
            <div>
              {view.title && <h2 className="modal-title" id={titleId}>{view.title}</h2>}
              {view.subtitle && <p className="modal-subtitle">{view.subtitle}</p>}
            </div>
            {onClose && !closing && (
              <IconButton icon={X} label="Cerrar" onClick={onClose} />
            )}
          </div>
        )}
        <div className="modal-body">{view.children}</div>

        {view.footer && <div className="modal-footer">{view.footer}</div>}
      </div>
    </div>,
    document.body
  );
}

export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title = '¿Confirmar acción?',
  message,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  tone = 'danger',
  loading = false,
  confirmDisabled = false,
  children,
}) {
  return (
    <Modal
      open={open}
      onClose={loading ? undefined : onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>{cancelLabel}</Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading} disabled={confirmDisabled}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message && <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.55 }}>{message}</p>}
      {children}
    </Modal>
  );
}

export function StatCard({ label, value, icon: Icon, tone = 'blue', meta, onClick, featured = false, className }) {
  const valueTitle = typeof value === 'string' && value.length > 26 ? value : undefined;
  return (
    <div
      className={cn('stat-card', `tone-${tone}`, featured && 'is-featured', className)}
      onClick={onClick}
      style={onClick ? { cursor: 'pointer' } : undefined}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      } : undefined}
    >
      <div className="stat-top">
        <span className="stat-label">{label}</span>
        {Icon && (
          <span className={cn('stat-icon', tone === 'blue' ? '' : tone)}>
            <Icon size={17} />
          </span>
        )}
      </div>
      <div className="stat-value" title={valueTitle}>{value}</div>
      {meta && <div className="stat-meta">{meta}</div>}
    </div>
  );
}

export function ProgressBar({ value = 0, tone = 'blue' }) {
  const pct = Math.min(100, Math.max(0, Number(value) || 0));
  const colors = { blue: 'var(--accent)', green: 'var(--success)', orange: 'var(--warning)', red: 'var(--danger)' };
  return (
    <div className="progress-track" style={{ height: 6, borderRadius: 999, background: 'var(--bg-subtle)', overflow: 'hidden' }}>
      <div
        className="progress-fill"
        style={{ width: `${pct}%`, height: '100%', background: colors[tone] || colors.blue, borderRadius: 999 }}
      />
    </div>
  );
}

export function Skeleton({ width, height = 14, radius = 8, className, style }) {
  return (
    <span
      className={cn('skeleton', className)}
      style={{ width, height, borderRadius: radius, ...style }}
      aria-hidden="true"
    />
  );
}

export function PageTabsWrapper({ children }) {
  return <div className="tabs">{children}</div>;
}
