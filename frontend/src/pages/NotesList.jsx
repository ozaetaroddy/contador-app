import React, { useCallback, useEffect, useState } from 'react';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Eye, FileMinus, FilePlus, Plus, RefreshCw } from 'lucide-react';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { Alert, Badge, Button, Card, CardBody, EmptyState, Input, PageHeader, Pagination, Select, Spinner } from '../components/ui';
import { SRI_STATUS, formatDate, money, sriStatus } from '../lib/format';

const SRI_OPTIONS = Object.entries(SRI_STATUS).map(([value, v]) => ({ value, label: v.label }));

export default function NotesList({ kind = 'credit' }) {
  const isCredit = kind === 'credit';
  const endpoint = isCredit ? '/credit-notes' : '/debit-notes';
  const base = isCredit ? '/notas-credito' : '/notas-debito';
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
      const { data } = await api.get(endpoint, {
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
  }, [activeCompany?._id, endpoint, filters, page, limit]);

  useEffect(() => { load(); }, [load]);

  const setFilter = (key, value) => {
    setFilters((p) => ({ ...p, [key]: value }));
    setPage(1);
  };

  return (
    <>
      <PageHeader
        title={isCredit ? 'Notas de crédito' : 'Notas de débito'}
        subtitle={
          isCredit
            ? 'Documentos que disminuyen el valor de una factura de venta: devoluciones, descuentos, anulaciones o correcciones.'
            : 'Documentos que aumentan el valor de una factura de venta: intereses por mora, recargos o ajustes de precio.'
        }
        actions={
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>Actualizar</Button>
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={() => navigate(`${base}/nueva`)}>
                {isCredit ? 'Nueva nota de crédito' : 'Nueva nota de débito'}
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
          <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando notas…</div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={isCredit ? FileMinus : FilePlus}
            title={isCredit ? 'Aún no hay notas de crédito' : 'Aún no hay notas de débito'}
            description={isCredit ? 'Crea una nota de crédito para devolver o descontar valores de una factura autorizada.' : 'Crea una nota de débito para cobrar intereses, recargos o ajustes sobre una factura.'}
            action={canWrite ? (
              <Button variant="primary" icon={Plus} onClick={() => navigate(`${base}/nueva`)}>
                {isCredit ? 'Crear nota de crédito' : 'Crear nota de débito'}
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
                    <th>Factura</th>
                    <th>Contacto</th>
                    <th>Fecha</th>
                    <th>Motivo</th>
                    <th className="num">Total</th>
                    <th>Estado SRI</th>
                    <th style={{ width: 70 }}>Ver</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((n) => {
                    const sri = sriStatus(n.sriStatus);
                    return (
                      <tr key={n._id} className="clickable" onClick={() => navigate(`${base}/${n._id}`)}>
                        <td><span className="strong mono">{n.number}</span></td>
                        <td><span className="mono small">{n.invoice?.number || n.invoiceNumber || '—'}</span></td>
                        <td>
                          <span>{n.contact?.name || n.buyerSnapshot?.name || '—'}</span>
                          <span className="sub">{n.contact?.taxId || n.buyerSnapshot?.taxId || ''}</span>
                        </td>
                        <td>{formatDate(n.date)}</td>
                        <td><span className="small">{n.motivoSRI || n.reason}</span></td>
                        <td className="num strong">{money(n.total)}</td>
                        <td><Badge tone={sri.tone}>{sri.label}</Badge></td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <button type="button" className="btn btn-ghost btn-icon" onClick={() => navigate(`${base}/${n._id}`)} aria-label="Ver detalle">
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
