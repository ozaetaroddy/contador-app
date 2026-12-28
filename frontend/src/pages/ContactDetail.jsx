import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import {
  Ban, CheckCircle2, Edit3, FileMinus, FilePlus, FileText, Pencil, RefreshCw,
  Trash2, UserCheck, UserX,
} from 'lucide-react';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmModal, EmptyState,
  PageHeader, Pagination, Spinner, StatCard, Tabs,
} from '../components/ui';
import { InfoGrid } from '../components/shared';
import ContactFormModal from '../components/ContactFormModal';
import {
  CONTACT_TYPES, PAYMENT_METHODS, contactTypeLabel, formatDate, formatDateTime,
  invoiceStatus, money, paymentMethodLabel, plural, sriStatus, taxTypeLabel,
} from '../lib/format';

export default function ContactDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { canWrite, canManage } = useCompany();
  const toast = useToast();

  const [contact, setContact] = useState(null);
  const [balance, setBalance] = useState(null);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('resumen');
  const [busy, setBusy] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);

  const [invPage, setInvPage] = useState(1);
  const [invLimit, setInvLimit] = useState(10);
  const [invoices, setInvoices] = useState({ data: [], total: 0, pages: 1, summary: null });
  const [invLoading, setInvLoading] = useState(false);
  const [statement, setStatement] = useState(null);
  const [statementLoading, setStatementLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [cRes, bRes, sRes] = await Promise.all([
        api.get(`/contacts/${id}`),
        api.get(`/contacts/${id}/balance`),
        api.get(`/contacts/${id}/stats`),
      ]);
      setContact(cRes.data);
      setBalance(bRes.data);
      setStats(sRes.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const loadInvoices = useCallback(async () => {
    setInvLoading(true);
    try {
      const { data } = await api.get(`/contacts/${id}/invoices`, {
        params: { page: invPage, limit: invLimit },
      });
      setInvoices({
        data: data?.data || [],
        total: data?.total ?? 0,
        pages: data?.pages ?? 1,
        summary: data?.summary || null,
      });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setInvLoading(false);
    }
  }, [id, invPage, invLimit, toast]);

  useEffect(() => {
    if (tab === 'facturas') loadInvoices();
  }, [tab, loadInvoices]);

  const loadStatement = useCallback(async () => {
    setStatementLoading(true);
    try {
      const { data } = await api.get(`/contacts/${id}/statement`);
      setStatement(data);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setStatementLoading(false);
    }
  }, [id, toast]);

  useEffect(() => {
    if (tab === 'estado') loadStatement();
  }, [tab, loadStatement]);

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } finally { setBusy(''); }
  };

  const toggleActive = () => run('toggle', async () => {
    try {
      const active = contact.active === false;
      await api.patch(`/contacts/${id}/${active ? 'activate' : 'deactivate'}`);
      toast.success(active ? 'Contacto activado.' : 'Contacto desactivado.');
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });

  const recalcStats = () => run('stats', async () => {
    try {
      const { data } = await api.post(`/contacts/${id}/recalculate-stats`);
      setStats(data.stats || stats);
      toast.success('Estadísticas recalculadas.');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });

  const doDelete = () => run('delete', async () => {
    try {
      await api.delete(`/contacts/${id}`);
      toast.success('Contacto eliminado.');
      setConfirm(null);
      navigate('/contactos', { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  if (loading) {
    return (
      <>
        <PageHeader title="Contacto" onBack={() => navigate('/contactos')} backLabel="Volver" />
        <div className="loading-inline"><Spinner /> Cargando contacto…</div>
      </>
    );
  }

  if (error || !contact) {
    return (
      <>
        <PageHeader title="Contacto" onBack={() => navigate('/contactos')} backLabel="Volver" />
        <Alert tone="danger" title="No se pudo cargar el contacto">{error || 'Contacto no encontrado.'}</Alert>
      </>
    );
  }

  const isClient = ['client', 'both'].includes(contact.type);
  const isSupplier = ['supplier', 'both'].includes(contact.type);
  const addr = contact.structuredAddress || {};
  const structuredText = [
    addr.callePrincipal, addr.numero, addr.calleSecundaria, addr.parroquia, addr.canton, addr.provincia, addr.referencia,
  ].filter(Boolean).join(' · ');
  const initial = contact.name?.trim()?.[0]?.toUpperCase() || '?';

  return (
    <>
      <PageHeader
        title={contact.name}
        subtitle={`${contactTypeLabel(contact.type)}${contact.tradeName ? ` · ${contact.tradeName}` : ''}${contact.taxId ? ` · ${contact.taxId}` : ''}`}
        onBack={() => navigate('/contactos')}
        backLabel="Volver a contactos"
        actions={
          <>
            {canWrite && isClient && (
              <Button variant="secondary" icon={FilePlus} onClick={() => navigate(`/facturas/nueva?contacto=${contact._id}`)}>
                Nueva factura
              </Button>
            )}
            {canWrite && isSupplier && (
              <Button variant="secondary" icon={FileText} onClick={() => navigate(`/compras/nueva?contacto=${contact._id}`)}>
                Registrar compra
              </Button>
            )}
            {canWrite && isSupplier && (
              <Button variant="secondary" icon={FileMinus} onClick={() => navigate(`/retenciones/nueva?contacto=${contact._id}`)}>
                Nueva retención
              </Button>
            )}
            {canWrite && (
              <Button variant="secondary" icon={Edit3} onClick={() => setEditOpen(true)}>Editar</Button>
            )}
            {canWrite && (
              <Button
                variant={contact.active === false ? 'primary' : 'secondary'}
                icon={contact.active === false ? CheckCircle2 : UserX}
                onClick={toggleActive}
                loading={busy === 'toggle'}
              >
                {contact.active === false ? 'Activar' : 'Desactivar'}
              </Button>
            )}
          </>
        }
      />

      <div className="row gap-8 mb-16" style={{ flexWrap: 'wrap' }}>
        <Badge tone={contact.type === 'supplier' ? 'warning' : contact.type === 'both' ? 'info' : 'neutral'}>
          {contactTypeLabel(contact.type)}
        </Badge>
        <Badge tone={contact.active === false ? 'neutral' : 'success'}>
          {contact.active === false ? 'Inactivo' : 'Activo'}
        </Badge>
        {contact.isRimpe && <Badge tone="info">RIMPE {contact.rimpeType === 'negocio_popular' ? 'Negocio Popular' : 'Emprendedor'}</Badge>}
        {contact.isSpecialTaxpayer && <Badge tone="info">Contribuyente especial</Badge>}
        {contact.isRetentionAgent && <Badge tone="info">Agente de retención</Badge>}
      </div>

      <div className="stats-grid" style={{ marginBottom: 18 }}>
        <StatCard label="Ventas acumuladas" value={money(balance?.sales?.total ?? stats?.totalSales ?? 0)} meta={plural(balance?.sales?.count, 'factura de venta', 'facturas de venta')} icon={FilePlus} tone="green" />
        <StatCard label="Compras acumuladas" value={money(balance?.purchases?.total ?? stats?.totalPurchases ?? 0)} meta={plural(balance?.purchases?.count, 'factura de compra', 'facturas de compra')} icon={FileText} tone="blue" />
        <StatCard label="Por cobrar" value={money(balance?.receivable ?? 0)} meta="Saldo pendiente de clientes" icon={FileMinus} tone="orange" />
        <StatCard label="Por pagar" value={money(balance?.payable ?? 0)} meta="Saldo pendiente a proveedores" icon={Ban} tone="red" />
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'resumen', label: 'Resumen' },
          { value: 'facturas', label: 'Facturas', count: invoices.total || undefined },
          { value: 'estado', label: 'Estado de cuenta' },
        ]}
      />

      {tab === 'resumen' && (
        <div className="dashboard-grid" style={{ marginTop: 14 }}>
          <div className="col gap-16">
            <Card>
              <CardHeader
                title="Información general"
                action={<Button variant="ghost" size="sm" icon={Pencil} onClick={() => setEditOpen(true)}>Editar</Button>}
              />
              <CardBody>
                <InfoGrid
                  items={[
                    { label: 'Nombre / Razón social', value: contact.name },
                    { label: 'Nombre comercial', value: contact.tradeName || '—' },
                    { label: 'Tipo', value: contactTypeLabel(contact.type) },
                    { label: 'Identificación', value: contact.taxId ? `${contact.taxId} (${taxTypeLabel(contact.taxType)})` : '—' },
                    { label: 'Correo', value: contact.email || '—' },
                    { label: 'Teléfono', value: contact.phone || '—' },
                    { label: 'Celular', value: contact.mobile || '—' },
                    { label: 'Sitio web', value: contact.website || '—' },
                    { label: 'Persona de contacto', value: contact.contactPerson || '—' },
                    { label: 'País', value: contact.country || 'ECU' },
                    { label: 'Dirección', value: contact.address || '—' },
                    { label: 'Dirección estructurada', value: structuredText || '—' },
                    { label: 'Categoría', value: contact.category || '—' },
                    { label: 'Lista de precios', value: contact.priceList || '—' },
                    { label: 'Etiquetas', value: (contact.tags || []).join(', ') || '—' },
                    { label: 'Creado', value: formatDateTime(contact.createdAt) },
                    { label: 'Actualizado', value: formatDateTime(contact.updatedAt) },
                  ]}
                />
                {contact.notes && (
                  <div className="mt-12">
                    <div className="xsmall strong muted mb-4">Notas internas</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{contact.notes}</div>
                  </div>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Situación tributaria y retenciones" subtitle="Datos usados por el SRI y el módulo de retenciones" />
              <CardBody>
                <InfoGrid
                  items={[
                    { label: 'RIMPE', value: contact.isRimpe ? `Sí (${contact.rimpeType || 'emprendedor'})` : 'No' },
                    { label: 'Contribuyente especial', value: contact.isSpecialTaxpayer ? 'Sí' : 'No' },
                    { label: 'Agente de retención', value: contact.isRetentionAgent ? 'Sí' : 'No' },
                    { label: 'Retención de renta (%)', value: `${contact.retentionRate ?? 0}%` },
                    { label: 'Retención de IVA (%)', value: `${contact.retentionIvaRate ?? 0}%` },
                    { label: 'Código de renta por defecto', value: contact.retentionCodeRent || '—' },
                    { label: 'Forma de pago habitual', value: paymentMethodLabel(contact.defaultPaymentMethod) },
                    { label: 'Límite de crédito', value: money(contact.creditLimit || 0) },
                    { label: 'Días de crédito', value: plural(contact.creditDays, 'día', 'días') },
                  ]}
                />
              </CardBody>
            </Card>
          </div>

          <div className="col gap-16">
            <Card>
              <CardHeader
                title="Estadísticas"
                subtitle="Calculadas sobre facturas no eliminadas"
                action={canManage ? (
                  <Button variant="ghost" size="sm" icon={RefreshCw} onClick={recalcStats} loading={busy === 'stats'}>
                    Recalcular
                  </Button>
                ) : null}
              />
              <CardBody>
                <div className="summary-box">
                  <div className="summary-row">
                    <span>Total ventas</span>
                    <strong>{money(stats?.totalSales ?? 0)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Total compras</span>
                    <strong>{money(stats?.totalPurchases ?? 0)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>N° de facturas</span>
                    <strong>{stats?.invoiceCount ?? 0}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Última factura</span>
                    <strong>{formatDate(stats?.lastInvoiceDate)}</strong>
                  </div>
                  <div className="summary-row total">
                    <span>Saldo neto</span>
                    <strong>{money(balance?.net ?? 0)}</strong>
                  </div>
                </div>
                <div className="xsmall muted mt-8">
                  Saldo neto = por cobrar − por pagar. Un valor positivo indica que el contacto te debe dinero.
                </div>
              </CardBody>
            </Card>

            {canManage && (
              <Card>
                <CardHeader title="Acciones administrativas" subtitle="Operaciones irreversibles" />
                <CardBody>
                  <Button variant="danger-soft" icon={Trash2} onClick={() => setConfirm('delete')} style={{ width: '100%' }}>
                    Eliminar contacto
                  </Button>
                  <div className="xsmall muted mt-8">
                    No se puede eliminar un contacto con facturas, retenciones, notas o guías asociadas. Puedes desactivarlo si ya no lo usas.
                  </div>
                </CardBody>
              </Card>
            )}
          </div>
        </div>
      )}

      {tab === 'facturas' && (
        <>
          {invoices.summary && (
            <div className="stats-grid" style={{ marginTop: 14, marginBottom: 14 }}>
              <StatCard label="Ventas" value={money(invoices.summary.sales?.total ?? 0)} meta={`${plural(invoices.summary.sales?.count, 'factura', 'facturas')} · Pendiente ${money(invoices.summary.sales?.pending ?? 0)}`} tone="green" />
              <StatCard label="Compras" value={money(invoices.summary.purchases?.total ?? 0)} meta={`${plural(invoices.summary.purchases?.count, 'factura', 'facturas')} · Pendiente ${money(invoices.summary.purchases?.pending ?? 0)}`} tone="blue" />
            </div>
          )}
          <Card style={{ marginTop: 14 }}>
            {invLoading ? (
              <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando facturas…</div>
            ) : invoices.data.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="Sin facturas"
                description="Este contacto todavía no tiene facturas de venta ni de compra registradas."
              />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Número</th>
                        <th>Tipo</th>
                        <th>Fecha</th>
                        <th>Vencimiento</th>
                        <th className="num">Total</th>
                        <th className="num">Pagado</th>
                        <th className="num">Saldo</th>
                        <th>Estado</th>
                        <th>SRI</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.data.map((inv) => {
                        const st = invoiceStatus(inv.status);
                        const sri = sriStatus(inv.sriStatus);
                        const pending = Math.max(0, Number(inv.total || 0) - Number(inv.paidAmount || 0));
                        const target = inv.type === 'purchase' ? `/compras/${inv._id}` : `/facturas/${inv._id}`;
                        return (
                          <tr key={inv._id} className="clickable" onClick={() => navigate(target)}>
                            <td><span className="strong mono">{inv.number}</span></td>
                            <td>{inv.type === 'purchase' ? 'Compra' : 'Venta'}</td>
                            <td>{formatDate(inv.date)}</td>
                            <td>{formatDate(inv.dueDate)}</td>
                            <td className="num">{money(inv.total)}</td>
                            <td className="num">{money(inv.paidAmount || 0)}</td>
                            <td className="num" style={{ color: pending > 0.01 ? 'var(--warning)' : 'var(--success)' }}>{money(pending)}</td>
                            <td><Badge tone={st.tone}>{st.label}</Badge></td>
                            <td><Badge tone={sri.tone}>{sri.label}</Badge></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  page={invPage}
                  pages={invoices.pages}
                  total={invoices.total}
                  limit={invLimit}
                  onChange={setInvPage}
                  onLimitChange={(n) => { setInvLimit(n); setInvPage(1); }}
                />
              </>
            )}
          </Card>
        </>
      )}

      {tab === 'estado' && (
        <Card style={{ marginTop: 14 }}>
          {statementLoading ? (
            <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando estado de cuenta…</div>
          ) : !statement || statement.invoices.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="Sin saldos pendientes"
              description="Todas las facturas de este contacto están pagadas o anuladas."
            />
          ) : (
            <>
              <div className="row gap-16" style={{ padding: 16, flexWrap: 'wrap' }}>
                <div className="summary-box" style={{ flex: 1, minWidth: 220 }}>
                  <div className="summary-row">
                    <span>Por cobrar (ventas)</span>
                    <strong>{money(statement.totals.receivable)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Por pagar (compras)</span>
                    <strong>{money(statement.totals.payable)}</strong>
                  </div>
                  <div className="summary-row total">
                    <span>Saldo neto</span>
                    <strong>{money(statement.totals.net)}</strong>
                  </div>
                </div>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th>Número</th>
                      <th>Fecha</th>
                      <th>Vencimiento</th>
                      <th className="num">Total</th>
                      <th className="num">Pagado</th>
                      <th className="num">Saldo pendiente</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statement.invoices.map((inv) => {
                      const st = invoiceStatus(inv.status);
                      const target = inv.type === 'purchase' ? `/compras/${inv._id}` : `/facturas/${inv._id}`;
                      return (
                        <tr key={inv._id} className="clickable" onClick={() => navigate(target)}>
                          <td>{inv.type === 'purchase' ? 'Compra' : 'Venta'}</td>
                          <td><span className="strong mono">{inv.number}</span></td>
                          <td>{formatDate(inv.date)}</td>
                          <td>{formatDate(inv.dueDate)}</td>
                          <td className="num">{money(inv.total)}</td>
                          <td className="num">{money(inv.paidAmount || 0)}</td>
                          <td className="num strong" style={{ color: 'var(--warning)' }}>{money(inv.pendingAmount)}</td>
                          <td><Badge tone={st.tone}>{st.label}</Badge></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      <ContactFormModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        contact={contact}
        onSaved={async () => {
          await load();
          if (tab === 'facturas') await loadInvoices();
          if (tab === 'estado') await loadStatement();
        }}
      />

      <ConfirmModal
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={doDelete}
        title={`¿Eliminar a ${contact.name}?`}
        message="El contacto se eliminará (borrado lógico). No se puede eliminar si tiene facturas, retenciones, notas o guías asociadas."
        confirmLabel="Sí, eliminar"
        loading={busy === 'delete'}
      />
    </>
  );
}
