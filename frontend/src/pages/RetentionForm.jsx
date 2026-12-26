import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Plus, Save, Trash2, X } from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Button, Card, CardBody, DraftNotice, Field, IconButton, Input, PageHeader, Select, Spinner, Textarea,
} from '../components/ui';
import ContactPicker from '../components/ContactPicker';
import { SearchableSelect } from '../components/shared';
import {
  IVA_RETENTION_OPTIONS, RENT_RETENTION_OPTIONS, SUSTENTO_TYPES, dateInput,
  formatDate, money, todayISO,
} from '../lib/format';
import { draftKey, loadDraft, useDraft } from '../hooks/useDraft';

const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const newRentRow = (overrides = {}) => ({
  _key: uid(),
  codigo: '303',
  baseImponible: '',
  porcentaje: '1',
  ...overrides,
});
const newIvaRow = (overrides = {}) => ({
  _key: uid(),
  codigo: '1',
  baseImponible: '',
  ...overrides,
});

const ivaPct = (codigo) => {
  const opt = IVA_RETENTION_OPTIONS.find((o) => o.value === String(codigo));
  return opt ? opt.pct : 30;
};
const rentValor = (row) => Number(((Number(row.baseImponible || 0) * Number(row.porcentaje || 0)) / 100).toFixed(2));
const ivaValor = (row) => Number(((Number(row.baseImponible || 0) * ivaPct(row.codigo)) / 100).toFixed(2));

const initialForm = () => ({
  date: todayISO(),
  contact: '',
  invoice: '',
  sustento: { codigo: '01', numero: '', fechaEmision: '', numeroAutorizacion: '', importeTotal: '' },
  notes: '',
  internalNotes: '',
  number: '',
});

const restoreRetentionForm = (saved) => {
  const base = initialForm();
  if (!saved || typeof saved !== 'object') return base;
  return {
    ...base,
    ...saved,
    sustento: { ...base.sustento, ...(saved.sustento || {}) },
  };
};

