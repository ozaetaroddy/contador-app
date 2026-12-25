import React, { useCallback, useEffect, useState } from 'react';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Eye, Pencil, Plus, RefreshCw, Users } from 'lucide-react';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import {
  Alert, Badge, Button, Card, CardBody, EmptyState, PageHeader, Pagination, SearchInput,
  Select, Spinner,
} from '../components/ui';
import ContactFormModal from '../components/ContactFormModal';
import {
  CONTACT_TYPES, contactTypeLabel, formatDate, money, taxTypeLabel,
} from '../lib/format';

export default function Contacts() {
  const navigate = useNavigate();
  const { activeCompany, canWrite } = useCompany();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ type: '', active: '', includeDeleted: false });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    if (!activeCompany?._id) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/contacts', {
        params: cleanParams({
          search: query,
          type: filters.type,
          active: filters.active,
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

  const setFilter = (key, value) => {
    setFilters((p) => ({ ...p, [key]: value }));
    setPage(1);
  };

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };
  const openEdit = (contact) => {
    setEditing(contact);
    setModalOpen(true);
  };

  return (
    <>
      <PageHeader
        title="Contactos"
        subtitle="Clientes y proveedores con sus datos fiscales, condiciones de crédito, retenciones y estado de cuenta."
        actions={
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>Actualizar</Button>
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={openCreate}>Nuevo contacto</Button>
            )}
          </>
        }
      />

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar">
            <div style={{ minWidth: 240, flex: 1 }}>
              <SearchInput
                value={search}
                onChange={setSearch}
                onClear={() => setSearch('')}
                placeholder="Buscar por nombre, RUC/cédula, correo o persona de contacto…"
              />
            </div>
            <Select value={filters.type} onChange={(e) => setFilter('type', e.target.value)} aria-label="Tipo de contacto">
              <option value="">Todos los tipos</option>
              {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
            <Select value={filters.active} onChange={(e) => setFilter('active', e.target.value)} aria-label="Estado">
              <option value="">Activos e inactivos</option>
              <option value="true">Solo activos</option>
              <option value="false">Solo inactivos</option>
            </Select>
            <label className="row gap-8 small muted" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={filters.includeDeleted} onChange={(e) => setFilter('includeDeleted', e.target.checked)} />
              Incluir eliminados
            </label>
            {(filters.type || filters.active || filters.includeDeleted || query) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setQuery('');
                  setFilters({ type: '', active: '', includeDeleted: false });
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
          <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando contactos…</div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Users}
            title={query || filters.type || filters.active ? 'Sin resultados' : 'Aún no hay contactos'}
            description={
              query || filters.type || filters.active
                ? 'Prueba con otros términos de búsqueda o limpia los filtros.'
                : 'Registra tu primer cliente o proveedor para poder emitir facturas, notas y retenciones.'
            }
            action={canWrite ? (
              <Button variant="primary" icon={Plus} onClick={openCreate}>Crear contacto</Button>
            ) : null}
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Nombre / Razón social</th>
                    <th>Tipo</th>
                    <th>Identificación</th>
                    <th>Contacto</th>
                    <th className="num">Ventas</th>
                    <th>Última factura</th>
                    <th>Estado</th>
                    <th style={{ width: 96 }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c._id} className="clickable" onClick={() => navigate(`/contactos/${c._id}`)}>
                      <td>
                        <span className="strong">{c.name}</span>
                        {c.tradeName && <span className="sub">{c.tradeName}</span>}
                        {c.structuredAddress?.canton && <span className="sub">{c.structuredAddress.canton}</span>}
                      </td>
                      <td>
                        <Badge tone={c.type === 'supplier' ? 'warning' : c.type === 'both' ? 'info' : 'neutral'}>
                          {contactTypeLabel(c.type)}
                        </Badge>
                      </td>
                      <td>
                        <span className="mono small">{c.taxId || '—'}</span>
                        <span className="sub">{c.taxId ? taxTypeLabel(c.taxType) : ''}</span>
                      </td>
                      <td>
                        <span className="small">{c.email || '—'}</span>
                        <span className="sub">{[c.phone, c.mobile].filter(Boolean).join(' · ')}</span>
                      </td>
                      <td className="num">{money(c.stats?.totalSales || 0)}</td>
                      <td>{c.stats?.lastInvoiceDate ? formatDate(c.stats.lastInvoiceDate) : '—'}</td>
                      <td>
                        <Badge tone={c.active === false ? 'neutral' : 'success'}>
                          {c.active === false ? 'Inactivo' : 'Activo'}
                        </Badge>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="row gap-8">
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title="Ver detalle"
                            aria-label="Ver detalle"
                            onClick={() => navigate(`/contactos/${c._id}`)}
                          >
                            <Eye size={16} />
                          </button>
                          {canWrite && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon"
                              title="Editar"
                              aria-label="Editar"
                              onClick={() => openEdit(c)}
                            >
                              <Pencil size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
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

      <ContactFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        contact={editing}
        onSaved={() => load()}
      />
    </>
  );
}
