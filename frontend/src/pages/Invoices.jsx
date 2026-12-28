import React, { useCallback, useEffect, useState } from 'react';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import {
  Plus, RefreshCw, FileDown, FileText, Filter, Eye, Pencil,
} from 'lucide-react';
import api, { cleanParams, errorMessage, downloadFile } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, EmptyState, Field, Input, PageHeader,
  Pagination, SearchInput, Select, Spinner,
} from '../components/ui';
import {
  INVOICE_STATUS, SRI_STATUS, dateInput, formatDate, invoiceStatus, money,
  paymentMethodLabel, sriStatus, todayISO,
} from '../lib/format';

const STATUS_OPTIONS = Object.entries(INVOICE_STATUS).map(([value, v]) => ({ value, label: v.label }));
const SRI_OPTIONS = Object.entries(SRI_STATUS).map(([value, v]) => ({ value, label: v.label }));

export default function Invoices({ type = 'sale' }) {
  const isPurchase = type === 'purchase';
  const navigate = useNavigate();
  const { activeCompany, canWrite, isOwner, canManage } = useCompany();
  const toast = useToast();

  const [filters, setFilters] = useState({
    status: '',
    sriStatus: '',
    from: '',
    to: '',
    contact: '',
    includeDeleted: false,
  });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [data, setData] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [contacts, setContacts] = useState([]);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    api.get('/contacts', { params: { limit: 200, type: isPurchase ? 'supplier' : 'client' } })
      .then(({ data: d }) => setContacts(d?.data || []))
      .catch(() => {});
  }, [isPurchase]);

  const load = useCallback(async () => {
    if (!activeCompany?._id) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/invoices', {
        params: cleanParams({
          type,
          status: filters.status,
          sriStatus: filters.sriStatus,
          from: filters.from,
          to: filters.to,
          contact: filters.contact,
          includeDeleted: filters.includeDeleted ? 'true' : '',
          page,
          limit,
        }),
      });
      const raw = res.data;
      setData(Array.isArray(raw) ? raw : raw?.data || []);
      setTotal(raw?.total ?? raw?.data?.length ?? 0);
      setPages(raw?.pages ?? 1);
    } catch (err) {
      setError(errorMessage(err));
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [activeCompany?._id, type, filters, page, limit]);

  useEffect(() => {
    load();
  }, [load]);

  const setFilter = (key, value) => {
    setFilters((p) => ({ ...p, [key]: value }));
    setPage(1);
  };

  const filtered = search.trim()
    ? data.filter((inv) => {
        const q = search.trim().toLowerCase();
        return (
          String(inv.number || '').toLowerCase().includes(q) ||
          String(inv.manualInvoiceNumber || '').toLowerCase().includes(q) ||
          String(inv.numeroAutorizacion || '').toLowerCase().includes(q) ||
          String(inv.contact?.name || '').toLowerCase().includes(q) ||
          String(inv.contact?.taxId || '').toLowerCase().includes(q)
        );
      })
    : data;

  const exportExcel = async () => {
    setExporting(true);
    try {
      const res = await downloadFile('/reports/invoices/excel', {
        params: { type, from: filters.from, to: filters.to },
        fallbackName: `facturas-${type}.xlsx`,
      });
      if (res.error) toast.error(errorMessage(res.error));
      else toast.success('Archivo Excel descargado.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const base = isPurchase ? '/compras' : '/facturas';
  const ghost = !canWrite;

  return (
    <>
      <PageHeader
        title={isPurchase ? 'Facturas de compra' : 'Facturas de venta'}
        subtitle={
          isPurchase
            ? 'Registra y controla los comprobantes recibidos de tus proveedores, su IVA crédito tributario y pagos.'
            : 'Emite facturas electrónicas al SRI, controla cobros, pagos y el estado de autorización.'
        }
        actions={
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>Actualizar</Button>
            <Button variant="secondary" icon={FileDown} onClick={exportExcel} loading={exporting}>Excel</Button>
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={() => navigate(`${base}/nueva`)}>
                {isPurchase ? 'Registrar compra' : 'Nueva factura'}
              </Button>
            )}
          </>
        }
      />

      {ghost && (
        <Alert tone="info" style={{ marginBottom: 14 }}>
          Tu rol es de solo lectura en esta empresa. Puedes consultar los comprobantes, pero no crear ni modificar.
        </Alert>
      )}
      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar">
            <div style={{ minWidth: 220, flex: 1 }}>
              <SearchInput
                value={search}
                onChange={setSearch}
                onClear={() => setSearch('')}
                placeholder="Buscar en esta página por número, contacto o RUC…"
              />
            </div>
            <Select value={filters.status} onChange={(e) => setFilter('status', e.target.value)} aria-label="Estado">
              <option value="">Todos los estados</option>
              {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <Select value={filters.sriStatus} onChange={(e) => setFilter('sriStatus', e.target.value)} aria-label="Estado SRI">
              <option value="">Todos los estados SRI</option>
              {SRI_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <Select value={filters.contact} onChange={(e) => setFilter('contact', e.target.value)} aria-label="Contacto" style={{ minWidth: 170 }}>
              <option value="">Todos los contactos</option>
              {contacts.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            </Select>
            <Input
              type="date"
              value={filters.from}
              max={filters.to || undefined}
              onChange={(e) => setFilter('from', e.target.value)}
              aria-label="Desde"
              title="Fecha desde"
              style={{ width: 145 }}
            />
            <Input
              type="date"
              value={filters.to}
              min={filters.from || undefined}
              onChange={(e) => setFilter('to', e.target.value)}
              aria-label="Hasta"
              title="Fecha hasta"
              style={{ width: 145 }}
            />
            {(filters.status || filters.sriStatus || filters.from || filters.to || filters.contact || filters.includeDeleted) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFilters({ status: '', sriStatus: '', from: '', to: '', contact: '', includeDeleted: false });
                  setPage(1);
                }}
              >
                Limpiar filtros
              </Button>
            )}
            {canManage && (
              <label className="row gap-8 small muted" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={filters.includeDeleted}
                  onChange={(e) => setFilter('includeDeleted', e.target.checked)}
                />
                Incluir eliminadas
              </label>
            )}
          </div>
        </CardBody>
      </Card>

      <Card>
        {loading ? (
          <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando comprobantes…</div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={data.length === 0 ? `Aún no hay ${isPurchase ? 'compras registradas' : 'facturas emitidas'}` : 'Sin resultados en esta búsqueda'}
            description={
              isPurchase
                ? 'Registra la primera factura de compra para llevar el control de gastos, IVA y cuentas por pagar.'
                : 'Crea tu primera factura de venta, agrega productos o servicios y envíala al SRI cuando esté lista.'
            }
            action={canWrite ? (
              <Button variant="primary" icon={Plus} onClick={() => navigate(`${base}/nueva`)}>
                {isPurchase ? 'Registrar primera compra' : 'Crear primera factura'}
              </Button>
            ) : null}
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Comprobante</th>
                    <th>Contacto</th>
                    <th>Emisión</th>
                    <th>Vencimiento</th>
                    <th className="num">Total</th>
                    <th className="num">Saldo</th>
                    <th>Estado</th>
                    <th>SRI</th>
                    <th style={{ width: 110 }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((inv) => {
                    const st = invoiceStatus(inv.status);
                    const sri = sriStatus(inv.sriStatus);
                    const pending = Math.max(0, Number(inv.total || 0) - Number(inv.paidAmount || 0));
                    return (
                      <tr key={inv._id} className="clickable" onClick={() => navigate(`${base}/${inv._id}`)}>
                        <td>
                          <span className="strong mono">{inv.number}</span>
                          {isPurchase && inv.manualInvoiceNumber && (
                            <span className="sub mono">{`Factura prov.: ${inv.manualInvoiceNumber}`}</span>
                          )}
                          <span className="sub">{paymentMethodLabel(inv.paymentMethod)}</span>
                        </td>
                        <td>
                          <span>{inv.contact?.name || inv.buyerSnapshot?.name || '—'}</span>
                          <span className="sub">{inv.contact?.taxId || inv.buyerSnapshot?.taxId || ''}</span>
                        </td>
                        <td>{formatDate(inv.date)}</td>
                        <td>{formatDate(inv.dueDate)}</td>
                        <td className="num strong">{money(inv.total)}</td>
                        <td className="num" style={{ color: pending > 0.01 ? 'var(--warning)' : 'var(--success)' }}>
                          {money(pending)}
                        </td>
                        <td><Badge tone={st.tone}>{st.label}</Badge></td>
                        <td><Badge tone={sri.tone}>{sri.label}</Badge></td>
                        <td>
                          <div className="row gap-8" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              title="Ver detalle"
                              aria-label="Ver detalle"
                              onClick={() => navigate(`${base}/${inv._id}`)}
                            >
                              <Eye size={16} />
                            </button>
                            {canWrite && ['draft', 'returned'].includes(inv.status) && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title="Editar"
                                aria-label="Editar"
                                onClick={() => navigate(`${base}/${inv._id}/editar`)}
                              >
                                <Pencil size={15} />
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
            <Pagination
              page={page}
              pages={pages}
              total={total}
              limit={limit}
              onChange={setPage}
              onLimitChange={(n) => { setLimit(n); setPage(1); }}
            />
          </>
        )}
      </Card>
    </>
  );
}