export default function RetentionForm() {
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isEdit = Boolean(id);
  const { activeCompany } = useCompany();
  const toast = useToast();

  const draftStorageKey = draftKey('retention', activeCompany?._id, isEdit ? id : 'new');
  const savedDraft = !isEdit ? loadDraft(draftStorageKey) : null;

  const [form, setForm] = useState(() => restoreRetentionForm(savedDraft?.data?.form));
  const [rentRows, setRentRows] = useState(() => {
    const saved = savedDraft?.data?.rentRows;
    return Array.isArray(saved) && saved.length > 0
      ? saved.map((r) => newRentRow(r))
      : [newRentRow()];
  });
  const [ivaRows, setIvaRows] = useState(() => {
    const saved = savedDraft?.data?.ivaRows;
    return Array.isArray(saved) ? saved.map((r) => newIvaRow(r)) : [];
  });
  const [invoices, setInvoices] = useState([]);
  const [original, setOriginal] = useState(null);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const draft = useDraft(
    draftStorageKey,
    { form, rentRows, ivaRows },
    { enabled: !isEdit }
  );

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }));
  const setSustento = (key, value) => setForm((p) => ({ ...p, sustento: { ...p.sustento, [key]: value } }));

  const discardDraft = () => {
    draft.discard();
    setForm(initialForm());
    setRentRows([newRentRow()]);
    setIvaRows([]);
    setError('');
  };

  useEffect(() => {
    api.get('/invoices', { params: { type: 'purchase', limit: 100 } })
      .then(({ data }) => setInvoices((data?.data || []).filter((i) => i.status !== 'cancelled')))
      .catch(() => {});
  }, [activeCompany?._id]);

  const applyInvoice = useCallback((inv) => {
    setForm((p) => ({
      ...p,
      contact: inv.contact?._id || p.contact,
      invoice: inv._id || '',
      sustento: {
        codigo: '01',
        numero: inv.number || '',
        fechaEmision: dateInput(inv.date),
        numeroAutorizacion: inv.numeroAutorizacion || '',
        importeTotal: inv.total ?? '',
      },
    }));
  }, []);

  useEffect(() => {
    if (isEdit) return;
    const facturaId = searchParams.get('factura');
    if (!facturaId) return;
    api.get(`/invoices/${facturaId}`)
      .then(({ data }) => applyInvoice(data))
      .catch(() => {});
  }, [isEdit, searchParams, applyInvoice]);

  useEffect(() => {
    if (!isEdit) return undefined;
    let alive = true;
    setLoading(true);
    api.get(`/retentions/${id}`)
      .then(({ data }) => {
        if (!alive) return;
        setOriginal(data);
        setForm({
          date: dateInput(data.date) || todayISO(),
          contact: data.contact?._id || data.contact || '',
          invoice: data.invoice?._id || data.invoice || '',
          sustento: {
            codigo: data.sustento?.codigo || '01',
            numero: data.sustento?.numero || '',
            fechaEmision: dateInput(data.sustento?.fechaEmision),
            numeroAutorizacion: data.sustento?.numeroAutorizacion || '',
            importeTotal: data.sustento?.importeTotal ?? '',
          },
          notes: data.notes || '',
          internalNotes: data.internalNotes || '',
          number: data.number || '',
        });
        setRentRows(
          (data.rentRetentions || []).map((r) => newRentRow({
            codigo: r.codigo || '303',
            baseImponible: r.baseImponible ?? '',
            porcentaje: r.porcentaje ?? 1,
          }))
        );
        setIvaRows(
          (data.ivaRetentions || []).map((r) => newIvaRow({
            codigo: r.codigo || '1',
            baseImponible: r.baseImponible ?? '',
          }))
        );
      })
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [id, isEdit]);

  const locked = isEdit && !['pending', 'returned', 'error'].includes(original?.sriStatus);

  const invoiceOptions = useMemo(
    () =>
      invoices.map((inv) => ({
        value: inv._id,
        label: `${inv.number} · ${inv.contact?.name || inv.buyerSnapshot?.name || 'Sin proveedor'}`,
        sublabel: `${formatDate(inv.date)} · ${money(inv.total)}`,
        search: `${inv.number} ${inv.contact?.name || ''} ${inv.contact?.taxId || ''}`,
      })),
    [invoices]
  );

  const selectInvoice = (invId) => {
    if (!invId) {
      setForm((p) => ({ ...p, invoice: '' }));
      return;
    }
    api.get(`/invoices/${invId}`)
      .then(({ data }) => applyInvoice(data))
      .catch(() => set('invoice', invId));
  };

  const updateRent = (key, patch) =>
    setRentRows((prev) => prev.map((r) => (r._key === key ? { ...r, ...patch } : r)));
  const updateIva = (key, patch) =>
    setIvaRows((prev) => prev.map((r) => (r._key === key ? { ...r, ...patch } : r)));

  const validRent = rentRows.filter((r) => Number(r.baseImponible) > 0 && Number(r.porcentaje) > 0);
  const validIva = ivaRows.filter((r) => Number(r.baseImponible) > 0);
  const totalRent = validRent.reduce((s, r) => s + rentValor(r), 0);
  const totalIva = validIva.reduce((s, r) => s + ivaValor(r), 0);
  const totalRetenido = Number((totalRent + totalIva).toFixed(2));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.date) {
      setError('Indica la fecha de emisión de la retención.');
      return;
    }
    if (!form.contact) {
      setError('Selecciona el proveedor al que se emite la retención.');
      return;
    }
    if (!form.sustento.numero.trim()) {
      setError('Ingresa el número del documento de sustento (factura o comprobante).');
      return;
    }
    if (!form.sustento.fechaEmision) {
      setError('Indica la fecha de emisión del documento de sustento.');
      return;
    }
    if (form.sustento.fechaEmision > form.date) {
      setError('La fecha del sustento no puede ser posterior a la fecha de la retención.');
      return;
    }
    if (validRent.length === 0 && validIva.length === 0) {
      setError('Agrega al menos una retención de renta o de IVA con base imponible mayor a cero.');
      return;
    }

    const payload = {
      date: form.date,
      contact: form.contact,
      sustento: {
        codigo: form.sustento.codigo,
        numero: form.sustento.numero.trim(),
        fechaEmision: form.sustento.fechaEmision,
        numeroAutorizacion: form.sustento.numeroAutorizacion.trim() || undefined,
        importeTotal: Number(form.sustento.importeTotal) || 0,
      },
      rentRetentions: validRent.map((r) => ({
        codigo: r.codigo,
        baseImponible: Number(r.baseImponible),
        porcentaje: Number(r.porcentaje),
        valor: rentValor(r),
      })),
      ivaRetentions: validIva.map((r) => ({
        codigo: r.codigo,
        baseImponible: Number(r.baseImponible),
        porcentaje: ivaPct(r.codigo),
        valor: ivaValor(r),
      })),
      notes: form.notes.trim(),
      internalNotes: form.internalNotes.trim(),
    };

    if (isEdit) {
      payload.invoice = form.invoice || null;
    } else {
      if (form.invoice) payload.invoice = form.invoice;
      if (form.number.trim()) payload.number = form.number.trim();
    }

    setSaving(true);
    try {
      let saved;
      if (isEdit) {
        const { data } = await api.put(`/retentions/${id}`, payload);
        saved = data;
        toast.success('Retención actualizada correctamente.');
      } else {
        const { data } = await api.post('/retentions', payload);
        saved = data;
        toast.success('Retención creada. Ya puedes emitirla al SRI.');
      }
      draft.clear();
      navigate(`/retenciones/${saved?._id || id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <>
        <PageHeader title="Editar retención" onBack={() => navigate('/retenciones')} backLabel="Volver" />
        <div className="loading-inline"><Spinner /> Cargando retención…</div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={isEdit ? `Editar retención ${original?.number || ''}` : 'Nueva retención'}
        subtitle="Registra las retenciones de renta e IVA aplicadas a un proveedor sobre una factura o comprobante de sustento. El SRI valida que los valores coincidan con base × porcentaje."
        onBack={() => navigate('/retenciones')}
        backLabel="Volver a retenciones"
      />

      {!isEdit && (
        <DraftNotice restored={draft.restored} savedAt={draft.savedAt} onDiscard={discardDraft} />
      )}

      {locked && (
        <Alert tone="warning" title="Esta retención ya no se puede editar" style={{ marginBottom: 14 }}>
          Solo se pueden editar retenciones en estado pendiente, devuelta o con error de envío al SRI.
        </Alert>
      )}
      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <form onSubmit={submit} noValidate>
        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Datos generales y documento de sustento</div>
            <div className="form-section-desc">
              El sustento es la factura o comprobante que originó la retención. Puedes vincular una factura de compra registrada para completar los datos automáticamente.
            </div>
            <div className="form-grid">
              <Field label="Proveedor" required hint="Persona o empresa a la que se retiene. Debe tener RUC o cédula registrado.">
                <ContactPicker value={form.contact} onChange={(v) => set('contact', v)} role="supplier" disabled={locked} />
              </Field>
              <Field label="Fecha de emisión" required hint="Fecha de la retención. No puede ser anterior a la fecha del documento de sustento.">
                <Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} max={todayISO()} disabled={locked} />
              </Field>
              {!isEdit && (
                <Field label="Número manual" optional hint="Déjalo vacío para que el sistema asigne el secuencial. Si lo indicas, usa el formato 001-001-000000001.">
                  <Input value={form.number} onChange={(e) => set('number', e.target.value)} placeholder="001-001-000000001" maxLength={17} disabled={locked} />
                </Field>
              )}
              <Field label="Factura de compra vinculada" optional hint="Factura registrada en el sistema que sustenta la retención. Al seleccionarla se completan proveedor y sustento." className="span-2">
                <SearchableSelect
                  value={form.invoice}
                  onChange={selectInvoice}
                  options={invoiceOptions}
                  disabled={locked}
                  clearable
                  placeholder="Sin factura vinculada (sustento manual)"
                />
              </Field>
              <Field label="Tipo de sustento" required hint="Tipo de comprobante que sustenta la retención según catálogo SRI (01 Factura, 02 Nota de venta, etc.).">
                <Select value={form.sustento.codigo} onChange={(e) => setSustento('codigo', e.target.value)} disabled={locked}>
                  {SUSTENTO_TYPES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </Select>
              </Field>
              <Field label="Número del sustento" required hint="Número del comprobante que se retiene (ej. 001-001-000000123).">
                <Input value={form.sustento.numero} onChange={(e) => setSustento('numero', e.target.value)} maxLength={20} disabled={locked} />
              </Field>
              <Field label="Fecha del sustento" required hint="Fecha de emisión del comprobante original. No puede ser posterior a la fecha de la retención.">
                <Input type="date" value={form.sustento.fechaEmision} onChange={(e) => setSustento('fechaEmision', e.target.value)} max={form.date || todayISO()} disabled={locked} />
              </Field>
              <Field label="Importe total del sustento" optional hint="Valor total del comprobante original, usado como referencia en el ATS.">
                <Input type="number" min="0" step="0.01" value={form.sustento.importeTotal} onChange={(e) => setSustento('importeTotal', e.target.value)} disabled={locked} />
              </Field>
              <Field label="N° de autorización del sustento" optional hint="Clave de acceso o número de autorización SRI del comprobante original (hasta 49 dígitos)." className="span-2">
                <Input value={form.sustento.numeroAutorizacion} onChange={(e) => setSustento('numeroAutorizacion', e.target.value)} maxLength={49} disabled={locked} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Retención de renta (fuente)</div>
            <div className="form-section-desc">
              Cada línea aplica un código de renta y un porcentaje sobre la base imponible. El valor retenido se calcula automáticamente como base × porcentaje / 100.
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 230 }}>Código de renta</th>
                    <th style={{ minWidth: 130 }}>Base imponible $</th>
                    <th style={{ minWidth: 100 }}>%</th>
                    <th className="num" style={{ minWidth: 100 }}>Valor retenido</th>
                    <th style={{ width: 44 }} />
                  </tr>
                </thead>
                <tbody>
                  {rentRows.map((r) => (
                    <tr key={r._key}>
                      <td>
                        <Select value={r.codigo} onChange={(e) => updateRent(r._key, { codigo: e.target.value })} disabled={locked} aria-label="Código de renta">
                          {RENT_RETENTION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </Select>
                      </td>
                      <td>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={r.baseImponible}
                          onChange={(e) => updateRent(r._key, { baseImponible: e.target.value })}
                          disabled={locked}
                          placeholder="0.00"
                        />
                      </td>
                      <td>
                        <Input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={r.porcentaje}
                          onChange={(e) => updateRent(r._key, { porcentaje: e.target.value })}
                          disabled={locked}
                        />
                      </td>
                      <td className="num strong" style={{ whiteSpace: 'nowrap' }}>{money(rentValor(r))}</td>
                      <td>
                        <IconButton
                          icon={Trash2}
                          label="Quitar línea de renta"
                          size="sm"
                          disabled={locked || (rentRows.length <= 1 && ivaRows.length === 0)}
                          onClick={() => setRentRows((prev) => prev.filter((x) => x._key !== r._key))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-8">
              <Button variant="secondary" size="sm" icon={Plus} onClick={() => setRentRows((prev) => [...prev, newRentRow()])} disabled={locked}>
                Agregar retención de renta
              </Button>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Retención de IVA</div>
            <div className="form-section-desc">
              Según el tipo de comprobante y contribuyente, se retiene el 30 %, 70 % o 100 % del IVA. Ingresa el valor del IVA del comprobante; el porcentaje y el valor retenido se calculan solos.
            </div>
            {ivaRows.length === 0 ? (
              <div className="small muted" style={{ marginBottom: 10 }}>
                Este comprobante no tiene retención de IVA.
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th style={{ minWidth: 180 }}>Tipo de retención IVA</th>
                      <th style={{ minWidth: 130 }}>IVA del comprobante $</th>
                      <th style={{ minWidth: 100 }}>% IVA</th>
                      <th className="num" style={{ minWidth: 100 }}>Valor retenido</th>
                      <th style={{ width: 44 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {ivaRows.map((r) => (
                      <tr key={r._key}>
                        <td>
                          <Select value={r.codigo} onChange={(e) => updateIva(r._key, { codigo: e.target.value })} disabled={locked} aria-label="Código IVA">
                            {IVA_RETENTION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </Select>
                        </td>
                        <td>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={r.baseImponible}
                            onChange={(e) => updateIva(r._key, { baseImponible: e.target.value })}
                            disabled={locked}
                            placeholder="0.00"
                          />
                        </td>
                        <td><strong>{ivaPct(r.codigo)}%</strong></td>
                        <td className="num strong" style={{ whiteSpace: 'nowrap' }}>{money(ivaValor(r))}</td>
                        <td>
                          <IconButton
                            icon={Trash2}
                            label="Quitar línea de IVA"
                            size="sm"
                            disabled={locked}
                            onClick={() => setIvaRows((prev) => prev.filter((x) => x._key !== r._key))}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-8">
              <Button variant="secondary" size="sm" icon={Plus} onClick={() => setIvaRows((prev) => [...prev, newIvaRow()])} disabled={locked}>
                Agregar retención de IVA
              </Button>
            </div>
            <div className="mt-16">
              <div className="summary-box" style={{ minWidth: 260, marginLeft: 'auto' }}>
                <div className="summary-row">
                  <span>Total renta</span>
                  <strong>{money(totalRent)}</strong>
                </div>
                <div className="summary-row">
                  <span>Total IVA</span>
                  <strong>{money(totalIva)}</strong>
                </div>
                <div className="summary-row total">
                  <span>Total retenido</span>
                  <strong>{money(totalRetenido)}</strong>
                </div>
              </div>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Notas</div>
            <div className="form-grid">
              <Field label="Notas" optional hint="Observaciones que se incluyen en el comprobante de retención." className="span-2">
                <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={2000} disabled={locked} />
              </Field>
              <Field label="Notas internas" optional hint="Solo visibles para tu equipo; no se envían al SRI." className="span-2">
                <Textarea value={form.internalNotes} onChange={(e) => set('internalNotes', e.target.value)} rows={2} maxLength={2000} disabled={locked} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <div className="form-actions">
          <Button variant="secondary" icon={X} onClick={() => navigate('/retenciones')} disabled={saving}>Cancelar</Button>
          {!locked && (
            <Button variant="primary" type="submit" icon={Save} loading={saving}>
              {isEdit ? 'Guardar cambios' : 'Guardar retención'}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
