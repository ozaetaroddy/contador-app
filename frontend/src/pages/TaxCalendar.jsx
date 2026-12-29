import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays, ChevronLeft, ChevronRight, Plus, RefreshCw, CheckCircle2,
  Pencil, Trash2, Eye, Clock, AlertTriangle, Wallet, FileText, Info,
} from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, ConfirmModal, EmptyState, Field,
  IconButton, Input, Loading, Modal, PageHeader, SearchInput, Select, StatCard,
  Tabs, Textarea,
} from '../components/ui';
import {
  dateInput, formatDate, money, plural, taxObligationStatus, taxObligationType,
  TAX_OBLIGATION_TYPES, todayISO,
} from '../lib/format';

const STATUS_OPTIONS = [
  { value: 'pending', label: 'Pendiente' },
  { value: 'filed', label: 'Presentada' },
  { value: 'paid', label: 'Pagada' },
  { value: 'not_applicable', label: 'No aplica' },
];

const TYPE_FILTERS = [
  ...TAX_OBLIGATION_TYPES,
];

const dayKey = (value) => (value ? String(value).slice(0, 10) : '');

function diffDays(todayKey, dueKey) {
  if (!todayKey || !dueKey) return null;
  const [ty, tm, td] = todayKey.split('-').map(Number);
  const [dy, dm, dd] = dueKey.split('-').map(Number);
  if ([ty, tm, td, dy, dm, dd].some((n) => !Number.isFinite(n))) return null;
  return Math.round((Date.UTC(dy, dm - 1, dd) - Date.UTC(ty, tm - 1, td)) / 86400000);
}

