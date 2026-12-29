import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Ban, BookOpen, CheckCircle2, Eye, Pencil, Plus, RefreshCw,
  Scale, Trash2, Wallet,
} from 'lucide-react';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, Checkbox, ConfirmModal, EmptyState, Field,
  Input, Loading, Modal, PageHeader, Pagination, Select, Spinner, StatCard, Tabs,
  Textarea,
} from '../components/ui';
import { InfoGrid, SearchableSelect, newLineKey } from '../components/shared';
import { dateInput, formatDate, formatDateTime, money, number as fmtNumber, plural } from '../lib/format';

const STATUS = {
  draft: { label: 'Borrador', tone: 'neutral' },
  posted: { label: 'Contabilizado', tone: 'success' },
  voided: { label: 'Anulado', tone: 'danger' },
};

const SOURCE_TYPES = [
  { value: 'manual', label: 'Manual' },
  { value: 'adjustment', label: 'Ajuste' },
  { value: 'opening', label: 'Asiento de apertura' },
  { value: 'closing', label: 'Asiento de cierre' },
  { value: 'invoice_sale', label: 'Factura de venta' },
  { value: 'invoice_purchase', label: 'Factura de compra' },
  { value: 'credit_note', label: 'Nota de crédito' },
  { value: 'debit_note', label: 'Nota de débito' },
  { value: 'retention', label: 'Retención' },
  { value: 'remission_guide', label: 'Guía de remisión' },
  { value: 'depreciation', label: 'Depreciación' },
  { value: 'payroll', label: 'Nómina / planilla' },
];

const sourceLabel = (v) => SOURCE_TYPES.find((s) => s.value === v)?.label || v || '—';

const yearStart = () => `${new Date().getFullYear()}-01-01`;

const emptyLine = () => ({ _key: newLineKey(), account: '', debit: '', credit: '', memo: '' });

function lineTotals(lines) {
  const debit = Number(lines.reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2));
  const credit = Number(lines.reduce((s, l) => s + (Number(l.credit) || 0), 0).toFixed(2));
  return { debit, credit, diff: Number((debit - credit).toFixed(2)), balanced: Math.abs(debit - credit) < 0.01 && debit > 0 };
}

