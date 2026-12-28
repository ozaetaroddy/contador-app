import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowLeftRight, Boxes, CheckCircle2, Pencil, Plus, RefreshCw,
  SlidersHorizontal, Trash2, UserX,
} from 'lucide-react';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, ConfirmModal, EmptyState, Field, Input,
  Modal, PageHeader, Pagination, SearchInput, Select, Spinner, StatCard, Tabs, Textarea,
} from '../components/ui';
import ProductFormModal from '../components/ProductFormModal';
import {
  PRODUCT_TYPES, formatDate, formatDateTime, money, number as fmtNumber, plural,
} from '../lib/format';

const MOVEMENT_LABELS = {
  in: 'Entrada',
  out: 'Salida',
  initial: 'Inicial',
  purchase: 'Compra',
  sale: 'Venta',
  adjustment: 'Ajuste',
  transfer: 'Transferencia',
  transfer_in: 'Transferencia entrada',
  transfer_out: 'Transferencia salida',
  return_sale: 'Devolución venta',
  return_purchase: 'Devolución compra',
  credit_note: 'Nota de crédito',
  debit_note: 'Nota de débito',
};

function StockModal({ open, onClose, product, canWrite, onChanged }) {
  const toast = useToast();
  const [tab, setTab] = useState('adjust');
  const [adjust, setAdjust] = useState({ quantity: '', reason: '', warehouse: '' });
  const [transfer, setTransfer] = useState({ fromWarehouse: '', toWarehouse: '', quantity: '', reason: '' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [movements, setMovements] = useState([]);
  const [movLoading, setMovLoading] = useState(false);
  const [lotsData, setLotsData] = useState(null);
  const [lotsLoading, setLotsLoading] = useState(false);
  const [freshProduct, setFreshProduct] = useState(product);

  useEffect(() => {
    setFreshProduct(product);
  }, [product]);

  const refreshProduct = useCallback(async () => {
    if (!product?._id) return;
    try {
      const { data } = await api.get(`/products/${product._id}`);
      if (data?._id) setFreshProduct(data);
    } catch {
      /* si falla, mantenemos el snapshot actual */
    }
  }, [product?._id]);

  const loadMovements = useCallback(async () => {
    if (!product?._id) return;
    setMovLoading(true);
    try {
      const { data } = await api.get(`/products/${product._id}/movements`, { params: { limit: 50 } });
      setMovements(data?.data || []);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setMovLoading(false);
    }
  }, [product?._id, toast]);

  const loadLots = useCallback(async () => {
    if (!product?._id) return;
    setLotsLoading(true);
    try {
      const { data } = await api.get(`/products/${product._id}/lots`);
      setLotsData(data);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLotsLoading(false);
    }
  }, [product?._id, toast]);

  useEffect(() => {
    if (!open) return;
    setTab('adjust');
    setError('');
    setAdjust({ quantity: '', reason: '', warehouse: '' });
    setTransfer({ fromWarehouse: '', toWarehouse: '', quantity: '', reason: '' });
    loadMovements();
    loadLots();
  }, [open, product?._id, loadMovements, loadLots]);

  const submitAdjust = async (e) => {
    e.preventDefault();
    setError('');
    const qty = Number(adjust.quantity);
    if (!qty) {
      setError('Ingresa una cantidad distinta de cero. Usa positivo para sumar y negativo para restar.');
      return;
    }
    setBusy('adjust');
    try {
      await api.post(`/products/${product._id}/adjust`, {
        quantity: qty,
        reason: adjust.reason.trim() || undefined,
        warehouse: adjust.warehouse.trim() || undefined,
      });
      toast.success('Ajuste de stock registrado.');
      setAdjust({ quantity: '', reason: '', warehouse: '' });
      await Promise.all([loadMovements(), loadLots(), refreshProduct()]);
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const submitTransfer = async (e) => {
    e.preventDefault();
    setError('');
    if (!transfer.fromWarehouse.trim() || !transfer.toWarehouse.trim()) {
      setError('Indica la bodega de origen y la de destino.');
      return;
    }
    if (transfer.fromWarehouse.trim() === transfer.toWarehouse.trim()) {
      setError('La bodega de origen y destino deben ser diferentes.');
      return;
    }
    const qty = Number(transfer.quantity);
    if (!qty || qty <= 0) {
      setError('Ingresa una cantidad mayor a cero.');
      return;
    }
    setBusy('transfer');
    try {
      await api.post(`/products/${product._id}/transfer`, {
        fromWarehouse: transfer.fromWarehouse.trim(),
        toWarehouse: transfer.toWarehouse.trim(),
        quantity: qty,
        reason: transfer.reason.trim() || undefined,
      });
      toast.success('Transferencia registrada.');
      setTransfer({ fromWarehouse: '', toWarehouse: '', quantity: '', reason: '' });
      await Promise.all([loadMovements(), loadLots(), refreshProduct()]);
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  if (!product) return null;
  const viewProduct = freshProduct || product;

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={`Inventario · ${viewProduct.name}`}
      subtitle={`Código ${viewProduct.code} · Stock actual ${fmtNumber(viewProduct.stock || 0, 4)} ${viewProduct.unit || ''}`}
      size="lg"
      footer={<Button variant="secondary" onClick={onClose} disabled={Boolean(busy)}>Cerrar</Button>}
    >
      <Tabs
        value={tab}
        onChange={(v) => { setTab(v); setError(''); }}
        tabs={[
          { value: 'adjust', label: 'Ajustar stock' },
          { value: 'transfer', label: 'Transferir' },
          { value: 'movements', label: 'Movimientos' },
          { value: 'lots', label: 'Lotes' },
        ]}
      />

      {error && <Alert tone="danger" style={{ marginTop: 12 }}>{error}</Alert>}

      {!product.trackStock && tab !== 'movements' && (
        <Alert tone="info" style={{ marginTop: 12 }}>
          Este ítem no controla inventario. Activa «Controlar inventario» en la edición del producto si deseas manejar stock.
        </Alert>
      )}

      {tab === 'adjust' && canWrite && product.trackStock && (
        <form onSubmit={submitAdjust} style={{ marginTop: 14 }}>
          <div className="form-grid">
            <Field
              label="Cantidad del ajuste"
              required
              hint="Positivo para aumentar stock (sobrante, conteo), negativo para disminuir (merma, daño, faltante). Ej. 5 o -3."
            >
              <Input
                type="number"
                step="0.0001"
                value={adjust.quantity}
                onChange={(e) => setAdjust((p) => ({ ...p, quantity: e.target.value }))}
                placeholder="Ej. 5 o -3"
              />
            </Field>
            <Field label="Bodega" optional hint="Bodega donde se aplica el ajuste. Si se deja vacío se usa la bodega principal (MATRIZ).">
              <Input value={adjust.warehouse} onChange={(e) => setAdjust((p) => ({ ...p, warehouse: e.target.value }))} maxLength={50} placeholder="MATRIZ" />
            </Field>
            <Field label="Motivo" optional hint="Explicación del ajuste para auditoría (ej. conteo físico, producto dañado)." className="span-2">
              <Input value={adjust.reason} onChange={(e) => setAdjust((p) => ({ ...p, reason: e.target.value }))} maxLength={300} />
            </Field>
          </div>
          <div className="form-actions" style={{ marginTop: 14 }}>
            <Button variant="primary" type="submit" icon={SlidersHorizontal} loading={busy === 'adjust'}>
              Registrar ajuste
            </Button>
          </div>
        </form>
      )}

      {tab === 'adjust' && !canWrite && (
        <div className="small muted" style={{ marginTop: 14 }}>Tu rol no permite modificar el inventario.</div>
      )}

      {tab === 'transfer' && canWrite && (
        <form onSubmit={submitTransfer} style={{ marginTop: 14 }}>
          <div className="form-grid">
            <Field label="Bodega de origen" required hint="Bodega desde la cual sale la mercadería. Debe tener stock suficiente.">
              <Input value={transfer.fromWarehouse} onChange={(e) => setTransfer((p) => ({ ...p, fromWarehouse: e.target.value }))} maxLength={50} placeholder="MATRIZ" />
            </Field>
            <Field label="Bodega de destino" required hint="Bodega que recibe la mercadería. Debe ser distinta a la de origen.">
              <Input value={transfer.toWarehouse} onChange={(e) => setTransfer((p) => ({ ...p, toWarehouse: e.target.value }))} maxLength={50} placeholder="sucursal-norte" />
            </Field>
            <Field label="Cantidad" required hint="Cantidad a transferir, mayor a cero.">
              <Input type="number" min="0.0001" step="0.0001" value={transfer.quantity} onChange={(e) => setTransfer((p) => ({ ...p, quantity: e.target.value }))} />
            </Field>
            <Field label="Motivo" optional hint="Razón de la transferencia (ej. reposición de sucursal).">
              <Input value={transfer.reason} onChange={(e) => setTransfer((p) => ({ ...p, reason: e.target.value }))} maxLength={300} />
            </Field>
          </div>
          <div className="form-actions" style={{ marginTop: 14 }}>
            <Button variant="primary" type="submit" icon={ArrowLeftRight} loading={busy === 'transfer'}>
              Transferir stock
            </Button>
          </div>
        </form>
      )}

      {tab === 'transfer' && !canWrite && (
        <div className="small muted" style={{ marginTop: 14 }}>Tu rol no permite modificar el inventario.</div>
      )}

      {tab === 'movements' && (
        <div style={{ marginTop: 14 }}>
          {movLoading ? (
            <div className="loading-inline"><Spinner /> Cargando movimientos…</div>
          ) : movements.length === 0 ? (
            <EmptyState icon={Boxes} title="Sin movimientos" description="Todavía no hay movimientos de inventario para este producto." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Tipo</th>
                    <th className="num">Cantidad</th>
                    <th className="num">Antes</th>
                    <th className="num">Después</th>
                    <th>Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => {
                    const isTransfer = m.type === 'transfer';
                    const qty = Number(isTransfer ? m.quantity : (m.delta ?? m.quantity)) || 0;
                    const route = isTransfer
                      ? `${m.warehouse || '—'} → ${m.transferTo?.warehouse || '—'}`
                      : '';
                    const reason = [route, m.reason].filter(Boolean).join(' · ') || '—';
                    return (
                      <tr key={m._id}>
                        <td>{formatDateTime(m.createdAt || m.date)}</td>
                        <td>{MOVEMENT_LABELS[m.type] || m.type}</td>
                        <td
                          className="num strong"
                          style={{ color: isTransfer ? 'var(--text-secondary)' : qty < 0 ? 'var(--danger)' : 'var(--success)' }}
                        >
                          {!isTransfer && qty > 0 ? '+' : ''}{fmtNumber(qty, 4)}
                        </td>
                        <td className="num">{fmtNumber(m.before ?? 0, 4)}</td>
                        <td className="num">{fmtNumber(m.after ?? 0, 4)}</td>
                        <td className="small">{reason}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'lots' && (
        <div style={{ marginTop: 14 }}>
          {lotsLoading ? (
            <div className="loading-inline"><Spinner /> Cargando lotes…</div>
          ) : !lotsData || lotsData.lots.length === 0 ? (
            <EmptyState
              icon={Boxes}
              title="Sin lotes registrados"
              description="Los lotes aparecen cuando el producto requiere control de lote o vencimiento y se registran en compras o ajustes."
            />
          ) : (
            <>
              <div className="row gap-8 mb-12" style={{ flexWrap: 'wrap' }}>
                <Badge tone="neutral">{plural(lotsData.lots.length, 'lote', 'lotes')}</Badge>
                {lotsData.expiringSoonCount > 0 && <Badge tone="warning">{`${lotsData.expiringSoonCount} por vencer (30 días)`}</Badge>}
                {lotsData.expiredCount > 0 && <Badge tone="danger">{plural(lotsData.expiredCount, 'vencido', 'vencidos')}</Badge>}
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Lote</th>
                      <th>Vencimiento</th>
                      <th className="num">Cantidad</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lotsData.lots.map((l, i) => (
                      <tr key={l._id || l.lotNumber || i}>
                        <td className="mono small">{l.lotNumber || l.code || '—'}</td>
                        <td>{formatDate(l.expiryDate)}</td>
                        <td className="num">{fmtNumber(l.quantity ?? l.currentQuantity ?? 0, 4)}</td>
                        <td>
                          {l.isExpired
                            ? <Badge tone="danger">Vencido</Badge>
                            : l.isExpiringSoon
                            ? <Badge tone="warning">Por vencer</Badge>
                            : <Badge tone="success">Vigente</Badge>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

export default function Products() {
  const { activeCompany, canWrite, canManage } = useCompany();
  const toast = useToast();

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ type: '', category: '', active: '', lowStock: false, includeDeleted: false });
  const [categories, setCategories] = useState([]);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState(null);
  const [lowStock, setLowStock] = useState([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [stockProduct, setStockProduct] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const loadMeta = useCallback(async () => {
    if (!activeCompany?._id) return;
    try {
      const [catRes, invRes, lowRes] = await Promise.all([
        api.get('/products/categories'),
        api.get('/products/inventory-value'),
        api.get('/products/low-stock', { params: { limit: 100 } }),
      ]);
      setCategories(catRes.data || []);
      setSummary(invRes.data || null);
      setLowStock(lowRes.data?.data || []);
    } catch {
      /* noop */
    }
  }, [activeCompany?._id]);

  const load = useCallback(async () => {
    if (!activeCompany?._id) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/products', {
        params: cleanParams({
          search: query,
          type: filters.type,
          category: filters.category,
          active: filters.active,
          lowStock: filters.lowStock ? 'true' : '',
          includeDeleted: filters.includeDeleted ? 'true' : '',
          page,
          limit,
        }),
      });
      setRows(Array.isArray(data) ? data : data?.data || []);
      setTotal(data?.total ?? data?.data?.length ?? 0);
      setPages(data?.pages ?? 1);
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [activeCompany?._id, query, filters, page, limit]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadMeta(); }, [loadMeta]);

  const setFilter = (key, value) => {
    setFilters((p) => ({ ...p, [key]: value }));
    setPage(1);
  };

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } finally { setBusy(''); }
  };

  const toggleActive = (p) => run(`toggle-${p._id}`, async () => {
    try {
      await api.patch(`/products/${p._id}/${p.active === false ? 'activate' : 'deactivate'}`);
      toast.success(p.active === false ? 'Producto activado.' : 'Producto desactivado.');
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });

  const doDelete = () => run('delete', async () => {
    try {
      await api.delete(`/products/${confirm._id}`);
      toast.success('Producto eliminado.');
      setConfirm(null);
      await Promise.all([load(), loadMeta()]);
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  const openCreate = () => { setEditing(null); setFormOpen(true); };
  const openEdit = (p) => { setEditing(p); setFormOpen(true); };

  return (
    <>
      <PageHeader
        title="Productos e inventario"
        subtitle="Catálogo de bienes y servicios, precios, tarifas de IVA, stock por producto, lotes y movimientos de inventario."
        actions={
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={() => { load(); loadMeta(); }} loading={loading}>Actualizar</Button>
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={openCreate}>Nuevo producto</Button>
            )}
          </>
        }
      />

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {lowStock.length > 0 && (
        <Alert tone="warning" icon={AlertTriangle} title={plural(lowStock.length, 'producto con stock bajo', 'productos con stock bajo')} style={{ marginBottom: 14 }}>
          {lowStock.slice(0, 5).map((p) => `${p.code} ${p.name} (${fmtNumber(p.stock, 0)}/${fmtNumber(p.minStock, 0)})`).join(' · ')}
          {lowStock.length > 5 ? ` y ${lowStock.length - 5} más` : ''}. Revisa el filtro «Solo stock bajo» para reponerlos.
        </Alert>
      )}

      <div className="stats-grid" style={{ marginBottom: 16 }}>
        <StatCard label="Valor del inventario (costo)" value={money(summary?.totalAtCost || 0)} meta={plural(summary?.productCount, 'producto con stock', 'productos con stock')} icon={Boxes} tone="blue" />
        <StatCard label="Valor potencial de venta" value={money(summary?.totalAtPrice || 0)} meta="Stock × precio de venta" icon={Boxes} tone="green" />
        <StatCard label="Unidades en stock" value={fmtNumber(summary?.totalUnits || 0, 2)} meta="Suma de unidades de productos activos" icon={Boxes} tone="orange" />
        <StatCard label="Productos con stock bajo" value={lowStock.length} meta="Stock actual ≤ stock mínimo" icon={AlertTriangle} tone="red" />
      </div>

      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar">
            <div style={{ minWidth: 240, flex: 1 }}>
              <SearchInput
                value={search}
                onChange={setSearch}
                onClear={() => setSearch('')}
                placeholder="Buscar por nombre, código, código de barras, marca o modelo…"
              />
            </div>
            <Select value={filters.type} onChange={(e) => setFilter('type', e.target.value)} aria-label="Tipo">
              <option value="">Todos los tipos</option>
              {PRODUCT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
            <Select value={filters.category} onChange={(e) => setFilter('category', e.target.value)} aria-label="Categoría">
              <option value="">Todas las categorías</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            <Select value={filters.active} onChange={(e) => setFilter('active', e.target.value)} aria-label="Estado">
              <option value="">Activos e inactivos</option>
              <option value="true">Solo activos</option>
              <option value="false">Solo inactivos</option>
            </Select>
            <label className="row gap-8 small muted" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={filters.lowStock} onChange={(e) => setFilter('lowStock', e.target.checked)} />
              Solo stock bajo
            </label>
            <label className="row gap-8 small muted" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={filters.includeDeleted} onChange={(e) => setFilter('includeDeleted', e.target.checked)} />
              Incluir eliminados
            </label>
            {(filters.type || filters.category || filters.active || filters.lowStock || filters.includeDeleted || query) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setQuery('');
                  setFilters({ type: '', category: '', active: '', lowStock: false, includeDeleted: false });
                  setPage(1);
                }}
              >
                Limpiar filtros
              </Button>
            )}
          </div>
        </CardBody>
      </Card>

      <Card>
        {loading ? (
          <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando productos…</div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title={query || filters.type || filters.category || filters.active ? 'Sin resultados' : 'Aún no hay productos'}
            description={
              query || filters.type || filters.category || filters.active
                ? 'Prueba con otros términos de búsqueda o limpia los filtros.'
                : 'Crea tu primer producto o servicio para usarlo en facturas, inventario y reportes.'
            }
            action={canWrite ? <Button variant="primary" icon={Plus} onClick={openCreate}>Crear producto</Button> : null}
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Categoría / Marca</th>
                    <th>Tipo</th>
                    <th className="num">Precio</th>
                    <th className="num">Costo</th>
                    <th className="num">IVA</th>
                    <th className="num">Stock</th>
                    <th>Estado</th>
                    <th style={{ width: 170 }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => {
                    const low = p.trackStock && Number(p.stock) <= Number(p.minStock || 0);
                    return (
                      <tr key={p._id}>
                        <td>
                          <span className="strong">{p.name}</span>
                          <span className="sub mono">{p.code}{p.brand ? ` · ${p.brand}` : ''}</span>
                        </td>
                        <td>
                          <span className="small">{p.category || '—'}</span>
                          <span className="sub">{p.subcategory || p.model || ''}</span>
                        </td>
                        <td>{PRODUCT_TYPES.find((t) => t.value === p.type)?.label || p.type}</td>
                        <td className="num strong">{money(p.price)}</td>
                        <td className="num">{money(p.unitCost)}</td>
                        <td className="num">{fmtNumber(p.taxRate ?? 0, 0)}%</td>
                        <td className="num">
                          {p.trackStock ? (
                            <>
                              <span className="strong" style={{ color: low ? 'var(--danger)' : undefined }}>
                                {fmtNumber(p.stock || 0, 2)} {p.unit || ''}
                              </span>
                              {low && <span className="sub" style={{ color: 'var(--danger)' }}>Stock bajo (mín. {fmtNumber(p.minStock || 0, 2)})</span>}
                            </>
                          ) : (
                            <span className="muted small">No controla</span>
                          )}
                        </td>
                        <td>
                          <Badge tone={p.active === false ? 'neutral' : 'success'}>
                            {p.active === false ? 'Inactivo' : 'Activo'}
                          </Badge>
                        </td>
                        <td>
                          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                            {canWrite && (
                              <button type="button" className="btn btn-ghost btn-icon" title="Editar" aria-label="Editar" onClick={() => openEdit(p)}>
                                <Pencil size={15} />
                              </button>
                            )}
                            {canWrite && p.trackStock && p.type !== 'service' && (
                              <button type="button" className="btn btn-ghost btn-icon" title="Inventario / ajustes" aria-label="Inventario" onClick={() => setStockProduct(p)}>
                                <Boxes size={16} />
                              </button>
                            )}
                            {canWrite && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title={p.active === false ? 'Activar' : 'Desactivar'}
                                aria-label={p.active === false ? 'Activar' : 'Desactivar'}
                                onClick={() => toggleActive(p)}
                                disabled={busy === `toggle-${p._id}`}
                              >
                                {p.active === false ? <CheckCircle2 size={16} /> : <UserX size={16} />}
                              </button>
                            )}
                            {canManage && (
                              <button type="button" className="btn btn-ghost btn-icon" title="Eliminar" aria-label="Eliminar" onClick={() => setConfirm(p)}>
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pages={pages} total={total} limit={limit} onChange={setPage} onLimitChange={(n) => { setLimit(n); setPage(1); }} />
          </>
        )}
      </Card>

      <ProductFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        product={editing}
        categories={categories}
        onSaved={() => { load(); loadMeta(); }}
      />

      <StockModal
        open={Boolean(stockProduct)}
        onClose={() => setStockProduct(null)}
        product={stockProduct}
        canWrite={canWrite}
        onChanged={() => { load(); loadMeta(); }}
      />

      <ConfirmModal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={doDelete}
        title={confirm ? `¿Eliminar ${confirm.name}?` : '¿Eliminar producto?'}
        message="El producto se eliminará (borrado lógico). No se puede eliminar si tiene stock mayor a cero; en ese caso ajusta el stock o desactívalo."
        confirmLabel="Sí, eliminar"
        loading={busy === 'delete'}
      />
    </>
  );
}
