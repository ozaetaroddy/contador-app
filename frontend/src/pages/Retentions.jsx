import React, { useCallback, useEffect, useState } from 'react';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Eye, Plus, ReceiptText, RefreshCw } from 'lucide-react';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import {
  Alert, Badge, Button, Card, CardBody, EmptyState, Input, PageHeader, Pagination,
  Select, Spinner,
} from '../components/ui';
import { SRI_STATUS, formatDate, money, sriStatus } from '../lib/format';

const SRI_OPTIONS = Object.entries(SRI_STATUS).map(([value, v]) => ({ value, label: v.label }));

export default function Retentions() {
  const navigate = useNavigate();
  const { activeCompany, canWrite } = useCompany();
  const [filters, setFilters] = useState({ sriStatus: '', from: '', to: '', contact: '', includeDeleted: false });
  const [contacts, setContacts] = useState([]);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/contacts', { params: { limit: 200 } })
      .then(({ data }) => setContacts(data?.data || []))
      .catch(() => {});
  }, [activeCompany?._id]);

  const load = useCallback(async () => {
    if (!activeCompany?._id) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/retentions', {
        params: cleanParams({
          sriStatus: filters.sriStatus,
          contact: filters.contact,
          from: filters.from,
          to: filters.to,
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
  }, [activeCompany?._id, filters, page, limit]);

  useEffect(() => { load(); }, [load]);

  const setFilter = (key, value) => {
    setFilters((p) => ({ ...p, [key]: value }));
    setPage(1);
  };

  return (
    <>
      <PageHeader
        title="Retenciones"
        subtitle="Comprobantes de retención en la fuente (renta e IVA) emitidos a proveedores por compras y servicios. Se declaran en el formulario 103 y el ATS."
        actions={
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>Actualizar</Button>
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={() => navigate('/retenciones/nueva')}>
                Nueva retención
              </Button>
            )}
          </>
        }
      />

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar">
            <Select value={filters.sriStatus} onChange={(e) => setFilter('sriStatus', e.target.value)} aria-label="Estado SRI">
              <option value="">Todos los estados SRI</option>
              {SRI_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <Select value={filters.contact} onChange={(e) => setFilter('contact', e.target.value)} aria-label="Proveedor" style={{ minWidth: 180 }}>
              <option value="">Todos los proveedores</option>
              {contacts.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            </Select>
            <Input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} aria-label="Desde" style={{ width: 145 }} />
            <Input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} aria-label="Hasta" style={{ width: 145 }} />
            <label className="row gap-8 small muted" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={filters.includeDeleted} onChange={(e) => setFilter('includeDeleted', e.target.checked)} />
              Incluir anuladas
            </label>
            {(filters.sriStatus || filters.contact || filters.from || filters.to || filters.includeDeleted) && (
              <Button variant="ghost" size="sm" onClick={() => { setFilters({ sriStatus: '', from: '', to: '', contact: '', includeDeleted: false }); setPage(1); }}>
                Limpiar filtros
              </Button>
            )}
          </div>
        </CardBody>
      </Card>

      <Card>
        {loading ? (
          <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando retenciones…</div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            title="Aún no hay retenciones"
            description="Registra una retención sobre la factura de compra o servicio de un proveedor y envíala al SRI."
            action={canWrite ? (
              <Button variant="primary" icon={Plus} onClick={() => navigate('/retenciones/nueva')}>
                Crear primera retención
              </Button>
            ) : null}
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Número</th>
                    <th>Fecha</th>
                    <th>Proveedor</th>
                    <th>Sustento</th>
                    <th className="num">Total retenido</th>
                    <th>Estado SRI</th>
                    <th style={{ width: 70 }}>Ver</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const sri = sriStatus(r.sriStatus);
                    const proveedor = r.supplierSnapshot?.name || r.contact?.name || '—';
                    const taxId = r.supplierSnapshot?.taxId || r.contact?.taxId || '';
                    return (
                      <tr key={r._id} className="clickable" onClick={() => navigate(`/retenciones/${r._id}`)}>
                        <td>
                          <span className="strong mono">{r.number}</span>
                          {r.invoice?.number && <span className="sub">Factura {r.invoice.number}</span>}
                        </td>
                        <td>{formatDate(r.date)}</td>
                        <td>
                          <span>{proveedor}</span>
                          <span className="sub">{taxId}</span>
                        </td>
                        <td>
                          <span className="mono small">{r.sustento?.numero || '—'}</span>
                          <span className="sub">{formatDate(r.sustento?.fechaEmision)}</span>
                        </td>
                        <td className="num strong">{money(r.totalRetenido)}</td>
                        <td><Badge tone={sri.tone}>{sri.label}</Badge></td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="btn btn-ghost btn-icon" onClick={() => navigate(`/retenciones/${r._id}`)} aria-label="Ver detalle">
                            <Eye size={16} />
                          </button>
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
    </>
  );
}