function EntryFormModal({ open, onClose, entry, accounts, onSaved }) {
  const toast = useToast();
  const editing = Boolean(entry?._id);
  const [form, setForm] = useState({
    date: dateInput(new Date()),
    description: '',
    reference: '',
    notes: '',
    sourceType: 'manual',
    isAdjustment: false,
    attachmentUrl: '',
    lines: [emptyLine(), emptyLine()],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    if (entry?._id) {
      setForm({
        date: dateInput(entry.date),
        description: entry.description || '',
        reference: entry.reference || '',
        notes: entry.notes || '',
        sourceType: entry.sourceType || 'manual',
        isAdjustment: Boolean(entry.isAdjustment),
        attachmentUrl: entry.attachmentUrl || '',
        lines: (entry.lines || []).map((l) => ({
          _key: newLineKey(),
          account: String(l.account?._id || l.account || ''),
          debit: Number(l.debit) ? String(l.debit) : '',
          credit: Number(l.credit) ? String(l.credit) : '',
          memo: l.memo || '',
        })),
      });
    } else {
      setForm({
        date: dateInput(new Date()),
        description: '',
        reference: '',
        notes: '',
        sourceType: 'manual',
        isAdjustment: false,
        attachmentUrl: '',
        lines: [emptyLine(), emptyLine()],
      });
    }
    setError('');
  }, [open, entry]);

  const accountOptions = useMemo(
    () =>
      (accounts || []).map((a) => ({
        value: a._id,
        label: `${a.code} · ${a.name}`,
        sublabel: a.active === false ? 'Cuenta inactiva' : undefined,
        search: `${a.code} ${a.name}`,
      })),
    [accounts]
  );

  const totals = useMemo(() => lineTotals(form.lines), [form.lines]);

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }));

  const updateLine = (key, patch) =>
    setForm((p) => ({ ...p, lines: p.lines.map((l) => (l._key === key ? { ...l, ...patch } : l)) }));

  const setSide = (line, side, raw) => {
    const clean = raw === '' ? '' : String(Math.max(0, Number(raw) || 0));
    if (side === 'debit') {
      updateLine(line._key, { debit: clean, credit: clean && Number(clean) > 0 ? '' : line.credit });
    } else {
      updateLine(line._key, { credit: clean, debit: clean && Number(clean) > 0 ? '' : line.debit });
    }
  };

  const addLine = () => setForm((p) => ({ ...p, lines: [...p.lines, emptyLine()] }));
  const removeLine = (key) =>
    setForm((p) => (p.lines.length <= 2 ? p : { ...p, lines: p.lines.filter((l) => l._key !== key) }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.date) {
      setError('Selecciona la fecha del asiento.');
      return;
    }
    if (form.description.trim().length < 3) {
      setError('La descripción debe tener al menos 3 caracteres.');
      return;
    }
    if (form.lines.length < 2) {
      setError('Un asiento requiere al menos dos líneas (partida doble).');
      return;
    }
    const payloadLines = [];
    for (let i = 0; i < form.lines.length; i += 1) {
      const l = form.lines[i];
      if (!l.account) {
        setError(`Selecciona una cuenta en la línea ${i + 1}.`);
        return;
      }
      const d = Number(l.debit) || 0;
      const c = Number(l.credit) || 0;
      if (d <= 0 && c <= 0) {
        setError(`La línea ${i + 1} debe tener un débito o un crédito mayor a cero.`);
        return;
      }
      if (d > 0 && c > 0) {
        setError(`La línea ${i + 1} no puede tener débito y crédito al mismo tiempo.`);
        return;
      }
      payloadLines.push({
        account: l.account,
        debit: Number(d.toFixed(2)),
        credit: Number(c.toFixed(2)),
        memo: l.memo.trim() || undefined,
      });
    }
    if (!totals.balanced) {
      setError(`El asiento no está balanceado: débitos ${money(totals.debit)} ≠ créditos ${money(totals.credit)}.`);
      return;
    }

    const payload = {
      date: form.date,
      description: form.description.trim(),
      reference: form.reference.trim() || undefined,
      notes: form.notes.trim() || undefined,
      lines: payloadLines,
      isAdjustment: form.isAdjustment,
      attachmentUrl: form.attachmentUrl.trim() || undefined,
    };
    if (!editing) payload.sourceType = form.sourceType;

    setSaving(true);
    try {
      if (editing) await api.put(`/journal/${entry._id}`, payload);
      else await api.post('/journal', payload);
      toast.success(editing ? 'Asiento actualizado.' : 'Asiento creado y contabilizado.');
      onSaved?.();
      onClose?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title={editing ? `Editar borrador ${entry?.number || ''}` : 'Nuevo asiento contable'}
      subtitle="Registra una transacción aplicando partida doble: el total de débitos debe ser igual al total de créditos."
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="journal-form" loading={saving}>
            {editing ? 'Guardar borrador' : 'Crear asiento contabilizado'}
          </Button>
        </>
      }
    >
      <form id="journal-form" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

        <div className="form-grid">
          <Field
            label="Fecha contable"
            required
            hint="Fecha en que se registra el asiento en los libros. Debe estar entre 10 años atrás y un mes adelante de la fecha actual."
          >
            <Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
          </Field>
          <Field
            label="Tipo de origen"
            required
            hint={
              editing
                ? 'El tipo de origen no se modifica al editar un borrador.'
                : 'Clasifica el asiento para filtrar y auditar. Usa «Manual» para ajustes generales o «Ajuste» si corrige saldos.'
            }
          >
            <Select value={form.sourceType} onChange={(e) => set('sourceType', e.target.value)} disabled={editing}>
              {SOURCE_TYPES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          </Field>
          <Field
            label="Descripción"
            required
            hint="Explica brevemente la operación. Aparecerá en el libro diario, mayor y estados financieros."
            className="span-2"
          >
            <Input
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Ej. Pago de arriendo de oficina correspondiente a enero"
              maxLength={500}
            />
          </Field>
          <Field
            label="Referencia"
            optional
            hint="Número de comprobante, factura o documento que respalda el asiento (máx. 100 caracteres)."
          >
            <Input value={form.reference} onChange={(e) => set('reference', e.target.value)} placeholder="Ej. FAC-001-001-000000123" maxLength={100} />
          </Field>
          <Field
            label="Documento soporte (URL)"
            optional
            hint="Enlace a la imagen o PDF del documento de respaldo (opcional)."
          >
            <Input value={form.attachmentUrl} onChange={(e) => set('attachmentUrl', e.target.value)} placeholder="https://…" maxLength={500} />
          </Field>
          <Field
            label="Notas internas"
            optional
            hint="Observaciones para el equipo contable (no se imprimen en reportes)."
            className="span-2"
          >
            <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={2000} />
          </Field>
          <div className="field span-2" style={{ justifyContent: 'flex-end' }}>
            <Checkbox
              label="Marcar como asiento de ajuste"
              description="Úsalo para asientos de ajuste (depreciaciones, provisiones, reclasificaciones) que no provienen de un comprobante."
              checked={form.isAdjustment}
              onChange={(v) => set('isAdjustment', v)}
            />
          </div>
        </div>

        <div className="divider" />
        <div className="row between" style={{ alignItems: 'center', marginBottom: 10 }}>
          <div>
            <div className="form-section-title" style={{ marginBottom: 2 }}>Líneas del asiento</div>
            <div className="small muted">Cada línea afecta una cuenta imputable con débito o crédito. No se permite ambos en la misma línea.</div>
          </div>
          <Badge tone={totals.balanced ? 'success' : totals.debit === totals.credit && totals.debit > 0 ? 'success' : 'warning'}>
            {totals.balanced ? 'Asiento cuadrado' : `Diferencia: ${money(totals.diff)}`}
          </Badge>
        </div>

        <div className="item-editor-scroll">
          <table className="table item-editor-table">
            <thead>
              <tr>
                <th style={{ minWidth: 260 }}>Cuenta contable</th>
                <th style={{ minWidth: 170 }}>Detalle / memo</th>
                <th style={{ minWidth: 115 }}>Débito</th>
                <th style={{ minWidth: 115 }}>Crédito</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {form.lines.map((l, idx) => (
                <tr key={l._key}>
                  <td>
                    <SearchableSelect
                      value={l.account}
                      onChange={(v) => updateLine(l._key, { account: v })}
                      options={accountOptions}
                      placeholder={`Cuenta de la línea ${idx + 1}`}
                      ariaLabel={`Cuenta de la línea ${idx + 1}`}
                      emptyText="Sin cuentas imputables"
                    />
                  </td>
                  <td>
                    <Input
                      value={l.memo}
                      onChange={(e) => updateLine(l._key, { memo: e.target.value })}
                      placeholder="Detalle opcional"
                      maxLength={300}
                    />
                  </td>
                  <td>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={l.debit}
                      onChange={(e) => setSide(l, 'debit', e.target.value)}
                      placeholder="0.00"
                      aria-label={`Débito línea ${idx + 1}`}
                    />
                  </td>
                  <td>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={l.credit}
                      onChange={(e) => setSide(l, 'credit', e.target.value)}
                      placeholder="0.00"
                      aria-label={`Crédito línea ${idx + 1}`}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      onClick={() => removeLine(l._key)}
                      disabled={form.lines.length <= 2}
                      title="Quitar línea"
                      aria-label="Quitar línea"
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="row between mt-8" style={{ gap: 12, flexWrap: 'wrap' }}>
          <Button variant="secondary" size="sm" icon={Plus} onClick={addLine}>Agregar línea</Button>
          <div className="summary-box" style={{ minWidth: 300 }}>
            <div className="summary-row">
              <span>Total débitos</span>
              <strong>{money(totals.debit)}</strong>
            </div>
            <div className="summary-row">
              <span>Total créditos</span>
              <strong>{money(totals.credit)}</strong>
            </div>
            <div className="summary-row total">
              <span>{totals.debit === totals.credit ? 'Cuadrado' : 'Diferencia'}</span>
              <strong style={{ color: totals.debit === totals.credit ? 'var(--success)' : 'var(--danger)' }}>
                {money(totals.diff)}
              </strong>
            </div>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function EntryDetailModal({ entryId, onClose, onAction }) {
  const [entry, setEntry] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { canWrite, canManage } = useCompany();

  useEffect(() => {
    if (!entryId) {
      setEntry(null);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setError('');
    api
      .get(`/journal/${entryId}`)
      .then(({ data }) => { if (alive) setEntry(data); })
      .catch((err) => { if (alive) setError(errorMessage(err)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [entryId]);

  return (
    <Modal
      open={Boolean(entryId)}
      onClose={onClose}
      title={entry ? `Asiento ${entry.number}` : 'Detalle del asiento'}
      subtitle={entry ? `${formatDate(entry.date)} · ${sourceLabel(entry.sourceType)}` : 'Cargando información…'}
      size="lg"
      footer={
        entry ? (
          <>
            <Button variant="secondary" onClick={onClose}>Cerrar</Button>
            {entry.status === 'draft' && canWrite && (
              <Button variant="primary" icon={CheckCircle2} onClick={() => onAction('post', entry)}>
                Contabilizar
              </Button>
            )}
            {entry.status === 'draft' && canManage && (
              <Button variant="danger" icon={Trash2} onClick={() => onAction('delete', entry)}>
                Eliminar borrador
              </Button>
            )}
            {entry.status === 'posted' && canManage && (
              <Button variant="danger" icon={Ban} onClick={() => onAction('void', entry)}>
                Anular con reversión
              </Button>
            )}
          </>
        ) : <Button variant="secondary" onClick={onClose}>Cerrar</Button>
      }
    >
      {loading ? (
        <Loading label="Cargando asiento…" />
      ) : error ? (
        <Alert tone="danger">{error}</Alert>
      ) : entry && (
        <>
          <div className="row gap-8 mb-12" style={{ flexWrap: 'wrap' }}>
            <Badge tone={STATUS[entry.status]?.tone || 'neutral'}>{STATUS[entry.status]?.label || entry.status}</Badge>
            {entry.isAdjustment && <Badge tone="purple">Ajuste</Badge>}
            {entry.autoGenerated && <Badge tone="info">Generado automáticamente</Badge>}
            {entry.reversalOf && <Badge tone="warning">Reversión de {entry.reversalOf.number || 'asiento'}</Badge>}
            {entry.reversedBy && <Badge tone="danger">Reversado por {entry.reversedBy.number || 'asiento'}</Badge>}
          </div>

          <InfoGrid
            items={[
              { label: 'Número', value: entry.number },
              { label: 'Fecha', value: formatDate(entry.date) },
              { label: 'Origen', value: sourceLabel(entry.sourceType) },
              { label: 'Referencia', value: entry.reference || '—' },
              { label: 'Total débitos', value: money(entry.totalDebit) },
              { label: 'Total créditos', value: money(entry.totalCredit) },
              { label: 'Creado', value: formatDateTime(entry.createdAt) },
              { label: 'Contabilizado', value: formatDateTime(entry.postedAt) },
            ]}
          />

          <div className="form-section-title" style={{ marginTop: 16 }}>Descripción</div>
          <p style={{ margin: '0 0 12px', lineHeight: 1.55 }}>{entry.description}</p>
          {entry.notes && (
            <>
              <div className="form-section-title">Notas internas</div>
              <p className="small muted" style={{ margin: '0 0 12px', whiteSpace: 'pre-wrap' }}>{entry.notes}</p>
            </>
          )}
          {entry.voidReason && (
            <Alert tone="danger" title="Motivo de anulación" style={{ marginBottom: 12 }}>
              {entry.voidReason}
            </Alert>
          )}
          {entry.attachmentUrl && (
            <div className="small mb-12">
              <a href={entry.attachmentUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
                Ver documento soporte
              </a>
            </div>
          )}

          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Cuenta</th>
                  <th>Memo</th>
                  <th className="num">Débito</th>
                  <th className="num">Crédito</th>
                </tr>
              </thead>
              <tbody>
                {(entry.lines || []).map((l, idx) => (
                  <tr key={`${l.accountCode}-${idx}`}>
                    <td className="mono small">{l.accountCode}</td>
                    <td>{l.accountName}</td>
                    <td className="small muted">{l.memo || '—'}</td>
                    <td className="num">{money(l.debit)}</td>
                    <td className="num">{money(l.credit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="strong">Totales</td>
                  <td className="num strong">{money(entry.totalDebit)}</td>
                  <td className="num strong">{money(entry.totalCredit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

function LedgerModal({ account, from, to, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [account?._id]);

  useEffect(() => {
    if (!account?._id) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    api
      .get(`/journal/ledger/${account._id}`, { params: cleanParams({ from, to, page, limit: 50 }) })
      .then(({ data: res }) => { if (alive) setData(res); })
      .catch((err) => { if (alive) setError(errorMessage(err)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [account?._id, from, to, page]);

  return (
    <Modal
      open={Boolean(account)}
      onClose={onClose}
      title={account ? `Libro mayor · ${account.code} ${account.name}` : 'Libro mayor'}
      subtitle={`Movimientos contabilizados del período ${formatDate(from)} al ${formatDate(to)}.`}
      size="xl"
      footer={<Button variant="secondary" onClick={onClose}>Cerrar</Button>}
    >
      {loading ? (
        <Loading label="Cargando libro mayor…" />
      ) : error ? (
        <Alert tone="danger">{error}</Alert>
      ) : data && (
        <>
          <div className="stat-grid" style={{ marginBottom: 14 }}>
            <StatCard label="Débitos" value={money(data.totals?.debit || 0)} icon={Wallet} tone="blue" />
            <StatCard label="Créditos" value={money(data.totals?.credit || 0)} icon={Wallet} tone="orange" />
            <StatCard
              label={`Saldo ${data.account?.nature === 'debit' ? 'deudor' : 'acreedor'}`}
              value={money(data.totals?.balance || 0)}
              icon={BookOpen}
              tone="green"
              meta={plural(data.pagination?.total, 'movimiento', 'movimientos')}
            />
          </div>
          {data.movements?.length === 0 ? (
            <EmptyState icon={BookOpen} title="Sin movimientos" description="Esta cuenta no tiene movimientos contabilizados en el período." />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Asiento</th>
                      <th>Fecha</th>
                      <th>Descripción</th>
                      <th className="num">Débito</th>
                      <th className="num">Crédito</th>
                      <th className="num">Saldo corrido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.movements.map((m, idx) => (
                      <tr key={`${m.number}-${idx}`}>
                        <td className="mono small">{m.number}</td>
                        <td>{formatDate(m.date)}</td>
                        <td>
                          <span className="strong" style={{ fontWeight: 550 }}>{m.description}</span>
                          {m.memo && <span className="sub">{m.memo}</span>}
                        </td>
                        <td className="num">{money(m.debit || 0)}</td>
                        <td className="num">{money(m.credit || 0)}</td>
                        <td className="num strong">{money(m.runningBalance || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.pagination?.pages > 1 && (
                <Pagination
                  page={data.pagination.page}
                  pages={data.pagination.pages}
                  total={data.pagination.total}
                  limit={data.pagination.limit}
                  onChange={setPage}
                />
              )}
            </>
          )}
        </>
      )}
    </Modal>
  );
}

function VoidModal({ target, onClose, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (target) {
      setReason('');
      setError('');
    }
  }, [target]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (reason.trim().length < 3) {
      setError('Indica un motivo de al menos 3 caracteres para auditar la anulación.');
      return;
    }
    setSaving(true);
    try {
      await api.post(`/journal/${target._id}/void`, { reason: reason.trim() });
      toast.success('Asiento anulado y asiento de reversión creado.');
      onDone?.();
      onClose?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      onClose={saving ? undefined : onClose}
      title={`Anular asiento ${target?.number || ''}`}
      subtitle="La anulación no borra el asiento: cambia su estado a anulado y crea automáticamente un asiento de reversión con los débitos y créditos invertidos."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="danger" type="submit" form="void-journal-form" loading={saving}>Anular con reversión</Button>
        </>
      }
    >
      <form id="void-journal-form" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 12 }}>{error}</Alert>}
        <Alert tone="warning" style={{ marginBottom: 12 }}>
          Esta acción es irreversible y dejará trazabilidad en el libro diario. Si solo necesitas corregir un dato, verifica que no exista otra forma antes de anular.
        </Alert>
        <Field
          label="Motivo de anulación"
          required
          hint="Explica por qué se anula el asiento (mínimo 3 caracteres). Se guardará en el asiento original y en la reversión."
        >
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Ej. Asiento duplicado; se registró nuevamente con la fecha correcta."
          />
        </Field>
      </form>
    </Modal>
  );
}

export default function Journal() {
  const { activeCompany, canWrite, canManage } = useCompany();
  const toast = useToast();

  const [tab, setTab] = useState('entries');
  const [accounts, setAccounts] = useState([]);

  const [filters, setFilters] = useState({
    from: yearStart(),
    to: dateInput(new Date()),
    status: '',
    sourceType: '',
    includeVoided: false,
  });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [voidTarget, setVoidTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [busyId, setBusyId] = useState('');
  const [deleting, setDeleting] = useState(false);

  const [balanceRange, setBalanceRange] = useState({ from: yearStart(), to: dateInput(new Date()) });
  const [balance, setBalance] = useState(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceError, setBalanceError] = useState('');
  const [ledgerAccount, setLedgerAccount] = useState(null);

  useEffect(() => {
    if (!activeCompany?._id) return;
    api
      .get('/accounts', { params: { isPostable: 'true' } })
      .then(({ data }) => setAccounts(Array.isArray(data) ? data : []))
      .catch(() => setAccounts([]));
  }, [activeCompany?._id]);

  const load = useCallback(async () => {
    if (!activeCompany?._id) return;
    if (filters.from && filters.to && filters.from > filters.to) {
      setError('La fecha "desde" debe ser anterior o igual a la fecha "hasta".');
      setRows([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/journal', {
        params: cleanParams({
          from: filters.from,
          to: filters.to,
          status: filters.status,
          sourceType: filters.sourceType,
          includeVoided: filters.includeVoided ? 'true' : '',
          page,
          limit,
        }),
      });
      setRows(data?.data || []);
      setTotal(data?.total || 0);
      setPages(data?.pages || 1);
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
      setTotal(0);
      setPages(1);
    } finally {
      setLoading(false);
    }
  }, [activeCompany?._id, filters, page, limit]);

  useEffect(() => { load(); }, [load]);

  const loadBalance = useCallback(async () => {
    if (!activeCompany?._id) return;
    if (balanceRange.from && balanceRange.to && balanceRange.from > balanceRange.to) {
      setBalanceError('La fecha "desde" debe ser anterior o igual a la fecha "hasta".');
      return;
    }
    setBalanceLoading(true);
    setBalanceError('');
    try {
      const { data } = await api.get('/journal/trial-balance', {
        params: cleanParams({ from: balanceRange.from, to: balanceRange.to }),
      });
      setBalance(data);
    } catch (err) {
      setBalanceError(errorMessage(err));
      setBalance(null);
    } finally {
      setBalanceLoading(false);
    }
  }, [activeCompany?._id, balanceRange.from, balanceRange.to]);

  useEffect(() => {
    if (tab === 'balance') loadBalance();
  }, [tab, loadBalance]);

  const setFilter = (key, value) => {
    setFilters((p) => ({ ...p, [key]: value }));
    setPage(1);
  };

  const openCreate = () => { setEditing(null); setFormOpen(true); };

  const openEdit = async (entry) => {
    try {
      const { data } = await api.get(`/journal/${entry._id}`);
      setEditing(data);
      setFormOpen(true);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const postEntry = async (entry) => {
    setBusyId(entry._id);
    try {
      await api.post(`/journal/${entry._id}/post`);
      toast.success(`Asiento ${entry.number} contabilizado.`);
      setDetailId(null);
      await load();
      if (tab === 'balance') loadBalance();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId('');
    }
  };

  const doDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/journal/${deleteTarget._id}`);
      toast.success('Borrador eliminado.');
      setDeleteTarget(null);
      setDetailId(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleDetailAction = (action, entry) => {
    if (action === 'post') postEntry(entry);
    if (action === 'delete') setDeleteTarget(entry);
    if (action === 'void') {
      setDetailId(null);
      setVoidTarget(entry);
    }
  };

  const afterChange = () => {
    load();
    if (tab === 'balance') loadBalance();
  };

  return (
    <>
      <PageHeader
        title="Asientos contables"
        subtitle="Libro diario, balance de comprobación y libro mayor. Cada asiento respeta la partida doble y alimenta los estados financieros."
        actions={
          <>
            <Button
              variant="secondary"
              icon={RefreshCw}
              onClick={() => { load(); if (tab === 'balance') loadBalance(); }}
              loading={loading}
            >
              Actualizar
            </Button>
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={openCreate}>Nuevo asiento</Button>
            )}
          </>
        }
      />

      <Alert tone="info" style={{ marginBottom: 14 }}>
        Los asientos creados desde esta pantalla se guardan <strong>contabilizados</strong> y afectan de inmediato los reportes. Un asiento contabilizado no se edita ni se elimina: debe anularse con reversión (solo administradores), lo que genera un asiento espejo.
      </Alert>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'entries', label: 'Libro diario', icon: BookOpen },
          { value: 'balance', label: 'Balance de comprobación', icon: Scale },
        ]}
      />

      {tab === 'entries' && (
        <>
          <Card style={{ marginBottom: 14 }}>
            <CardBody>
              <div className="toolbar" style={{ marginBottom: 0 }}>
                <div>
                  <div className="xsmall muted" style={{ marginBottom: 3 }}>Desde</div>
                  <Input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} style={{ width: 150 }} />
                </div>
                <div>
                  <div className="xsmall muted" style={{ marginBottom: 3 }}>Hasta</div>
                  <Input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} style={{ width: 150 }} />
                </div>
                <div>
                  <div className="xsmall muted" style={{ marginBottom: 3 }}>Estado</div>
                  <Select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
                    <option value="">Todos</option>
                    <option value="posted">Contabilizados</option>
                    <option value="draft">Borradores</option>
                    <option value="voided">Anulados</option>
                  </Select>
                </div>
                <div>
                  <div className="xsmall muted" style={{ marginBottom: 3 }}>Origen</div>
                  <Select value={filters.sourceType} onChange={(e) => setFilter('sourceType', e.target.value)}>
                    <option value="">Todos los orígenes</option>
                    {SOURCE_TYPES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </Select>
                </div>
                <label className="row gap-8 small muted" style={{ cursor: 'pointer', alignSelf: 'flex-end', paddingBottom: 9 }}>
                  <input
                    type="checkbox"
                    checked={filters.includeVoided}
                    onChange={(e) => setFilter('includeVoided', e.target.checked)}
                  />
                  Incluir anulados
                </label>
                {(filters.status || filters.sourceType || filters.includeVoided) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    style={{ alignSelf: 'flex-end' }}
                    onClick={() => {
                      setFilters({ from: yearStart(), to: dateInput(new Date()), status: '', sourceType: '', includeVoided: false });
                      setPage(1);
                    }}
                  >
                    Limpiar filtros
                  </Button>
                )}
              </div>
            </CardBody>
          </Card>

          {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

          <Card>
            {loading ? (
              <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando asientos…</div>
            ) : rows.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No hay asientos en el período"
                description="Ajusta el rango de fechas o los filtros. También puedes crear un asiento manual si necesitas registrar una operación que no proviene de facturas."
                action={canWrite ? <Button variant="primary" icon={Plus} onClick={openCreate}>Crear asiento</Button> : null}
              />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Número</th>
                        <th>Fecha</th>
                        <th>Descripción</th>
                        <th>Origen</th>
                        <th className="num">Débitos</th>
                        <th className="num">Créditos</th>
                        <th>Estado</th>
                        <th style={{ width: 180 }}>Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((entry) => (
                        <tr key={entry._id}>
                          <td className="mono strong">{entry.number}</td>
                          <td>{formatDate(entry.date)}</td>
                          <td>
                            <span className="strong" style={{ fontWeight: 550 }}>{entry.description}</span>
                            {entry.reference && <span className="sub">{entry.reference}</span>}
                          </td>
                          <td className="small">
                            {sourceLabel(entry.sourceType)}
                            {entry.isAdjustment && <span className="sub">Ajuste</span>}
                          </td>
                          <td className="num">{money(entry.totalDebit)}</td>
                          <td className="num">{money(entry.totalCredit)}</td>
                          <td>
                            <Badge tone={STATUS[entry.status]?.tone || 'neutral'}>
                              {STATUS[entry.status]?.label || entry.status}
                            </Badge>
                          </td>
                          <td>
                            <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                              <button type="button" className="btn btn-ghost btn-icon" title="Ver detalle" aria-label="Ver detalle" onClick={() => setDetailId(entry._id)}>
                                <Eye size={16} />
                              </button>
                              {entry.status === 'draft' && canWrite && (
                                <>
                                  <button type="button" className="btn btn-ghost btn-icon" title="Editar borrador" aria-label="Editar borrador" onClick={() => openEdit(entry)}>
                                    <Pencil size={15} />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-icon"
                                    title="Contabilizar"
                                    aria-label="Contabilizar"
                                    onClick={() => postEntry(entry)}
                                    disabled={busyId === entry._id}
                                  >
                                    <CheckCircle2 size={16} />
                                  </button>
                                </>
                              )}
                              {entry.status === 'posted' && canManage && (
                                <button type="button" className="btn btn-ghost btn-icon" title="Anular con reversión" aria-label="Anular con reversión" onClick={() => setVoidTarget(entry)}>
                                  <Ban size={16} />
                                </button>
                              )}
                              {entry.status === 'draft' && canManage && (
                                <button type="button" className="btn btn-ghost btn-icon" title="Eliminar borrador" aria-label="Eliminar borrador" onClick={() => setDeleteTarget(entry)}>
                                  <Trash2 size={15} />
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
        </>
      )}

      {tab === 'balance' && (
        <>
          <Alert tone="info" style={{ marginBottom: 14 }}>
            El balance de comprobación suma débitos y créditos de todos los asientos contabilizados del período. Un balance cuadrado indica que los débitos igualan a los créditos (no reemplaza la revisión de saldos por cuenta).
          </Alert>

          <Card style={{ marginBottom: 14 }}>
            <CardBody>
              <div className="toolbar" style={{ marginBottom: 0 }}>
                <Field label="Desde" hint="Fecha inicial del balance." style={{ margin: 0 }}>
                  <Input type="date" value={balanceRange.from} onChange={(e) => setBalanceRange((p) => ({ ...p, from: e.target.value }))} />
                </Field>
                <Field label="Hasta" hint="Fecha final del balance." style={{ margin: 0 }}>
                  <Input type="date" value={balanceRange.to} onChange={(e) => setBalanceRange((p) => ({ ...p, to: e.target.value }))} />
                </Field>
                <div style={{ alignSelf: 'flex-end' }}>
                  <Button variant="primary" icon={RefreshCw} onClick={loadBalance} loading={balanceLoading}>Consultar balance</Button>
                </div>
              </div>
            </CardBody>
          </Card>

          {balanceError && <Alert tone="danger" style={{ marginBottom: 14 }}>{balanceError}</Alert>}

          {balanceLoading ? (
            <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Calculando balance…</div>
          ) : balance && (
            <>
              <div className="stat-grid" style={{ marginBottom: 16 }}>
                <StatCard label="Total débitos" value={money(balance.totals?.debit || 0)} icon={Wallet} tone="blue" meta={plural(balance.accounts?.length, 'cuenta con movimiento', 'cuentas con movimiento')} />
                <StatCard label="Total créditos" value={money(balance.totals?.credit || 0)} icon={Wallet} tone="orange" />
                <StatCard
                  label="Diferencia"
                  value={money(Math.abs((balance.totals?.debit || 0) - (balance.totals?.credit || 0)))}
                  icon={Scale}
                  tone={balance.totals?.isBalanced ? 'green' : 'red'}
                  meta={balance.totals?.isBalanced ? 'Balance cuadrado' : 'Revisa asientos descuadrados'}
                />
                <StatCard
                  label="Estado del balance"
                  value={balance.totals?.isBalanced ? 'Cuadrado' : 'Descuadrado'}
                  icon={balance.totals?.isBalanced ? CheckCircle2 : AlertTriangle}
                  tone={balance.totals?.isBalanced ? 'green' : 'red'}
                  meta={`Período ${formatDate(balanceRange.from)} – ${formatDate(balanceRange.to)}`}
                />
              </div>

              <Card>
                {balance.accounts?.length === 0 ? (
                  <EmptyState
                    icon={Scale}
                    title="Sin movimientos contabilizados"
                    description="No hay asientos contabilizados en el período seleccionado. Cambia las fechas o registra asientos."
                  />
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Código</th>
                          <th>Cuenta</th>
                          <th className="num">Débitos</th>
                          <th className="num">Créditos</th>
                          <th className="num">Saldo (D − C)</th>
                          <th style={{ width: 110 }}>Mayor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {balance.accounts.map((row) => (
                          <tr key={row.accountId}>
                            <td className="mono strong">{row.code}</td>
                            <td>{row.name}</td>
                            <td className="num">{money(row.debit)}</td>
                            <td className="num">{money(row.credit)}</td>
                            <td className="num strong" style={{ color: row.balance < 0 ? 'var(--danger)' : undefined }}>{money(row.balance)}</td>
                            <td>
                              <Button
                                variant="secondary"
                                size="sm"
                                icon={BookOpen}
                                onClick={() => setLedgerAccount({ _id: row.accountId, code: row.code, name: row.name })}
                              >
                                Ver
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td colSpan={2} className="strong">Totales</td>
                          <td className="num strong">{money(balance.totals?.debit || 0)}</td>
                          <td className="num strong">{money(balance.totals?.credit || 0)}</td>
                          <td className="num strong">{money((balance.totals?.debit || 0) - (balance.totals?.credit || 0))}</td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </Card>
            </>
          )}
        </>
      )}

      <EntryFormModal
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        entry={editing}
        accounts={accounts}
        onSaved={afterChange}
      />

      <EntryDetailModal
        entryId={detailId}
        onClose={() => setDetailId(null)}
        onAction={handleDetailAction}
      />

      <VoidModal
        target={voidTarget}
        onClose={() => setVoidTarget(null)}
        onDone={afterChange}
      />

      <LedgerModal
        account={ledgerAccount}
        from={balanceRange.from}
        to={balanceRange.to}
        onClose={() => setLedgerAccount(null)}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={doDelete}
        title={deleteTarget ? `¿Eliminar borrador ${deleteTarget.number}?` : '¿Eliminar borrador?'}
        message="El asiento en borrador se eliminará definitivamente. Los asientos contabilizados no se eliminan; deben anularse con reversión."
        confirmLabel="Sí, eliminar"
        loading={deleting}
      />
    </>
  );
}
