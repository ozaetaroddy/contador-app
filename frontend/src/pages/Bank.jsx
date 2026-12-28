import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, CheckCircle2, Clock, Download,
  Eye, FileText, Landmark, Link2, Pencil, Plus, RefreshCw, Search, Sparkles,
  Trash2, Undo2, Unlink, Upload, Wallet, XCircle,
} from 'lucide-react';
import api, { cleanParams, downloadFile, errorMessage, saveBlob } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, Checkbox, ConfirmModal, EmptyState,
  Field, Input, Loading, Modal, PageHeader, Pagination, ProgressBar, Select,
  Spinner, StatCard, Textarea,
} from '../components/ui';
import { InfoGrid, SearchableSelect } from '../components/shared';
import {
  dateInput, formatDate, formatDateTime, money, number as fmtNumber, pickContactName,
  plural, todayISO,
} from '../lib/format';

const SOURCE_LABELS = {
  manual: 'Manual',
  csv: 'Importado CSV',
  ofx: 'Importado OFX',
  api: 'Integración API',
};

const SOURCE_TYPES = ['manual', 'csv', 'ofx', 'api'];

const yearStart = () => `${new Date().getFullYear()}-01-01`;

const EMPTY_MOVEMENT = {
  date: todayISO(),
  type: 'credit',
  amount: '',
  description: '',
  reference: '',
  category: '',
  notes: '',
};

function movementStatus(mov) {
  if (mov.reconciled) return { label: 'Conciliado', tone: 'success' };
  if (mov.partiallyReconciled) return { label: 'Parcial', tone: 'warning' };
  return { label: 'Pendiente', tone: 'neutral' };
}

function MovementFormModal({ open, onClose, movement, onSaved }) {
  const toast = useToast();
  const editing = Boolean(movement?._id);
  const [form, setForm] = useState(EMPTY_MOVEMENT);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editing) {
      setForm({
        date: dateInput(movement.date) || todayISO(),
        type: movement.type === 'debit' ? 'debit' : 'credit',
        amount: movement.amount != null ? String(movement.amount) : '',
        description: movement.description || '',
        reference: movement.reference || '',
        category: movement.category || '',
        notes: movement.notes || '',
      });
    } else {
      setForm({ ...EMPTY_MOVEMENT, date: todayISO() });
    }
  }, [open, movement, editing]);

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const amount = Number(form.amount);
    if (!form.date) {
      setError('Selecciona la fecha del movimiento.');
      return;
    }
    if (!form.description.trim()) {
      setError('Ingresa una descripción para identificar el movimiento.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('El monto debe ser un número mayor a cero.');
      return;
    }
    const payload = {
      date: form.date,
      type: form.type,
      amount: Number(amount.toFixed(2)),
      description: form.description.trim(),
      reference: form.reference.trim() || undefined,
      category: form.category.trim() || undefined,
      notes: form.notes.trim() || undefined,
    };
    setSaving(true);
    try {
      if (editing) await api.put(`/bank/${movement._id}`, payload);
      else await api.post('/bank', payload);
      toast.success(editing ? 'Movimiento actualizado.' : 'Movimiento registrado.');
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
      title={editing ? 'Editar movimiento bancario' : 'Nuevo movimiento bancario'}
      subtitle="Registra manualmente una entrada o salida de dinero de la cuenta bancaria de la empresa. Luego podrás conciliarla con facturas."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="bank-movement-form" loading={saving}>
            {editing ? 'Guardar cambios' : 'Registrar movimiento'}
          </Button>
        </>
      }
    >
      <form id="bank-movement-form" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}
        <div className="form-grid">
          <Field
            label="Fecha"
            required
            hint="Fecha en que se registró el movimiento en el banco (fecha del extracto)."
          >
            <Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
          </Field>
          <Field
            label="Tipo de movimiento"
            required
            hint="«Entrada (crédito)» es dinero que ingresa a la cuenta (depósito, transferencia recibida). «Salida (débito)» es dinero que sale (pago, transferencia enviada)."
          >
            <Select value={form.type} onChange={(e) => set('type', e.target.value)}>
              <option value="credit">Entrada · Crédito (ingreso de dinero)</option>
              <option value="debit">Salida · Débito (egreso de dinero)</option>
            </Select>
          </Field>
          <Field
            label="Monto"
            required
            hint="Valor positivo en dólares. La dirección (entrada o salida) la define el tipo de movimiento. Ej.: 1250.00."
          >
            <Input
              type="number"
              min="0.01"
              step="0.01"
              value={form.amount}
              onChange={(e) => set('amount', e.target.value)}
              placeholder="0.00"
              inputMode="decimal"
            />
          </Field>
          <Field
            label="Referencia"
            optional
            hint="Número de transferencia, cheque o documento del banco (máx. 100 caracteres). Facilita la búsqueda y conciliación."
          >
            <Input
              value={form.reference}
              onChange={(e) => set('reference', e.target.value)}
              placeholder="Ej. TRF-2026-00045"
              maxLength={100}
            />
          </Field>
          <Field
            label="Descripción"
            required
            hint="Detalle breve de la operación. Ej.: «Pago transferencia factura 001-001-000000123» o «Depósito cliente Acme»."
            className="span-2"
          >
            <Input
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Describe el movimiento bancario"
              maxLength={500}
            />
          </Field>
          <Field
            label="Categoría"
            optional
            hint="Clasificación libre para agrupar movimientos (ej. Ventas, Proveedores, Comisiones, Arriendos)."
          >
            <Input
              value={form.category}
              onChange={(e) => set('category', e.target.value)}
              placeholder="Ej. Ventas / Proveedores"
              maxLength={100}
            />
          </Field>
          <Field
            label="Notas internas"
            optional
            hint="Observaciones adicionales para el equipo contable (máx. 1000 caracteres)."
            className="span-2"
          >
            <Textarea
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              rows={2}
              maxLength={1000}
              placeholder="Opcional…"
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

