import React, { useCallback, useEffect, useState } from 'react';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Eye, Plus, RefreshCw, Truck } from 'lucide-react';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import {
  Alert, Badge, Button, Card, CardBody, EmptyState, Input, PageHeader, Pagination,
  Select, Spinner,
} from '../components/ui';
import { SRI_STATUS, formatDate, money, sriStatus } from '../lib/format';

const SRI_OPTIONS = Object.entries(SRI_STATUS).map(([value, v]) => ({ value, label: v.label }));

export default function RemissionGuides() {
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
      const { data } = await api.get('/remission-guides', {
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
        title="Guías de remisión"
        subtitle="Documenta el traslado de mercaderías con su transportista, vehículo, ruta y sustento. Se emiten al SRI como comprobante electrónico."
        actions={
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>Actualizar</Button>
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={() => navigate('/guias-remision/nueva')}>
                Nueva guía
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
            <Select value={filters.contact} onChange={(e) => setFilter('contact', e.target.value)} aria-label="Contacto" style={{ minWidth: 180 }}>
              <option value="">Todos los contactos</option>
              {contacts.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
            </Select>
            <Input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} aria-label="Desde" style={{ width: 145 }} />
            <Input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} aria-label="Hasta" style={{ width: 145 }} />
            <label className="row gap-8 small muted" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={filters.includeDeleted} onChange={(e) => setFilter('includeDeleted', e.target.checked)} />
              Incluir eliminadas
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
          <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando guías…</div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Truck}
            title="Aún no hay guías de remisión"
            description="Crea una guía para respaldar el transporte de mercaderías y enviarla al SRI."
            action={canWrite ? (
              <Button variant="primary" icon={Plus} onClick={() => navigate('/guias-remision/nueva')}>
                Crear primera guía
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
                    <th>Destinatario</th>
                    <th>Motivo</th>
                    <th>Ruta</th>
                    <th className="num">Valor</th>
                    <th>Estado SRI</th>
                    <th style={{ width: 70 }}>Ver</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((g) => {
                    const sri = sriStatus(g.sriStatus);
                    return (
                      <tr key={g._id} className="clickable" onClick={() => navigate(`/guias-remision/${g._id}`)}>
                        <td>
                          <span className="strong mono">{g.number}</span>
                          {g.invoiceRef?.number && <span className="sub">Factura {g.invoiceRef.number}</span>}
                        </td>
                        <td>{formatDate(g.date)}</td>
                        <td>
                          <span>{g.contact?.name || g.buyerSnapshot?.name || '—'}</span>
                          <span className="sub">{g.contact?.taxId || g.buyerSnapshot?.taxId || ''}</span>
                        </td>
                        <td><span className="small">{g.motivoTrasladoDescripcion || g.motivoTraslado}</span></td>
                        <td>
                          <span className="small">
                            {g.ruta?.puntoPartida?.direccion ? `${String(g.ruta.puntoPartida.direccion).slice(0, 26)}…` : '—'}
                            {' → '}
                            {g.ruta?.puntoLlegada?.direccion ? `${String(g.ruta.puntoLlegada.direccion).slice(0, 26)}…` : '—'}
                          </span>
                        </td>
                        <td className="num strong">{money(g.total)}</td>
                        <td><Badge tone={sri.tone}>{sri.label}</Badge></td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="btn btn-ghost btn-icon" onClick={() => navigate(`/guias-remision/${g._id}`)} aria-label="Ver detalle">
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
