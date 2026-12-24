import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  const wrapRef = useRef(null);

  const selected = options.find((o) => String(o.value) === String(value)) || null;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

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
            <X
              size={14}
              onClick={(e) => {
                e.stopPropagation();
                onChange?.('', null);
              }}
            />
          )}
          <ChevronDown size={15} style={{ opacity: 0.6 }} />
        </span>
      </button>

      {open && (
        <div
          className="card"
          role="listbox"
          style={{
            position: 'absolute',
            zIndex: 90,
            top: 'calc(100% + 4px)',
            left: 0,
            right: 0,
            maxHeight: 320,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: 'var(--shadow-lg)',
            padding: 6,
          }}
        >
          <div className="input-affix" style={{ marginBottom: 6 }}>
            <Search size={14} />
            <input
              autoFocus
              className="input input-sm"
              placeholder="Buscar…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div style={{ overflowY: 'auto', maxHeight: 250 }}>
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
              <div className="divider" style={{ margin: '6px 0' }} />
              <Button variant="ghost" size="sm" icon={CreateIcon} onClick={() => { setOpen(false); onCreate(query); }}>
                {createLabel}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
