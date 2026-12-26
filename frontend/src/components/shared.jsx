import React, { useMemo, useState } from 'react';
import {
  Plus, Trash2, Package, ShieldCheck,
} from 'lucide-react';
import { Button, Field, IconButton, Input, Select } from './ui';
import ProductPicker from './ProductPicker';
import SearchableSelect from './SearchableSelect';
import { UNITS, money, number as fmtNumber, plural } from '../lib/format';

export { SearchableSelect };

export const CREATOR = {
  name: 'Roddy Ismael Ozaeta Cedeño',
  ruc: '1314899178001',
  company: "Ozaeta's Electronics",
  year: '2027',
};

export const CREATOR_FOOTER =
  "ContadorApp · Desarrollado por Roddy Ismael Ozaeta Cedeño · Ozaeta's Electronics · RUC del desarrollador: 1314899178001 · 2027";

export function CreatorFooter({ compact = false }) {
  return (
    <footer
      className="creator-footer"
      style={{
        marginTop: compact ? 12 : 24,
        padding: compact ? '10px 12px' : '14px 16px',
        borderTop: '1px solid var(--border)',
        color: 'var(--text-tertiary)',
        fontSize: compact ? 10.5 : 11.5,
        lineHeight: 1.6,
        textAlign: 'center',
      }}
    >
      <div style={{ fontWeight: 600, color: 'var(--text-secondary)', letterSpacing: '0.01em' }}>
        {CREATOR_FOOTER}
      </div>
      {!compact && (
        <div className="xsmall" style={{ marginTop: 3 }}>
          ContadorApp · Contabilidad, facturación electrónica y SRI Ecuador
        </div>
      )}
    </footer>
  );
}

export function FormSection({ title, description, children, className }) {
  return (
    <div className={className} style={{ marginBottom: 18 }}>
      {title && <div className="form-section-title">{title}</div>}
      {description && <div className="form-section-desc">{description}</div>}
      {children}
    </div>
  );
}

export const newLineKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const emptyItem = (overrides = {}) => ({
  _key: newLineKey(),
  product: '',
  productCode: '',
  description: '',
  unit: 'Unidad',
  quantity: 1,
  unitPrice: 0,
  discount: 0,
  taxRate: 15,
  weight: 0,
  lotNumber: '',
  expiryDate: '',
  ...overrides,
});

export const lineSubtotal = (it) => {
  const gross = Number(it.quantity || 0) * Number(it.unitPrice || 0);
  const disc = Number(it.discount || 0);
  return Math.max(0, gross - disc);
};

export const lineBase = (it) => {
  const gross = Number(it.quantity || 0) * Number(it.unitPrice || 0);
  return Math.max(0, gross - Number(it.discount || 0));
};

export const computeItemTotals = (items = []) => {
  let subtotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  items.forEach((it) => {
    const gross = Number(it.quantity || 0) * Number(it.unitPrice || 0);
    const disc = Number(it.discount || 0);
    const base = Math.max(0, gross - disc);
    subtotal += gross;
    discountTotal += disc;
    taxTotal += base * (Number(it.taxRate || 0) / 100);
  });
  const round = (n) => Number(n.toFixed(2));
  const sub = round(subtotal);
  const disc = round(discountTotal);
  const tax = round(taxTotal);
  return {
    subtotal: sub,
    discountTotal: disc,
    taxTotal: tax,
    total: round(sub - disc + tax),
  };
};

export function TotalsBox({ items, extraRows = [] }) {
  const t = computeItemTotals(items);
  return (
    <div className="summary-box" style={{ minWidth: 260, marginLeft: 'auto' }}>
      <div className="summary-row">
        <span>Subtotal</span>
        <strong>{money(t.subtotal)}</strong>
      </div>
      {t.discountTotal > 0 && (
        <div className="summary-row">
          <span>Descuento</span>
          <strong>− {money(t.discountTotal)}</strong>
        </div>
      )}
      <div className="summary-row">
        <span>IVA</span>
        <strong>{money(t.taxTotal)}</strong>
      </div>
      {extraRows.map((row) => (
        <div className="summary-row" key={row.label}>
          <span>{row.label}</span>
          <strong>{row.value}</strong>
        </div>
      ))}
      <div className="summary-row total">
        <span>Total</span>
        <strong>{money(t.total)}</strong>
      </div>
    </div>
  );
}

/**
 * Editor de líneas de comprobante (facturas, notas, guías de remisión).
 * Cada ítem puede vincularse a un producto para autocompletar datos.
 */