function ObligationModal({ open, onClose, onSaved, obligation, readOnly = false }) {
  const toast = useToast();
  const isEdit = Boolean(obligation?._id);
  const [form, setForm] = useState({
    title: '', type: 'otro', dueDate: todayISO(), amount: '', period: '',
    formNumber: '', description: '', reference: '', notes: '', status: 'pending',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (obligation) {
      setForm({
        title: obligation.title || '',
        type: obligation.type || 'otro',
        dueDate: dateInput(obligation.dueDate) || todayISO(),
        amount: obligation.amount !== undefined && obligation.amount !== null ? String(obligation.amount) : '',
        period: obligation.period || '',
        formNumber: obligation.formNumber || '',
        description: obligation.description || '',
        reference: obligation.reference || '',
        notes: obligation.notes || '',
        status: obligation.status || 'pending',
      });
    } else {
      setForm({
        title: '', type: 'otro', dueDate: todayISO(), amount: '', period: '',
        formNumber: '', description: '', reference: '', notes: '', status: 'pending',
      });
    }
  }, [open, obligation]);

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async (e) => {
    e.preventDefault();
    if (readOnly) return;
    setError('');
    if (form.title.trim().length < 2) {
      setError('Escribe un título de al menos 2 caracteres.');
      return;
    }
    if (!form.dueDate) {
      setError('Selecciona la fecha de vencimiento.');
      return;
    }

    const payload = {
      title: form.title.trim(),
      type: form.type,
      dueDate: form.dueDate,
      amount: form.amount === '' ? null : Number(form.amount),
      period: form.period.trim(),
      formNumber: form.formNumber.trim(),
      description: form.description.trim(),
      reference: form.reference.trim(),
      notes: form.notes.trim(),
    };

    setSaving(true);
    try {
      if (isEdit) {
        const { data } = await api.patch(`/tax-calendar/${obligation._id}`, {
          ...payload,
          status: form.status,
        });
        toast.success(`Obligación "${data.title}" actualizada.`);
      } else {
        await api.post('/tax-calendar', {
          ...payload,
          amount: form.amount === '' ? undefined : Number(form.amount),
        });
        toast.success('Obligación personalizada creada.');
      }
      onSaved?.();
      onClose?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const auto = isEdit && !obligation?.custom;

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title={isEdit ? (readOnly ? 'Detalle de la obligación' : 'Gestionar obligación') : 'Nueva obligación tributaria'}
      subtitle={isEdit
        ? (auto ? 'Obligación generada automáticamente según el RUC y régimen de la empresa.' : 'Obligación personalizada.')
        : 'Registra pagos, declaraciones o trámites adicionales para tu empresa.'}
      size="lg"
      footer={
        readOnly ? (
          <Button variant="secondary" onClick={onClose}>Cerrar</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button variant="primary" type="submit" form="obligation-form" loading={saving}>
              {isEdit ? 'Guardar cambios' : 'Crear obligación'}
            </Button>
          </>
        )
      }
    >
      <form id="obligation-form" onSubmit={submit} noValidate>
        {error && (
          <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>
        )}
        {isEdit && auto && (
          <Alert tone="info" style={{ marginBottom: 14 }}>
            Puedes ajustar la fecha, el monto, el estado y las notas. Las obligaciones automáticas no se eliminan:
            si no corresponde a tu empresa, márcala como «No aplica».
          </Alert>
        )}

        <div className="form-grid">
          <Field label="Título" required className="span-2">
            <Input
              value={form.title}
              onChange={(e) => set('title', e.target.value)}
              placeholder="Ej. Patente municipal 2026"
              maxLength={200}
              disabled={readOnly}
            />
          </Field>

          <Field label="Tipo de obligación">
            <Select value={form.type} onChange={(e) => set('type', e.target.value)} disabled={readOnly}>
              {TAX_OBLIGATION_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </Select>
          </Field>

          <Field label="Fecha de vencimiento" required>
            <Input
              type="date"
              value={form.dueDate}
              onChange={(e) => set('dueDate', e.target.value)}
              disabled={readOnly}
            />
          </Field>

          {isEdit && (
            <Field label="Estado">
              <Select value={form.status} onChange={(e) => set('status', e.target.value)} disabled={readOnly}>
                {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </Select>
            </Field>
          )}

          <Field label="Monto estimado" optional hint="Puedes dejarlo vacío si aún no conoces el valor.">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={form.amount}
              onChange={(e) => set('amount', e.target.value)}
              placeholder="0,00"
              disabled={readOnly}
            />
          </Field>

          <Field label="Período" optional hint="Ej. 2026 o 2026-05.">
            <Input
              value={form.period}
              onChange={(e) => set('period', e.target.value)}
              placeholder="2026"
              maxLength={20}
              disabled={readOnly}
            />
          </Field>

          <Field label="Formulario" optional hint="Ej. 104, ATS, 103.">
            <Input
              value={form.formNumber}
              onChange={(e) => set('formNumber', e.target.value)}
              placeholder="104"
              maxLength={20}
              disabled={readOnly}
            />
          </Field>

          <Field label="Referencia" optional className="span-2" hint="Número de declaración, comprobante de pago o trámite.">
            <Input
              value={form.reference}
              onChange={(e) => set('reference', e.target.value)}
              placeholder="Ej. Débito bancario 001234"
              maxLength={100}
              disabled={readOnly}
            />
          </Field>

          <Field label="Descripción" optional className="span-2">
            <Textarea
              rows={2}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Detalle breve de la obligación"
              maxLength={1000}
              disabled={readOnly}
            />
          </Field>

          <Field label="Notas" optional className="span-2" hint="Se guardan solo para tu equipo.">
            <Textarea
              rows={2}
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="Observaciones, responsable o recordatorios"
              maxLength={1000}
              disabled={readOnly}
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

export default function TaxCalendar() {
  const { activeCompany, canWrite } = useCompany();
  const toast = useToast();

  const [year, setYear] = useState(() => new Date().getFullYear());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!activeCompany?._id) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/tax-calendar', { params: { year } });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      if (!silent) setData(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeCompany?._id, year]);

  useEffect(() => { load(); }, [load]);

  const obligations = useMemo(() => data?.obligations || [], [data]);
  const todayKey = data?.today ? dayKey(data.today) : todayISO();

  const enriched = useMemo(() => obligations.map((o) => {
    const dueKey = dayKey(o.dueDate);
    const diff = diffDays(todayKey, dueKey);
    const overdue = o.status === 'pending' && diff !== null && diff < 0;
    return { ...o, _dueKey: dueKey, _diff: diff, _overdue: overdue };
  }), [obligations, todayKey]);

  const counts = useMemo(() => {
    const c = { all: enriched.length, pending: 0, overdue: 0, filed: 0, paid: 0, not_applicable: 0, dueSoon: 0 };
    for (const o of enriched) {
      if (o.status === 'pending') c.pending += 1;
      if (o._overdue) c.overdue += 1;
      if (o.status === 'filed') c.filed += 1;
      if (o.status === 'paid') c.paid += 1;
      if (o.status === 'not_applicable') c.not_applicable += 1;
      if (o.status === 'pending' && o._diff !== null && o._diff >= 0 && o._diff <= 7) c.dueSoon += 1;
    }
    return c;
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((o) => {
      if (tab === 'pending' && o.status !== 'pending') return false;
      if (tab === 'overdue' && !o._overdue) return false;
      if (['filed', 'paid', 'not_applicable'].includes(tab) && o.status !== tab) return false;
      if (typeFilter && o.type !== typeFilter) return false;
      if (q) {
        const haystack = [o.title, o.description, o.formNumber, o.period, o.reference, o.notes]
          .join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [enriched, tab, typeFilter, search]);

  const nextPending = useMemo(() => {
    const pending = enriched
      .filter((o) => o.status === 'pending' && o._diff !== null && o._diff >= 0)
      .sort((a, b) => (a._dueKey < b._dueKey ? -1 : a._dueKey > b._dueKey ? 1 : 0));
    return pending[0] || null;
  }, [enriched]);

  const openCreate = () => { setEditing(null); setFormOpen(true); };
  const openManage = (o) => { setEditing(o); setFormOpen(true); };

  const markPaid = async (o) => {
    if (!canWrite || rowBusy) return;
    setRowBusy(o._id);
    try {
      await api.patch(`/tax-calendar/${o._id}`, { status: 'paid' });
      toast.success(`"${o.title}" marcada como pagada.`);
      await load(true);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRowBusy('');
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api.delete(`/tax-calendar/${deleting._id}`);
      toast.success('Obligación personalizada eliminada.');
      setDeleting(null);
      await load(true);
    } catch (err) {
      toast.error(errorMessage(err));
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const ruc = data?.ruc;
  const hasFilters = Boolean(search || typeFilter || tab !== 'all');
  const currentYear = new Date().getFullYear();

  const tabs = [
    { value: 'all', label: 'Todas', count: counts.all },
    { value: 'pending', label: 'Pendientes', count: counts.pending },
    { value: 'overdue', label: 'Vencidas', count: counts.overdue },
    { value: 'filed', label: 'Presentadas', count: counts.filed },
    { value: 'paid', label: 'Pagadas', count: counts.paid },
    { value: 'not_applicable', label: 'No aplica', count: counts.not_applicable },
  ];

  return (
    <>
      <PageHeader
        title="Calendario tributario"
        subtitle="Organiza las declaraciones y pagos del SRI y otras obligaciones de tu empresa, con vencimientos sugeridos según tu RUC."
        actions={
          <>
            <div className="year-nav" aria-label="Seleccionar año">
              <IconButton
                icon={ChevronLeft}
                label="Año anterior"
                onClick={() => setYear((y) => Math.max(2000, y - 1))}
                disabled={year <= 2000 || loading}
              />
              <span className="year-label">{year}</span>
              <IconButton
                icon={ChevronRight}
                label="Año siguiente"
                onClick={() => setYear((y) => Math.min(2100, y + 1))}
                disabled={year >= 2100 || loading}
              />
            </div>
            <Button variant="secondary" icon={RefreshCw} loading={refreshing} onClick={() => load(true)}>
              Actualizar
            </Button>
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={openCreate}>
                Nueva obligación
              </Button>
            )}
          </>
        }
      />

      {loading && !data ? (
        <Card>
          <CardBody>
            <Loading label="Generando tu calendario tributario…" />
          </CardBody>
        </Card>
      ) : (
        <>
          {error && (
            <Alert
              tone="danger"
              title="No se pudo cargar el calendario tributario"
              style={{ marginBottom: 14 }}
              action={<Button variant="secondary" size="sm" onClick={() => load()}>Reintentar</Button>}
            >
              {error}
            </Alert>
          )}

          {data && (
            <>
              <div className="stat-grid" style={{ marginBottom: 14 }}>
                <StatCard
                  label={`Obligaciones de ${year}`}
                  value={counts.all}
                  icon={CalendarDays}
                  tone="blue"
                  featured
                  meta={<><FileText size={12} /> {plural(counts.pending, 'pendiente', 'pendientes')} · {plural(counts.paid, 'pagada', 'pagadas')}</>}
                />
                <StatCard
                  label="Pendientes"
                  value={counts.pending}
                  icon={Clock}
                  tone="orange"
                  meta={`${counts.filed} presentadas · ${counts.not_applicable} no aplican`}
                />
                <StatCard
                  label="Vencidas sin pagar"
                  value={counts.overdue}
                  icon={AlertTriangle}
                  tone="red"
                  meta={counts.overdue > 0 ? 'Revisa y regulariza cuanto antes' : 'Sin obligaciones vencidas'}
                  onClick={() => setTab('overdue')}
                />
                <StatCard
                  label="Próximas 7 días"
                  value={counts.dueSoon}
                  icon={Wallet}
                  tone="purple"
                  meta={nextPending
                    ? `Siguiente: ${nextPending.title} · ${formatDate(nextPending.dueDate)}`
                    : 'Sin vencimientos próximos'}
                />
              </div>

              <Alert
                tone="info"
                title={ruc?.personalized
                  ? `Vencimientos referenciales para tu RUC (noveno dígito ${ruc.digit})`
                  : 'Vencimientos referenciales'}
                icon={Info}
                style={{ marginBottom: 14 }}
              >
                {ruc?.personalized
                  ? `Las obligaciones mensuales (IVA 104, ATS y retenciones 103) se sugieren con vencimiento el día ${ruc.dueDay} del mes siguiente. `
                  : `No se pudo determinar el noveno dígito del RUC; se usan fechas referenciales el día ${ruc?.dueDay ?? 20}. `}
                El calendario se arma según el régimen y los datos de tu empresa. Las fechas son referenciales:
                el SRI puede publicar extensiones o calendarios especiales. Puedes ajustar fechas y estados manualmente.
              </Alert>

              <Card>
                <CardBody>
                  <Tabs tabs={tabs} value={tab} onChange={setTab} />

                  <div className="toolbar">
                    <SearchInput
                      value={search}
                      onChange={setSearch}
                      onClear={() => setSearch('')}
                      placeholder="Buscar obligación, formulario o nota…"
                    />
                    <Select
                      value={typeFilter}
                      onChange={(e) => setTypeFilter(e.target.value)}
                      aria-label="Filtrar por tipo de obligación"
                    >
                      <option value="">Todos los tipos</option>
                      {TYPE_FILTERS.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </Select>
                    {hasFilters && (
                      <Button
                        variant="ghost"
                        onClick={() => { setSearch(''); setTypeFilter(''); setTab('all'); }}
                      >
                        Limpiar filtros
                      </Button>
                    )}
                  </div>

                  {filtered.length === 0 ? (
                    <EmptyState
                      icon={CalendarDays}
                      title={hasFilters ? 'Sin resultados con estos filtros' : `Sin obligaciones para ${year}`}
                      description={hasFilters
                        ? 'Prueba con otro estado, tipo o término de búsqueda.'
                        : 'No hay obligaciones registradas para este año. Puedes crear una obligación personalizada.'}
                      action={canWrite ? (
                        <Button variant="primary" size="sm" icon={Plus} onClick={openCreate}>
                          Nueva obligación
                        </Button>
                      ) : undefined}
                    />
                  ) : (
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Obligación</th>
                            <th>Tipo</th>
                            <th>Período</th>
                            <th>Vencimiento</th>
                            <th>Estado</th>
                            <th className="num">Monto</th>
                            <th className="actions-cell">Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filtered.map((o) => {
                            const type = taxObligationType(o.type);
                            const st = taxObligationStatus(o.status);
                            const overdueTone = o._overdue ? { label: 'Vencida', tone: 'danger' } : st;
                            const dueSub = (() => {
                              if (o.status === 'paid' && o.paidAt) return `Pagada el ${formatDate(o.paidAt)}`;
                              if (o.status === 'filed' && o.filedAt) return `Presentada el ${formatDate(o.filedAt)}`;
                              if (o.status === 'not_applicable') return 'No aplica para la empresa';
                              if (o._diff === null) return '';
                              if (o._diff < 0) return `Vencida hace ${plural(Math.abs(o._diff), 'día', 'días')}`;
                              if (o._diff === 0) return 'Vence hoy';
                              return `En ${plural(o._diff, 'día', 'días')}`;
                            })();
                            const dueSubClass = o._overdue
                              ? 'sub strong'
                              : (o.status === 'pending' && o._diff !== null && o._diff <= 7 ? 'sub strong' : 'sub');
                            const dueSubColor = o._overdue
                              ? 'var(--danger)'
                              : (o.status === 'pending' && o._diff !== null && o._diff <= 7 ? 'var(--warning)' : undefined);

                            return (
                              <tr key={o._id}>
                                <td>
                                  <div className="strong">{o.title}</div>
                                  <div className="sub" style={{ maxWidth: 380 }}>
                                    {o.formNumber ? `Form. ${o.formNumber} · ` : ''}
                                    {o.custom ? 'Personalizada' : 'Automática'}
                                    {o.description ? ` · ${o.description}` : ''}
                                  </div>
                                </td>
                                <td><Badge tone={type.tone}>{type.label}</Badge></td>
                                <td>
                                  <span className="strong" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                    {o.period || '—'}
                                  </span>
                                </td>
                                <td>
                                  <span className="strong" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                    {formatDate(o.dueDate)}
                                  </span>
                                  {dueSub && (
                                    <span className={dueSubClass} style={{ color: dueSubColor }}>{dueSub}</span>
                                  )}
                                </td>
                                <td>
                                  <Badge tone={overdueTone.tone}>{overdueTone.label}</Badge>
                                </td>
                                <td className="num strong">
                                  {o.amount !== undefined && o.amount !== null ? money(o.amount) : '—'}
                                </td>
                                <td className="actions-cell">
                                  <div className="row gap-4" style={{ justifyContent: 'flex-end' }}>
                                    {canWrite && o.status !== 'paid' && o.status !== 'not_applicable' && (
                                      <IconButton
                                        icon={CheckCircle2}
                                        label="Marcar como pagada"
                                        onClick={() => markPaid(o)}
                                        disabled={rowBusy === o._id}
                                      />
                                    )}
                                    <IconButton
                                      icon={canWrite ? Pencil : Eye}
                                      label={canWrite ? 'Gestionar obligación' : 'Ver detalle'}
                                      onClick={() => openManage(o)}
                                    />
                                    {canWrite && o.custom && (
                                      <IconButton
                                        icon={Trash2}
                                        label="Eliminar obligación personalizada"
                                        onClick={() => setDeleting(o)}
                                      />
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="row between wrap" style={{ marginTop: 12, gap: 8 }}>
                    <span className="xsmall muted">
                      Mostrando {plural(filtered.length, 'obligación', 'obligaciones')} de {counts.all} en {year}
                    </span>
                    {year !== currentYear && (
                      <Button variant="ghost" size="sm" onClick={() => setYear(currentYear)}>
                        Volver a {currentYear}
                      </Button>
                    )}
                  </div>
                </CardBody>
              </Card>
            </>
          )}
        </>
      )}

      <ObligationModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={() => load(true)}
        obligation={editing}
        readOnly={!canWrite}
      />

      <ConfirmModal
        open={Boolean(deleting)}
        onClose={() => !deleteBusy && setDeleting(null)}
        onConfirm={confirmDelete}
        title="¿Eliminar obligación personalizada?"
        message={deleting
          ? `Se eliminará "${deleting.title}". Las obligaciones automáticas no se ven afectadas.`
          : ''}
        confirmLabel="Eliminar"
        loading={deleteBusy}
      />
    </>
  );
}