function ImportCsvModal({ open, onClose, onImported, onUndoBatch }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    if (open) {
      setFile(null);
      setError('');
      setResult(null);
      setBusy(false);
      setUndoing(false);
    }
  }, [open]);

  const downloadTemplate = () => {
    const csv = [
      'fecha,descripcion,monto,referencia',
      '15/01/2026,Deposito transferencia cliente,1250.00,TRF-001',
      '16/01/2026,Pago proveedor suministros,-430.50,TRF-002',
    ].join('\r\n');
    saveBlob(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' }), 'plantilla-extracto-bancario.csv');
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!file) {
      setError('Selecciona un archivo CSV con el extracto bancario.');
      return;
    }
    if (!/\.csv$/i.test(file.name)) {
      setError('El archivo debe tener extensión .csv.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('El archivo no puede superar 2 MB.');
      return;
    }
    const formData = new FormData();
    formData.append('file', file);
    setBusy(true);
    try {
      const { data } = await api.post('/bank/import-csv', formData);
      setResult(data);
      toast.success(data?.message || 'Extracto importado.');
      onImported?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (!result?.batchId) return;
    setUndoing(true);
    try {
      await onUndoBatch(result.batchId);
      setResult(null);
      onClose?.();
    } catch {
      /* el error ya se notifica desde el padre */
    } finally {
      setUndoing(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy || undoing ? undefined : onClose}
      title="Importar extracto bancario (CSV)"
      subtitle="Carga el estado de cuenta del banco en formato CSV. Cada fila se convierte en un movimiento bancario listo para conciliar."
      size="lg"
      footer={
        result ? (
          <>
            {result.batchId && (
              <Button variant="danger" icon={Undo2} onClick={undo} loading={undoing}>
                Deshacer esta importación
              </Button>
            )}
            <Button variant="secondary" onClick={onClose} disabled={undoing}>Cerrar</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button variant="primary" type="submit" form="bank-import-form" icon={Upload} loading={busy}>
              Importar movimientos
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div>
          <Alert tone={result.errorCount > 0 ? 'warning' : 'success'} title="Importación completada" style={{ marginBottom: 14 }}>
            {result.message}
            {result.errorCount > 0 ? ` · ${plural(result.errorCount, 'fila con errores no se importó', 'filas con errores no se importaron')}.` : ' · Todas las filas fueron válidas.'}
          </Alert>
          {Array.isArray(result.errors) && result.errors.length > 0 && (
            <Card>
              <div className="card-header bordered">
                <div>
                  <h2 className="card-title">Filas con errores</h2>
                  <p className="card-subtitle">Corrige estas filas en tu CSV y vuelve a importarlas si lo necesitas.</p>
                </div>
              </div>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Fila</th><th>Motivo</th></tr>
                  </thead>
                  <tbody>
                    {result.errors.map((e, idx) => (
                      <tr key={`${e.row}-${idx}`}>
                        <td className="mono">{e.row}</td>
                        <td>{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {result.batchId && (
            <p className="xsmall muted" style={{ marginTop: 10 }}>
              Lote de importación: <span className="mono">{result.batchId}</span>. Puedes deshacerlo mientras ningún movimiento del lote esté conciliado.
            </p>
          )}
        </div>
      ) : (
        <form id="bank-import-form" onSubmit={submit} noValidate>
          {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}
          <Alert tone="info" title="Formato esperado del CSV" style={{ marginBottom: 14 }}>
            <div className="small" style={{ lineHeight: 1.6 }}>
              Columnas: <strong>fecha, descripción, monto</strong> y opcionalmente <strong>referencia</strong>.
              La primera fila puede ser un encabezado. Fechas válidas: <span className="mono">dd/mm/aaaa</span> o <span className="mono">aaaa-mm-dd</span>.
              Monto <strong>positivo</strong> = entrada (crédito); monto <strong>negativo</strong> = salida (débito).
              Máximo 2 MB.
            </div>
          </Alert>
          <div className="form-grid">
            <Field
              label="Archivo CSV"
              required
              hint="Selecciona el archivo .csv descargado de tu banca en línea o generado según la plantilla."
            >
              <Input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                disabled={busy}
              />
            </Field>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <Button variant="secondary" icon={Download} onClick={downloadTemplate}>
                Descargar plantilla CSV
              </Button>
            </div>
          </div>
          <div className="small muted" style={{ marginTop: 10 }}>
            Ejemplo:
            <pre className="mono" style={{ margin: '6px 0 0', padding: 10, background: 'var(--bg-subtle)', borderRadius: 8, fontSize: 11.5, overflowX: 'auto' }}>
{`fecha,descripcion,monto,referencia
15/01/2026,Deposito transferencia cliente,1250.00,TRF-001
16/01/2026,Pago proveedor suministros,-430.50,TRF-002`}
            </pre>
          </div>
        </form>
      )}
    </Modal>
  );
}

function MatchModal({ movement, onClose, onDone }) {
  const toast = useToast();
  const [suggestions, setSuggestions] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const targetType = movement?.type === 'credit' ? 'sale' : 'purchase';
  const pendingMov = Number(movement?.pendingAmount ?? movement?.amount ?? 0);

  useEffect(() => {
    if (!movement?._id) return undefined;
    let alive = true;
    setLoading(true);
    setLoadError('');
    setSuggestions([]);
    setCandidates([]);
    setInvoiceId('');
    setAmount('');
    setError('');
    const loadAllInvoices = async () => {
      const all = [];
      let page = 1;
      let pages = 1;
      do {
        const { data } = await api.get('/invoices', {
          params: { type: targetType, sriStatus: 'authorized', page, limit: 100 },
        });
        all.push(...(data?.data || []));
        pages = Number(data?.pages || 1);
        page += 1;
      } while (page <= pages && page <= 20);
      return all;
    };
    Promise.all([
      api.post(`/bank/${movement._id}/suggest`).then(({ data }) => data?.suggestions || []).catch(() => []),
      loadAllInvoices().catch(() => []),
    ]).then(([sugg, invs]) => {
      if (!alive) return;
      setSuggestions(Array.isArray(sugg) ? sugg : []);
      setCandidates(Array.isArray(invs) ? invs : []);
    }).finally(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; };
  }, [movement?._id, targetType]);

  const infoById = useMemo(() => {
    const map = new Map();
    candidates.forEach((inv) => {
      const total = Number(inv.total || 0);
      const paid = Number(inv.paidAmount || 0);
      map.set(String(inv._id), {
        _id: inv._id,
        number: inv.number,
        date: inv.date,
        total,
        paid,
        pending: Math.max(0, Number((total - paid).toFixed(2))),
        contactName: pickContactName(inv.contact),
        status: inv.status,
        sriStatus: inv.sriStatus,
      });
    });
    suggestions.forEach((s) => {
      const key = String(s.invoiceId);
      if (!map.has(key)) {
        map.set(key, {
          _id: s.invoiceId,
          number: s.number,
          date: s.date,
          total: Number(s.total || 0),
          paid: Math.max(0, Number((Number(s.total || 0) - Number(s.pendingAmount || 0)).toFixed(2))),
          pending: Number(s.pendingAmount || 0),
          contactName: '—',
          status: s.status,
          sriStatus: s.sriStatus,
        });
      }
    });
    return map;
  }, [candidates, suggestions]);

  const options = useMemo(() => {
    const ids = Array.from(infoById.values())
      .filter((i) => i.pending > 0.01 && (!i.sriStatus || i.sriStatus === 'authorized'))
      .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
    return ids.map((i) => ({
      value: String(i._id),
      label: `${i.number} · ${i.contactName}`,
      sublabel: `${formatDate(i.date)} · Pendiente ${money(i.pending)} de ${money(i.total)}`,
      search: `${i.number} ${i.contactName}`,
    }));
  }, [infoById]);

  const chosen = infoById.get(String(invoiceId)) || null;
  const maxApplicable = chosen ? Math.min(pendingMov, chosen.pending) : pendingMov;

  const selectInvoice = (id) => {
    setInvoiceId(id);
    setError('');
    const inv = infoById.get(String(id));
    if (inv) {
      setAmount(String(Number(Math.min(pendingMov, inv.pending).toFixed(2))));
    } else {
      setAmount('');
    }
  };

  const quickPick = (s) => {
    if (!infoById.has(String(s.invoiceId))) {
      setAmount(String(Number(Math.min(pendingMov, Number(s.pendingAmount || 0)).toFixed(2))));
      toast.info('Esta factura no está en la lista reciente; búscala en el selector o inténtalo de nuevo.');
      return;
    }
    selectInvoice(String(s.invoiceId));
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!invoiceId) {
      setError('Selecciona la factura con la que deseas conciliar el movimiento.');
      return;
    }
    const num = amount === '' ? null : Number(amount);
    if (num !== null && (!Number.isFinite(num) || num <= 0)) {
      setError('El monto a conciliar debe ser mayor a cero.');
      return;
    }
    if (num !== null && num > pendingMov + 0.01) {
      setError(`El monto excede lo pendiente del movimiento (${money(pendingMov)}).`);
      return;
    }
    if (num !== null && chosen && num > chosen.pending + 0.01) {
      setError(`El monto excede lo pendiente de la factura (${money(chosen.pending)}).`);
      return;
    }
    setSaving(true);
    try {
      const body = { invoiceId };
      if (num !== null) body.amount = Number(num.toFixed(2));
      const { data } = await api.post(`/bank/${movement._id}/match`, body);
      toast.success('Movimiento conciliado con la factura. Se registró el pago en la factura.');
      onDone?.(data);
      onClose?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={Boolean(movement)}
      onClose={saving ? undefined : onClose}
      title="Conciliar movimiento con factura"
      subtitle={
        movement
          ? `${movement.type === 'credit' ? 'Entrada' : 'Salida'} de ${money(movement.amount)} · Pendiente por conciliar ${money(pendingMov)}. Solo se muestran facturas de ${movement.type === 'credit' ? 'venta' : 'compra'}.`
          : ''
      }
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="bank-match-form" icon={Link2} loading={saving}>
            Confirmar conciliación
          </Button>
        </>
      }
    >
      {loading ? (
        <Loading label="Buscando facturas candidatas…" />
      ) : (
        <form id="bank-match-form" onSubmit={submit} noValidate>
          {loadError && <Alert tone="danger" style={{ marginBottom: 12 }}>{loadError}</Alert>}
          {error && <Alert tone="danger" style={{ marginBottom: 12 }}>{error}</Alert>}

          {suggestions.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <div className="form-section-title" style={{ marginBottom: 4 }}>Sugerencias automáticas</div>
              <div className="small muted" style={{ marginBottom: 8 }}>
                Facturas con monto y fecha similares al movimiento. Selecciona una para precargar la conciliación.
              </div>
              <div className="col gap-8">
                {suggestions.map((s) => {
                  const isSelected = String(s.invoiceId) === String(invoiceId);
                  return (
                    <button
                      key={s.invoiceId}
                      type="button"
                      className="card"
                      onClick={() => quickPick(s)}
                      style={{
                        textAlign: 'left',
                        padding: '10px 12px',
                        cursor: 'pointer',
                        borderColor: isSelected ? 'var(--accent)' : undefined,
                        background: isSelected ? 'var(--accent-soft)' : undefined,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div className="grow" style={{ minWidth: 180 }}>
                        <div className="strong" style={{ fontSize: 13 }}>{s.number}</div>
                        <div className="xsmall muted">
                          {formatDate(s.date)} · Total {money(s.total)} · Pendiente {money(s.pendingAmount)}
                        </div>
                      </div>
                      <Badge tone={s.score >= 60 ? 'success' : s.score >= 40 ? 'info' : 'neutral'}>
                        Coincidencia {fmtNumber(s.score, 0)}
                      </Badge>
                      <span className="xsmall muted">Dif. {money(s.amountDiff)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="form-grid">
            <Field
              label="Factura"
              required
              hint={`Lista de facturas de ${targetType === 'sale' ? 'venta' : 'compra'} con saldo pendiente. Escribe el número o el nombre del cliente/proveedor para filtrar.`}
              className="span-2"
            >
              <SearchableSelect
                value={invoiceId}
                onChange={selectInvoice}
                options={options}
                placeholder="Buscar factura por número o contacto…"
                emptyText="No hay facturas pendientes que coincidan"
                loading={loading}
                ariaLabel="Factura a conciliar"
              />
            </Field>
            <Field
              label="Monto a conciliar"
              hint={
                chosen
                  ? `Puedes conciliar un valor parcial. Máximo aplicable: ${money(maxApplicable)} (pendiente del movimiento ${money(pendingMov)} y de la factura ${money(chosen.pending)}). Deja vacío para aplicar el máximo posible.`
                  : 'Puedes conciliar un valor parcial. Deja vacío para aplicar el máximo posible entre el movimiento y la factura.'
              }
            >
              <Input
                type="number"
                min="0.01"
                step="0.01"
                max={maxApplicable || undefined}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={chosen ? Number(maxApplicable.toFixed(2)).toString() : 'Máximo posible'}
                disabled={!chosen}
                inputMode="decimal"
              />
            </Field>
          </div>

          {chosen && (
            <div className="summary-box" style={{ marginTop: 14 }}>
              <div className="summary-row">
                <span>Factura seleccionada</span>
                <strong>{chosen.number}</strong>
              </div>
              <div className="summary-row">
                <span>Total factura</span>
                <strong>{money(chosen.total)}</strong>
              </div>
              <div className="summary-row">
                <span>Pagado</span>
                <strong>{money(chosen.paid)}</strong>
              </div>
              <div className="summary-row">
                <span>Pendiente factura</span>
                <strong>{money(chosen.pending)}</strong>
              </div>
              <div className="summary-row total">
                <span>Máximo a conciliar ahora</span>
                <strong>{money(maxApplicable)}</strong>
              </div>
            </div>
          )}

          <Alert tone="info" style={{ marginTop: 14 }}>
            Al conciliar, el monto se registra como pago en la factura (historial de pagos) y el movimiento queda conciliado total o parcialmente. Puedes deshacer la conciliación desde el detalle del movimiento.
          </Alert>
        </form>
      )}
    </Modal>
  );
}

export default function Bank() {
  const { activeCompany, canWrite, canManage } = useCompany();
  const toast = useToast();

  const [filters, setFilters] = useState({
    from: yearStart(),
    to: todayISO(),
    status: '',
    source: '',
    includeDeleted: false,
  });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [matchMovement, setMatchMovement] = useState(null);

  const [detailId, setDetailId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [confirm, setConfirm] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState('');

  const loadSummary = useCallback(async () => {
    if (!activeCompany?._id) return;
    if (filters.from && filters.to && filters.from > filters.to) {
      setSummary(null);
      setSummaryError('');
      return;
    }
    setSummaryLoading(true);
    setSummaryError('');
    try {
      const { data } = await api.get('/bank/summary', {
        params: cleanParams({ from: filters.from, to: filters.to }),
      });
      setSummary(data);
    } catch (err) {
      setSummary(null);
      setSummaryError(errorMessage(err));
    } finally {
      setSummaryLoading(false);
    }
  }, [activeCompany?._id, filters.from, filters.to]);

  const load = useCallback(async () => {
    if (!activeCompany?._id) return;
    if (filters.from && filters.to && filters.from > filters.to) {
      setError('La fecha "desde" debe ser anterior o igual a la fecha "hasta".');
      setRows([]);
      setTotal(0);
      setPages(1);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const params = {
        from: filters.from,
        to: filters.to,
        source: filters.source,
        includeDeleted: filters.includeDeleted ? 'true' : '',
        page,
        limit,
      };
      if (filters.status === 'reconciled') params.reconciled = 'true';
      if (filters.status === 'partial') params.partial = 'true';
      if (filters.status === 'pending') {
        params.reconciled = 'false';
        params.partial = 'false';
      }
      const { data } = await api.get('/bank', { params: cleanParams(params) });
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

  const loadDetail = useCallback(async (id) => {
    if (!id) {
      setDetail(null);
      return;
    }
    setDetailLoading(true);
    try {
      const { data } = await api.get(`/bank/${id}`);
      setDetail(data);
    } catch (err) {
      toast.error(errorMessage(err));
      setDetailId(null);
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadSummary(); }, [loadSummary]);
  useEffect(() => {
    if (detailId) loadDetail(detailId);
  }, [detailId, loadDetail]);

  const refreshAll = useCallback(async (keepDetail = true) => {
    await Promise.all([load(), loadSummary()]);
    if (keepDetail && detailId) await loadDetail(detailId);
  }, [load, loadSummary, detailId, loadDetail]);

  const setFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const openCreate = () => { setEditing(null); setFormOpen(true); };
  const openEdit = (mov) => { setEditing(mov); setFormOpen(true); };

  const openDetail = (id) => {
    setDetailId(id);
    setDetail(null);
  };

  const closeDetail = () => {
    setDetailId(null);
    setDetail(null);
  };

  const handleMatchDone = async () => {
    await refreshAll();
  };

  const doUnmatchAll = async () => {
    const mov = confirm?.movement;
    if (!mov) return;
    setConfirmBusy(true);
    try {
      await api.post(`/bank/${mov._id}/unmatch`);
      toast.success('Conciliación deshecha. Se revirtió el pago en la factura.');
      setConfirm(null);
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const doUnmatchOne = async (mov, invoiceId) => {
    setRowBusy(`${mov._id}-${invoiceId}`);
    try {
      await api.post(`/bank/${mov._id}/unmatch/${invoiceId}`);
      toast.success('Factura desmarcada del movimiento.');
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRowBusy('');
    }
  };

  const doDelete = async () => {
    const mov = confirm?.movement;
    if (!mov) return;
    setConfirmBusy(true);
    try {
      await api.delete(`/bank/${mov._id}`);
      toast.success('Movimiento eliminado.');
      setConfirm(null);
      if (detailId === mov._id) closeDetail();
      await refreshAll(false);
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const undoBatch = async (batchId) => {
    try {
      const { data } = await api.delete(`/bank/batch/${batchId}`);
      toast.success(data?.message || 'Importación deshecha.');
      await refreshAll(false);
    } catch (err) {
      toast.error(errorMessage(err));
      throw err;
    }
  };

  const canEditMov = (mov) =>
    canWrite && mov.source === 'manual' && !(mov.matchedInvoices || []).length;
  const canDeleteMov = (mov) =>
    canManage && !(mov.matchedInvoices || []).length;
  const canMatchMov = (mov) =>
    canWrite && Number(mov.pendingAmount ?? mov.amount ?? 0) > 0.01 && !mov.deletedAt;

  const pct = Number(summary?.percentageReconciled || 0);

  return (
    <>
      <PageHeader
        title="Bancos y conciliación"
        subtitle="Controla los movimientos de la cuenta bancaria, importa extractos CSV y concilia entradas y salidas con facturas de venta y compra."
        actions={
          <>
            <Button
              variant="secondary"
              icon={RefreshCw}
              onClick={() => { load(); loadSummary(); }}
              loading={loading}
            >
              Actualizar
            </Button>
            {canWrite && (
              <>
                <Button variant="secondary" icon={Upload} onClick={() => setImportOpen(true)}>
                  Importar CSV
                </Button>
                <Button variant="primary" icon={Plus} onClick={openCreate}>
                  Nuevo movimiento
                </Button>
              </>
            )}
          </>
        }
      />

      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar" style={{ marginBottom: 0 }}>
            <Field label="Desde" hint="Fecha inicial para el listado y los totales." style={{ margin: 0 }}>
              <Input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} />
            </Field>
            <Field label="Hasta" hint="Fecha final para el listado y los totales." style={{ margin: 0 }}>
              <Input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} />
            </Field>
            <Field label="Estado de conciliación" hint="Filtra por movimientos pendientes, parcialmente conciliados o conciliados por completo." style={{ margin: 0 }}>
              <Select value={filters.status} onChange={(e) => setFilter('status', e.target.value)}>
                <option value="">Todos los estados</option>
                <option value="pending">Pendientes</option>
                <option value="partial">Conciliación parcial</option>
                <option value="reconciled">Conciliados</option>
              </Select>
            </Field>
            <Field label="Origen" hint="Diferencia movimientos creados manualmente de los importados desde CSV u otra fuente." style={{ margin: 0 }}>
              <Select value={filters.source} onChange={(e) => setFilter('source', e.target.value)}>
                <option value="">Todos los orígenes</option>
                {SOURCE_TYPES.map((s) => <option key={s} value={s}>{SOURCE_LABELS[s] || s}</option>)}
              </Select>
            </Field>
            <div style={{ alignSelf: 'flex-end', paddingBottom: 2 }}>
              <Checkbox
                label="Incluir eliminados"
                description="Muestra también movimientos eliminados (solo lectura)."
                checked={filters.includeDeleted}
                onChange={(v) => setFilter('includeDeleted', v)}
              />
            </div>
            {(filters.status || filters.source || filters.includeDeleted) && (
              <Button
                variant="ghost"
                size="sm"
                style={{ alignSelf: 'flex-end', marginBottom: 4 }}
                onClick={() => {
                  setFilters({ from: yearStart(), to: todayISO(), status: '', source: '', includeDeleted: false });
                  setPage(1);
                }}
              >
                Limpiar filtros
              </Button>
            )}
          </div>
        </CardBody>
      </Card>

      {summaryError && (
        <Alert
          tone="warning"
          title="No se pudieron cargar los totales de conciliación"
          style={{ marginBottom: 14 }}
          action={<Button variant="secondary" size="sm" onClick={loadSummary} loading={summaryLoading}>Reintentar</Button>}
        >
          {summaryError}
        </Alert>
      )}

      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <StatCard
          label="Entradas (créditos)"
          value={money(summary?.total?.credits || 0)}
          icon={ArrowDownLeft}
          tone="green"
          meta={plural(summary?.total?.count || 0, 'movimiento registrado', 'movimientos registrados')}
        />
        <StatCard
          label="Salidas (débitos)"
          value={money(summary?.total?.debits || 0)}
          icon={ArrowUpRight}
          tone="orange"
          meta="Pagos y transferencias enviadas"
        />
        <StatCard
          label="Flujo neto"
          value={money(summary?.total?.net || 0)}
          icon={Wallet}
          tone="blue"
          meta="Entradas menos salidas del período"
        />
        <StatCard
          label="Conciliación"
          value={`${fmtNumber(pct, 1)}%`}
          icon={CheckCircle2}
          tone={pct >= 100 ? 'green' : pct > 0 ? 'teal' : 'purple'}
          meta={`${summary?.reconciled?.count || 0} conciliados · ${summary?.partial?.count || 0} parciales · ${summary?.pending?.count || 0} pendientes`}
        />
      </div>

      <Card style={{ marginBottom: 16 }}>
        <CardBody>
          <div className="row between" style={{ marginBottom: 8, gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div className="strong" style={{ fontSize: 13 }}>Avance de conciliación bancaria</div>
              <div className="xsmall muted">
                Porcentaje de movimientos del período conciliados en su totalidad con facturas.
                {summaryLoading ? ' Actualizando…' : ''}
              </div>
            </div>
            <Badge tone={pct >= 100 ? 'success' : pct > 0 ? 'warning' : 'neutral'}>
              {summary?.reconciled?.count || 0} de {summary?.total?.count || 0} movimientos
            </Badge>
          </div>
          <ProgressBar value={pct} tone={pct >= 100 ? 'green' : 'blue'} />
          <div className="row gap-12 mt-8 xsmall muted" style={{ flexWrap: 'wrap' }}>
            <span><CheckCircle2 size={12} style={{ verticalAlign: -2 }} /> Conciliados: {summary?.reconciled?.count || 0} ({money(summary?.reconciled?.credits || 0)} entradas / {money(summary?.reconciled?.debits || 0)} salidas)</span>
            <span><Clock size={12} style={{ verticalAlign: -2 }} /> Parciales: {summary?.partial?.count || 0}</span>
            <span><AlertTriangle size={12} style={{ verticalAlign: -2 }} /> Pendientes: {summary?.pending?.count || 0}</span>
          </div>
        </CardBody>
      </Card>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <Card>
        {loading ? (
          <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando movimientos…</div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Landmark}
            title="Sin movimientos bancarios"
            description="No hay movimientos para los filtros seleccionados. Registra un movimiento manual o importa un extracto CSV de tu banco para comenzar la conciliación."
            action={
              canWrite ? (
                <div className="row gap-8" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
                  <Button variant="primary" icon={Plus} onClick={openCreate}>Nuevo movimiento</Button>
                  <Button variant="secondary" icon={Upload} onClick={() => setImportOpen(true)}>Importar CSV</Button>
                </div>
              ) : null
            }
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Descripción</th>
                    <th>Tipo</th>
                    <th className="num">Monto</th>
                    <th>Conciliación</th>
                    <th>Origen</th>
                    <th style={{ width: 190 }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((mov) => {
                    const st = movementStatus(mov);
                    const matched = mov.matchedInvoices || [];
                    const pending = Number(mov.pendingAmount ?? 0);
                    return (
                      <tr key={mov._id} style={mov.deletedAt ? { opacity: 0.65 } : undefined}>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(mov.date)}</td>
                        <td>
                          <span className="strong" style={{ fontWeight: 550 }}>{mov.description}</span>
                          {mov.reference && <span className="sub">Ref. {mov.reference}</span>}
                          {mov.category && <span className="sub">Categoría: {mov.category}</span>}
                          {mov.deletedAt && <span className="sub">Eliminado el {formatDateTime(mov.deletedAt)}</span>}
                        </td>
                        <td>
                          <Badge tone={mov.type === 'credit' ? 'success' : 'warning'}>
                            {mov.type === 'credit' ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />}
                            {mov.type === 'credit' ? 'Entrada' : 'Salida'}
                          </Badge>
                        </td>
                        <td className="num strong" style={{ color: mov.type === 'credit' ? 'var(--success)' : 'var(--text)' }}>
                          {mov.type === 'credit' ? '+' : '−'} {money(mov.amount)}
                        </td>
                        <td>
                          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                            <Badge tone={st.tone}>{st.label}</Badge>
                            {matched.length > 0 && (
                              <span className="xsmall muted">
                                {matched.map((m) => m.invoiceNumber || m.invoice?.number).filter(Boolean).join(', ')}
                              </span>
                            )}
                          </div>
                          {pending > 0.01 && matched.length > 0 && (
                            <span className="sub">Pendiente: {money(pending)}</span>
                          )}
                        </td>
                        <td>
                          <Badge tone={mov.source === 'manual' ? 'neutral' : 'info'}>
                            {SOURCE_LABELS[mov.source] || mov.source || '—'}
                          </Badge>
                          {mov.sourceFile && <span className="sub">{mov.sourceFile}</span>}
                        </td>
                        <td>
                          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                            <button type="button" className="btn btn-ghost btn-icon" title="Ver detalle" aria-label="Ver detalle" onClick={() => openDetail(mov._id)}>
                              <Eye size={16} />
                            </button>
                            {!mov.deletedAt && canMatchMov(mov) && (
                              <button type="button" className="btn btn-ghost btn-icon" title="Conciliar con factura" aria-label="Conciliar con factura" onClick={() => setMatchMovement(mov)}>
                                <Link2 size={15} />
                              </button>
                            )}
                            {!mov.deletedAt && matched.length > 0 && canWrite && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title="Desmarcar conciliación"
                                aria-label="Desmarcar conciliación"
                                onClick={() => setConfirm({ type: 'unmatch', movement: mov })}
                              >
                                <Unlink size={15} />
                              </button>
                            )}
                            {!mov.deletedAt && canEditMov(mov) && (
                              <button type="button" className="btn btn-ghost btn-icon" title="Editar movimiento" aria-label="Editar movimiento" onClick={() => openEdit(mov)}>
                                <Pencil size={15} />
                              </button>
                            )}
                            {!mov.deletedAt && canDeleteMov(mov) && (
                              <button type="button" className="btn btn-ghost btn-icon" title="Eliminar movimiento" aria-label="Eliminar movimiento" onClick={() => setConfirm({ type: 'delete', movement: mov })}>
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

      <MovementFormModal
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        movement={editing}
        onSaved={refreshAll}
      />

      <ImportCsvModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={async () => { await refreshAll(false); }}
        onUndoBatch={undoBatch}
      />

      <MatchModal
        movement={matchMovement}
        onClose={() => setMatchMovement(null)}
        onDone={handleMatchDone}
      />

      <Modal
        open={Boolean(detailId)}
        onClose={closeDetail}
        title={detail ? `Movimiento ${detail.reference || detail.number || ''}`.trim() : 'Detalle del movimiento'}
        subtitle={detail ? `${formatDate(detail.date)} · ${detail.type === 'credit' ? 'Entrada (crédito)' : 'Salida (débito)'} · ${SOURCE_LABELS[detail.source] || detail.source || 'Manual'}` : 'Cargando información…'}
        size="lg"
        footer={
          detail ? (
            <>
              <Button variant="secondary" onClick={closeDetail}>Cerrar</Button>
              {canWrite && (detail.matchedInvoices || []).length > 0 && !detail.deletedAt && (
                <Button variant="danger" icon={Unlink} onClick={() => setConfirm({ type: 'unmatch', movement: detail })}>
                  Desmarcar todo
                </Button>
              )}
              {!detail.deletedAt && canMatchMov(detail) && (
                <Button variant="primary" icon={Link2} onClick={() => setMatchMovement(detail)}>
                  Conciliar con factura
                </Button>
              )}
            </>
          ) : <Button variant="secondary" onClick={closeDetail}>Cerrar</Button>
        }
      >
        {detailLoading ? (
          <Loading label="Cargando movimiento…" />
        ) : detail && (
          <>
            <div className="row gap-8 mb-12" style={{ flexWrap: 'wrap' }}>
              <Badge tone={detail.type === 'credit' ? 'success' : 'warning'}>
                {detail.type === 'credit' ? 'Entrada · Crédito' : 'Salida · Débito'}
              </Badge>
              <Badge tone={movementStatus(detail).tone}>{movementStatus(detail).label}</Badge>
              {detail.deletedAt && <Badge tone="danger">Eliminado</Badge>}
              {detail.source === 'csv' && detail.importBatch && (
                <Badge tone="neutral">Lote {String(detail.importBatch).slice(0, 8)}…</Badge>
              )}
            </div>

            <InfoGrid
              items={[
                { label: 'Fecha', value: formatDate(detail.date) },
                { label: 'Monto', value: money(detail.amount) },
                { label: 'Conciliado', value: money(detail.matchedTotal || 0) },
                { label: 'Pendiente por conciliar', value: money(detail.pendingAmount || 0) },
                { label: 'Referencia', value: detail.reference || '—' },
                { label: 'Categoría', value: detail.category || '—' },
                { label: 'Origen', value: SOURCE_LABELS[detail.source] || detail.source || '—' },
                { label: 'Registrado', value: formatDateTime(detail.createdAt) },
              ]}
            />

            <div className="form-section-title" style={{ marginTop: 16 }}>Descripción</div>
            <p style={{ margin: '0 0 12px', lineHeight: 1.55 }}>{detail.description}</p>
            {detail.notes && (
              <>
                <div className="form-section-title">Notas internas</div>
                <p className="small muted" style={{ margin: '0 0 12px', whiteSpace: 'pre-wrap' }}>{detail.notes}</p>
              </>
            )}
            {detail.sourceFile && (
              <div className="small muted" style={{ marginBottom: 12 }}>
                Archivo importado: {detail.sourceFile}
              </div>
            )}

            <div className="form-section-title">Facturas conciliadas</div>
            {(detail.matchedInvoices || []).length === 0 ? (
              <Alert tone="info">
                Este movimiento aún no está conciliado con ninguna factura. Usa «Conciliar con factura» para vincularlo a una factura de {detail.type === 'credit' ? 'venta' : 'compra'} pendiente de pago.
              </Alert>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Factura</th>
                      <th>Fecha factura</th>
                      <th className="num">Total factura</th>
                      <th className="num">Monto aplicado</th>
                      <th>Marcado el</th>
                      <th style={{ width: 70 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {(detail.matchedInvoices || []).map((m, idx) => {
                      const inv = m.invoice && typeof m.invoice === 'object' ? m.invoice : null;
                      const invId = inv?._id || m.invoice;
                      const invNumber = m.invoiceNumber || inv?.number || 'Factura';
                      return (
                        <tr key={`${invId || 'inv'}-${idx}`}>
                          <td className="mono strong">{invNumber}</td>
                          <td>{formatDate(inv?.date || detail.date)}</td>
                          <td className="num">{money(inv?.total || 0)}</td>
                          <td className="num strong">{money(m.amount || 0)}</td>
                          <td className="small muted">{formatDateTime(m.matchedAt)}</td>
                          <td>
                            {canWrite && !detail.deletedAt && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title="Desmarcar esta factura"
                                aria-label="Desmarcar esta factura"
                                disabled={rowBusy === `${detail._id}-${invId}`}
                                onClick={() => doUnmatchOne(detail, invId)}
                              >
                                <Unlink size={15} />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {detail.suggestedInvoice && (
              <Alert tone="info" style={{ marginTop: 12 }}>
                El sistema detectó una posible coincidencia automática al importar este movimiento. Revisa las sugerencias al conciliar.
              </Alert>
            )}
          </>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={confirm?.type === 'unmatch' ? doUnmatchAll : doDelete}
        title={
          confirm?.type === 'unmatch'
            ? '¿Deshacer toda la conciliación?'
            : confirm ? '¿Eliminar movimiento bancario?' : '¿Confirmar?'
        }
        message={
          confirm?.type === 'unmatch'
            ? 'Se quitarán todas las facturas vinculadas a este movimiento y se revertirán los pagos registrados en ellas. El movimiento quedará pendiente de conciliar.'
            : 'El movimiento se marcará como eliminado (soft delete). Solo se puede eliminar si no tiene conciliaciones activas.'
        }
        confirmLabel={confirm?.type === 'unmatch' ? 'Sí, desmarcar todo' : 'Sí, eliminar'}
        tone="danger"
        loading={confirmBusy}
      />
    </>
  );
}