export function LineItemsEditor({
  items,
  onChange,
  products = [],
  showUnit = true,
  showTax = true,
  showDiscount = true,
  showWeight = false,
  showLot = false,
  priceLabel = 'Precio unitario',
  descriptionLabel = 'Descripción',
  addLabel = 'Agregar línea',
  disabled = false,
  emptyHint = 'Agrega al menos una línea con descripción, cantidad y precio.',
  priceField = 'price',
  allowCreateProduct = true,
  onProductCreated,
  productPlaceholder = 'Seleccionar o crear producto…',
}) {
  const [extraProducts, setExtraProducts] = useState([]);
  const allProducts = useMemo(() => {
    const list = [...products];
    extraProducts.forEach((p) => {
      if (p?._id && !list.some((x) => String(x._id) === String(p._id))) list.push(p);
    });
    return list;
  }, [products, extraProducts]);

  const update = (key, patch) => {
    onChange(items.map((it) => (it._key === key ? { ...it, ...patch } : it)));
  };
  const remove = (key) => {
    if (items.length <= 1) return;
    onChange(items.filter((it) => it._key !== key));
  };
  const add = () => onChange([...items, emptyItem()]);

  const priceForProduct = (product) => {
    if (!product) return 0;
    if (priceField === 'unitCost') {
      return (
        Number(product.unitCost) ||
        Number(product.lastCost) ||
        Number(product.price) ||
        0
      );
    }
    return Number(product.price || 0) || 0;
  };

  const applyProduct = (key, product) => {
    if (!product) {
      update(key, { product: '', productCode: '' });
      return;
    }
    update(key, {
      product: product._id,
      productCode: product.code || '',
      description: product.name || '',
      unit: product.unit || 'Unidad',
      unitPrice: priceForProduct(product),
      taxRate: Number(product.taxRate ?? 15),
    });
  };

  const handleProductCreated = (key, product) => {
    if (!product?._id) return;
    setExtraProducts((prev) => [...prev, product]);
    onProductCreated?.(product);
    applyProduct(key, product);
  };

  const suggestCode = () =>
    `P-${Date.now().toString(36).toUpperCase().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;

  const createDefaultsForLine = (it) => {
    const isPurchaseLine = priceField === 'unitCost';
    const qty = Number(it.quantity) || 1;
    return {
      code: suggestCode(),
      name: it.description || '',
      type: 'product',
      unit: it.unit || 'Unidad',
      price: isPurchaseLine ? 0 : Number(it.unitPrice) || 0,
      unitCost: isPurchaseLine ? Number(it.unitPrice) || 0 : 0,
      taxRate: Number(it.taxRate ?? 15),
      trackStock: true,
      // Al crear un producto desde una venta, el stock inicial coincide con
      // la cantidad vendida para que la factura pueda descontar inventario.
      stock: isPurchaseLine ? 0 : qty,
    };
  };

  return (
    <div>
      <div className="item-editor-scroll">
        <table className="table item-editor-table">
          <thead>
            <tr>
              <th style={{ minWidth: 180 }}>Producto</th>
              <th style={{ minWidth: 200 }}>{descriptionLabel}</th>
              <th style={{ minWidth: 86 }}>Cantidad</th>
              {showUnit && <th style={{ minWidth: 104 }}>Unidad</th>}
              <th style={{ minWidth: 108 }}>{priceLabel}</th>
              {showDiscount && <th style={{ minWidth: 92 }}>Descuento $</th>}
              {showTax && <th style={{ minWidth: 82 }}>IVA %</th>}
              {showWeight && <th style={{ minWidth: 90 }}>Peso kg</th>}
              {showLot && <th style={{ minWidth: 100 }}>Lote</th>}
              {showLot && <th style={{ minWidth: 120 }}>Vencimiento</th>}
              <th className="num" style={{ minWidth: 92 }}>{showTax || showWeight ? 'Total' : 'Valor'}</th>
              <th style={{ width: 40 }} />
            </tr>
          </thead>
          <tbody>
            {items.map((it, idx) => {
              const total = lineBase(it) + (showTax ? lineBase(it) * (Number(it.taxRate || 0) / 100) : 0);
              return (
                <tr key={it._key || idx}>
                  <td>
                    {allowCreateProduct ? (
                      <ProductPicker
                        value={it.product || ''}
                        products={allProducts}
                        onSelect={(product) => applyProduct(it._key, product)}
                        onCreated={(product) => handleProductCreated(it._key, product)}
                        createDefaults={createDefaultsForLine(it)}
                        disabled={disabled}
                        placeholder={productPlaceholder}
                      />
                    ) : (
                      <Select
                        value={it.product || ''}
                        onChange={(e) => {
                          const product = allProducts.find((p) => String(p._id) === String(e.target.value));
                          applyProduct(it._key, product || null);
                        }}
                        disabled={disabled}
                        aria-label="Producto"
                      >
                        <option value="">— Libre —</option>
                        {allProducts.map((p) => (
                          <option key={p._id} value={p._id}>
                            {p.code} · {p.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </td>
                  <td>
                    <Input
                      value={it.description || ''}
                      onChange={(e) => update(it._key, { description: e.target.value })}
                      placeholder="Descripción del bien o servicio"
                      disabled={disabled}
                      maxLength={300}
                    />
                  </td>
                  <td>
                    <Input
                      type="number"
                      min="0.0001"
                      step="0.0001"
                      value={it.quantity ?? ''}
                      onChange={(e) => update(it._key, { quantity: e.target.value })}
                      disabled={disabled}
                    />
                  </td>
                  {showUnit && (
                    <td>
                      <Select
                        value={it.unit || 'Unidad'}
                        onChange={(e) => update(it._key, { unit: e.target.value })}
                        disabled={disabled}
                      >
                        {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                      </Select>
                    </td>
                  )}
                  <td>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={it.unitPrice ?? ''}
                      onChange={(e) => update(it._key, { unitPrice: e.target.value })}
                      disabled={disabled}
                    />
                  </td>
                  {showDiscount && (
                    <td>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={it.discount ?? 0}
                        onChange={(e) => update(it._key, { discount: e.target.value })}
                        disabled={disabled}
                      />
                    </td>
                  )}
                  {showTax && (
                    <td>
                      <Input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={it.taxRate ?? 0}
                        onChange={(e) => update(it._key, { taxRate: e.target.value })}
                        disabled={disabled}
                      />
                    </td>
                  )}
                  {showWeight && (
                    <td>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={it.weight ?? 0}
                        onChange={(e) => update(it._key, { weight: e.target.value })}
                        disabled={disabled}
                      />
                    </td>
                  )}
                  {showLot && (
                    <>
                      <td>
                        <Input
                          value={it.lotNumber || ''}
                          onChange={(e) => update(it._key, { lotNumber: e.target.value })}
                          disabled={disabled}
                        />
                      </td>
                      <td>
                        <Input
                          type="date"
                          value={it.expiryDate || ''}
                          onChange={(e) => update(it._key, { expiryDate: e.target.value })}
                          disabled={disabled}
                        />
                      </td>
                    </>
                  )}
                  <td className="num strong" style={{ whiteSpace: 'nowrap' }}>
                    {money(total)}
                  </td>
                  <td>
                    <IconButton
                      icon={Trash2}
                      label="Quitar línea"
                      size="sm"
                      disabled={disabled || items.length <= 1}
                      onClick={() => remove(it._key)}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row between mt-8" style={{ gap: 12, flexWrap: 'wrap' }}>
        <span className="xsmall muted">{items.length === 0 ? emptyHint : plural(items.length, 'línea', 'líneas')}</span>
        <Button variant="secondary" size="sm" icon={Plus} onClick={add} disabled={disabled}>
          {addLabel}
        </Button>
      </div>
      {allowCreateProduct && !disabled && (
        <div className="xsmall muted mt-8">
          Cada línea queda vinculada a un producto del inventario. Usa el selector para elegir uno existente o crear uno nuevo; si dejas la línea sin producto, se crea automáticamente con control de stock.
        </div>
      )}
    </div>
  );
}

export function stripLineKeys(items) {
  return items.map(({ _key, ...rest }) => rest);
}

export function InfoGrid({ items = [] }) {
  return (
    <div className="info-grid">
      {items.filter(Boolean).map((item) => (
        <div className="info-item" key={item.label}>
          <span>{item.label}</span>
          <strong style={{ wordBreak: 'break-word' }}>{item.value ?? '—'}</strong>
        </div>
      ))}
    </div>
  );
}

export function DocStatusBadges({ status, sri, invoiceStatusFn, sriStatusFn, Badge }) {
  const a = invoiceStatusFn ? invoiceStatusFn(status) : null;
  const b = sriStatusFn ? sriStatusFn(sri) : null;
  return (
    <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
      {a && <Badge tone={a.tone}>{a.label}</Badge>}
      {b && <Badge tone={b.tone}>SRI: {b.label}</Badge>}
    </div>
  );
}

export function EmptyHint({ children }) {
  return <div className="small muted" style={{ padding: '10px 0' }}>{children}</div>;
}

export function SriMessages({ messages = [] }) {
  if (!messages?.length) return null;
  return (
    <div className="col gap-8">
      {messages.map((m, i) => (
        <div
          key={`${m.codigo || 'msg'}-${i}`}
          className="small"
          style={{
            padding: '8px 10px',
            borderRadius: 9,
            background: m.tipo === 'error' ? 'var(--danger-soft)' : m.tipo === 'warning' ? 'var(--warning-soft)' : 'var(--bg-subtle)',
            color: m.tipo === 'error' ? 'var(--danger)' : m.tipo === 'warning' ? 'var(--warning)' : 'var(--text-secondary)',
          }}
        >
          {m.codigo && <strong>{m.codigo}: </strong>}
          {m.mensaje || m.message || JSON.stringify(m)}
          {m.informacionAdicional && (
            <div className="xsmall" style={{ marginTop: 2, opacity: 0.85 }}>{m.informacionAdicional}</div>
          )}
        </div>
      ))}
    </div>
  );
}

export function ProductRefCell({ product }) {
  if (!product) return <span className="muted">—</span>;
  return (
    <span className="row gap-8">
      <Package size={14} style={{ color: 'var(--text-tertiary)' }} />
      <span>
        <span className="strong" style={{ fontSize: 12.5 }}>{product.name}</span>
        <span className="sub" style={{ display: 'block' }}>{product.code}</span>
      </span>
    </span>
  );
}

export function BrandedShield({ size = 16 }) {
  return <ShieldCheck size={size} />;
}

export { fmtNumber };
