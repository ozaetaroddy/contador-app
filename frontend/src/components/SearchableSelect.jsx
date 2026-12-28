import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, UserPlus, X } from 'lucide-react';
import { Button } from './ui';

export default function SearchableSelect({
  value,
  onChange,
  options = [],
  placeholder = 'Seleccionar…',
  emptyText = 'Sin resultados',
  loading = false,
  disabled = false,
  error,
  clearable = false,
  onCreate,
  createLabel = 'Crear nuevo',
  createIcon: CreateIcon = UserPlus,
  ariaLabel,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [menuStyle, setMenuStyle] = useState(null);
  const wrapRef = useRef(null);
  const menuRef = useRef(null);

  const selected = options.find((o) => String(o.value) === String(value)) || null;

  // El menú se monta en un portal con posición fija para que no lo recorten
  // tablas con scroll horizontal, tarjetas con overflow oculto ni modales.
  const updateMenuPosition = useCallback(() => {
    const trigger = wrapRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth || document.documentElement.clientWidth;
    const viewportH = window.innerHeight || document.documentElement.clientHeight;
    const margin = 8;
    const gap = 4;
    const width = Math.min(rect.width, Math.max(0, viewportW - margin * 2));
    const left = Math.min(
      Math.max(margin, rect.left),
      Math.max(margin, viewportW - width - margin)
    );
    const spaceBelow = viewportH - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    const available = Math.max(0, openUp ? spaceAbove : spaceBelow);
    const maxHeight = Math.max(120, Math.min(320, available));

    setMenuStyle(
      openUp
        ? {
            position: 'fixed',
            zIndex: 300,
            left,
            width,
            bottom: Math.max(margin, viewportH - rect.top + gap),
            maxHeight,
          }
        : {
            position: 'fixed',
            zIndex: 300,
            left,
            width,
            top: Math.max(margin, rect.bottom + gap),
            maxHeight,
          }
    );
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    updateMenuPosition();

    const onDown = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        wrapRef.current?.querySelector('button')?.focus();
      }
    };
    const onScroll = (e) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      updateMenuPosition();
    };
    const onResize = () => updateMenuPosition();

    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, updateMenuPosition]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      `${o.label || ''} ${o.sublabel || ''} ${o.search || ''}`.toLowerCase().includes(q)
    );
  }, [options, query]);

  const select = (opt) => {
    onChange?.(opt.value, opt);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={wrapRef} style={{ position: 'relative' }}>
      <button
        type="button"
        className={`select ${error ? 'error' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        style={{
          width: '100%',
          textAlign: 'left',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.65 : 1,
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {selected ? (
            <>
              {selected.label}
              {selected.sublabel && (
                <span className="tertiary small"> · {selected.sublabel}</span>
              )}
            </>
          ) : (
            <span className="tertiary">{loading ? 'Cargando…' : placeholder}</span>
          )}
        </span>
        <span className="row gap-8" style={{ flexShrink: 0 }}>
          {clearable && selected && (
            <span
              role="button"
              tabIndex={0}
              aria-label="Limpiar selección"
              style={{ display: 'inline-flex', alignItems: 'center' }}
              onClick={(e) => {
                e.stopPropagation();
                onChange?.('', null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange?.('', null);
                }
              }}
            >
              <X size={14} />
            </span>
          )}
          <ChevronDown size={15} className="select-chevron" style={{ opacity: 0.6 }} />
        </span>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="card select-menu"
            role="listbox"
            data-placement={menuStyle?.bottom !== undefined ? 'top' : 'bottom'}
            style={{
              ...(menuStyle || { position: 'fixed', zIndex: 300, left: -9999, top: -9999, width: 240 }),
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: 'var(--shadow-lg)',
              padding: 6,
            }}
          >
            <div className="input-affix" style={{ marginBottom: 6, flexShrink: 0 }}>
              <Search size={14} />
              <input
                autoFocus
                className="input input-sm"
                aria-label="Buscar opciones"
                placeholder="Buscar…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>
              {filtered.length === 0 ? (
                <div className="small muted center" style={{ padding: '14px 8px' }}>
                  {emptyText}
                </div>
              ) : (
                filtered.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={String(opt.value) === String(value)}
                    className="kv-row"
                    onClick={() => select(opt)}
                    style={{
                      width: '100%',
                      border: 0,
                      background:
                        String(opt.value) === String(value) ? 'var(--accent-soft)' : 'transparent',
                      cursor: 'pointer',
                      textAlign: 'left',
                      padding: '8px 9px',
                      borderRadius: 8,
                    }}
                  >
                    <span className="label" style={{ minWidth: 0 }}>
                      <span className="strong" style={{ color: 'var(--text)', fontSize: 12.5 }}>
                        {opt.label}
                      </span>
                      {opt.sublabel && (
                        <span className="sub" style={{ display: 'block' }}>{opt.sublabel}</span>
                      )}
                    </span>
                    {opt.badge && <span className="value">{opt.badge}</span>}
                  </button>
                ))
              )}
            </div>
            {onCreate && (
              <>
                <div className="divider" style={{ margin: '6px 0', flexShrink: 0 }} />
                <Button variant="ghost" size="sm" icon={CreateIcon} onClick={() => { setOpen(false); onCreate(query); }}>
                  {createLabel}
                </Button>
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}
