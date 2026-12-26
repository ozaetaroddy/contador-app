import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Save, X, AlertTriangle } from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Button, Card, CardBody, Checkbox, DraftNotice, Field, Input, PageHeader, Select, Spinner, Textarea,
} from '../components/ui';
import { SearchableSelect } from '../components/shared';
import {
  LineItemsEditor, TotalsBox, emptyItem, newLineKey, stripLineKeys, InfoGrid,
} from '../components/shared';
import {
  CREDIT_NOTE_REASONS, DEBIT_NOTE_REASONS, dateInput, formatDate, money, sriStatus, todayISO,
} from '../lib/format';
import { draftKey, loadDraft, useDraft } from '../hooks/useDraft';

const initialForm = (isCredit) => ({
  invoice: '',
  reason: isCredit ? 'devolucion' : 'intereses',
  reasonDetail: '',
  date: todayISO(),
  restoreStock: true,
});

const initialItems = () => [emptyItem()];

export default function NoteForm({ kind = 'credit' }) {
  const isCredit = kind === 'credit';
  const endpoint = isCredit ? '/credit-notes' : '/debit-notes';
  const base = isCredit ? '/notas-credito' : '/notas-debito';
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isEdit = Boolean(id) && !isCredit;
  const { activeCompany } = useCompany();
  const toast = useToast();

  const draftStorageKey = draftKey('note', kind, activeCompany?._id, isEdit ? id : 'new');
  const savedDraft = !isEdit ? loadDraft(draftStorageKey) : null;

  const [invoices, setInvoices] = useState([]);
  const [products, setProducts] = useState([]);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [original, setOriginal] = useState(null);
  const [form, setForm] = useState(() => ({
    ...initialForm(isCredit),
    ...(savedDraft?.data?.form || {}),
  }));
  const [items, setItems] = useState(() => {
    const saved = savedDraft?.data?.items;
    if (Array.isArray(saved) && saved.length > 0) {
      return saved.map((it) => ({ ...emptyItem(it), _key: it._key || newLineKey() }));
    }
    return initialItems();
  });
  const draft = useDraft(draftStorageKey, { form, items }, { enabled: !isEdit });

  const reasons = isCredit ? CREDIT_NOTE_REASONS : DEBIT_NOTE_REASONS;

  useEffect(() => {
    setLoadingInvoices(true);
    Promise.all([
      api.get('/invoices', { params: { type: 'sale', limit: 100 } }),
      api.get('/products', { params: { limit: 500, active: 'true' } }),
    ])
      .then(([invRes, prodRes]) => {
        const list = (invRes.data?.data || []).filter(
          (i) => i.status !== 'cancelled' && i.sriStatus !== 'cancelled'
        );
        setInvoices(list);
        setProducts(prodRes.data?.data || []);
        // Rehidratar la factura seleccionada cuando se restaura un borrador.
        if (!isEdit && savedDraft?.data?.form?.invoice) {
          const inv = list.find(
            (i) => String(i._id) === String(savedDraft.data.form.invoice)
          );
          if (inv && inv.items?.length) {
            setSelectedInvoice(inv);
            setItems(
              (prev) =>
                prev.length === 1 && !String(prev[0].description || '').trim() && !prev[0].product
                  ? inv.items.map((it, idx) => ({
                      ...emptyItem({
                        product: it.product?._id || it.product || '',
                        productCode: it.productCode || '',
                        description: it.description || '',
                        unit: it.unit || 'Unidad',
                        quantity: it.quantity ?? 1,
                        unitPrice: it.unitPrice ?? 0,
                        discount: it.discount ?? 0,
                        taxRate: it.taxRate ?? 15,
                      }),
                      _key: `inv-${idx}`,
                    }))
                  : prev
            );
          } else if (inv) {
            setSelectedInvoice(inv);
          }
        }
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoadingInvoices(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCompany?._id]);

  const applyInvoice = useCallback((inv, fillItems = false) => {
    setSelectedInvoice(inv);
    setForm((p) => ({ ...p, invoice: inv?._id || '' }));
    if (inv && fillItems && inv.items?.length) {
      setItems(
        inv.items.map((it, idx) => ({
          ...emptyItem({
            product: it.product?._id || it.product || '',
            productCode: it.productCode || '',
            description: it.description || '',
            unit: it.unit || 'Unidad',
            quantity: it.quantity ?? 1,
            unitPrice: it.unitPrice ?? 0,
            discount: it.discount ?? 0,
            taxRate: it.taxRate ?? 15,
          }),
          _key: `inv-${idx}`,
        }))
      );
    }
  }, []);

  useEffect(() => {
    const facturaId = searchParams.get('factura');
    if (!facturaId || isEdit) return;
    api.get(`/invoices/${facturaId}`)
      .then(({ data }) => {
        applyInvoice(data, true);
      })
      .catch(() => {});
  }, [searchParams, isEdit, applyInvoice]);

  useEffect(() => {
    if (!isEdit) return;
    let alive = true;
    setLoading(true);
    api.get(`${endpoint}/${id}`)
      .then(({ data }) => {
        if (!alive) return;
        setOriginal(data);
        const invId = data.invoice?._id || data.invoice || '';
        setForm({
          invoice: invId,
          reason: data.reason || 'intereses',
          reasonDetail: data.reasonDetail || '',
          date: dateInput(data.date) || todayISO(),
          restoreStock: false,
        });
        setSelectedInvoice(
          typeof data.invoice === 'object' && data.invoice
            ? data.invoice
            : { _id: invId, number: data.invoiceNumber, date: data.invoiceDate, total: data.invoiceSnapshot?.total }
        );
        setItems(
          (data.items || []).map((it, idx) => ({
            ...emptyItem({
              product: it.product?._id || it.product || '',
              productCode: it.productCode || '',
              description: it.description || '',
              quantity: it.quantity ?? 1,
              unitPrice: it.unitPrice ?? 0,
              discount: it.discount ?? 0,
              taxRate: it.taxRate ?? 15,
            }),
            _key: `note-${idx}`,
          }))
        );
      })
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [id, isEdit, endpoint]);

  const invoiceOptions = useMemo(
    () =>
      invoices.map((inv) => ({
        value: inv._id,
        label: `${inv.number} · ${inv.contact?.name || inv.buyerSnapshot?.name || 'Sin contacto'}`,
        sublabel: `${formatDate(inv.date)} · Total ${money(inv.total)} · ${sriStatus(inv.sriStatus).label}`,
        search: `${inv.number} ${inv.contact?.name || ''} ${inv.contact?.taxId || ''}`,
      })),
    [invoices]
  );

  const selectInvoice = (invId) => {
    const inv = invoices.find((i) => String(i._id) === String(invId));
    if (!inv) {
      setSelectedInvoice(null);
      setForm((p) => ({ ...p, invoice: '' }));
      return;
    }
    api.get(`/invoices/${invId}`)
      .then(({ data }) => applyInvoice(data, true))
      .catch(() => applyInvoice(inv, false));
  };

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }));

  const discardDraft = () => {
    draft.discard();
    setForm(initialForm(isCredit));
    setItems(initialItems());
    setSelectedInvoice(null);
    setError('');
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.invoice) {
      setError('Selecciona la factura de venta que será modificada por la nota.');
      return;
    }
    if (form.reason === 'otros' && !form.reasonDetail.trim()) {
      setError('Describe el motivo de la nota cuando eliges «Otros».');
      return;
    }
    const cleanItems = stripLineKeys(items)
      .filter((it) => String(it.description || '').trim() && Number(it.quantity) > 0)
      .map((it) => {
        const row = {
          product: it.product || undefined,
          productCode: it.productCode || '',
          description: it.description.trim(),
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice) || 0,
          discount: Number(it.discount) || 0,
          taxRate: Number(it.taxRate) || 0,
        };
        if (isCredit) row.unit = it.unit || 'Unidad';
        return row;
      });
    if (cleanItems.length === 0) {
      setError('Agrega al menos una línea con descripción y cantidad mayor a cero.');
      return;
    }
    if (cleanItems.some((it) => it.unitPrice < 0)) {
      setError('El precio unitario no puede ser negativo.');
      return;
    }

    setSaving(true);
    try {
      let saved;
      if (isCredit) {
        const payload = {
          invoice: form.invoice,
          reason: form.reason,
          reasonDetail: form.reasonDetail.trim() || undefined,
          items: cleanItems,
          restoreStock: form.restoreStock,
        };
        const { data } = await api.post(endpoint, payload);
        saved = data;
        toast.success('Nota de crédito creada. Ya puedes emitirla al SRI.');
      } else if (isEdit) {
        const payload = {
          reason: form.reason,
          reasonDetail: form.reasonDetail.trim(),
          date: form.date,
          items: cleanItems,
        };
        const { data } = await api.put(`${endpoint}/${id}`, payload);
        saved = data;
        toast.success('Nota de débito actualizada correctamente.');
      } else {
        const payload = {
          invoice: form.invoice,
          reason: form.reason,
          reasonDetail: form.reasonDetail.trim() || undefined,
          date: form.date,
          items: cleanItems,
        };
        const { data } = await api.post(endpoint, payload);
        saved = data;
        toast.success('Nota de débito creada. Ya puedes emitirla al SRI.');
      }
      draft.clear();
      navigate(`${base}/${saved?._id || saved?.note?._id || saved?.data?._id || id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <>
        <PageHeader title={isEdit ? 'Editar nota de débito' : isCredit ? 'Nueva nota de crédito' : 'Nueva nota de débito'} />
        <div className="loading-inline"><Spinner /> Cargando nota…</div>
      </>
    );
  }

  const editLocked = isEdit && !['pending', 'error', 'returned'].includes(original?.sriStatus);

  return (
    <>
      <PageHeader
        title={isEdit ? `Editar nota de débito ${original?.number || ''}` : isCredit ? 'Nueva nota de crédito' : 'Nueva nota de débito'}
        subtitle={
          isCredit
            ? 'Selecciona la factura de venta y registra los ítems que se acreditan. El SRI exige que el motivo y los valores coincidan con la factura original.'
            : 'Selecciona la factura de venta y registra los valores adicionales que se debitan (intereses, recargos o ajustes).'
        }
        onBack={() => navigate(base)}
        backLabel={`Volver a ${isCredit ? 'notas de crédito' : 'notas de débito'}`}
      />

      {!isEdit && (
        <DraftNotice restored={draft.restored} savedAt={draft.savedAt} onDiscard={discardDraft} />
      )}

      {editLocked && (
        <Alert tone="warning" style={{ marginBottom: 14 }}>
          Esta nota ya fue enviada o autorizada por el SRI y no puede editarse.
        </Alert>
      )}
      {selectedInvoice && selectedInvoice.sriStatus && selectedInvoice.sriStatus !== 'authorized' && !isEdit && (
        <Alert tone="warning" icon={AlertTriangle} title="La factura seleccionada aún no está autorizada" style={{ marginBottom: 14 }}>
          Puedes crear la nota, pero el SRI puede rechazarla si la factura original no tiene autorización. Se recomienda emitirla cuando la factura esté autorizada.
        </Alert>
      )}
      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <form onSubmit={submit} noValidate>
        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Factura y motivo</div>
            <div className="form-section-desc">
              {isCredit
                ? 'La nota de crédito reduce el valor de la factura. El motivo se envía al SRI según el catálogo oficial.'
                : 'La nota de débito aumenta el valor de la factura. Indica el motivo y la fecha de emisión.'}
            </div>
            <div className="form-grid">
              <Field
                label="Factura de venta"
                required
                hint="Solo se pueden modificar facturas de venta no anuladas. Al seleccionarla se copian su contacto e ítems como punto de partida."
                className="span-2"
              >
                <SearchableSelect
                  value={form.invoice}
                  onChange={selectInvoice}
                  options={invoiceOptions}
                  loading={loadingInvoices}
                  disabled={isEdit}
                  placeholder="Buscar factura por número o cliente…"
                  error={!form.invoice && error ? undefined : undefined}
                />
              </Field>
              <Field
                label="Motivo"
                required
                hint={
                  isCredit
                    ? 'Razón por la que se acredita la factura: devolución, descuento, anulación, corrección u otros.'
                    : 'Razón del débito: intereses por mora, recargo por incumplimiento, ajuste de precio u otros.'
                }
              >
                <Select value={form.reason} onChange={(e) => set('reason', e.target.value)} disabled={editLocked}>
                  {reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </Select>
              </Field>
              {!isCredit && (
                <Field label="Fecha de emisión" required hint="Fecha de la nota de débito; no puede ser anterior al sustento ni futura más de un mes.">
                  <Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} max={todayISO()} disabled={editLocked} />
                </Field>
              )}
              <Field
                label="Detalle del motivo"
                required={form.reason === 'otros'}
                hint="Explicación breve que se incluye en el comprobante. Obligatoria cuando el motivo es «Otros»."
                className="span-2"
              >
                <Textarea value={form.reasonDetail} onChange={(e) => set('reasonDetail', e.target.value)} rows={2} maxLength={500} disabled={editLocked} />
              </Field>
            </div>

            {selectedInvoice && (
              <div className="mt-12">
                <InfoGrid
                  items={[
                    { label: 'Factura', value: <span className="mono">{selectedInvoice.number || form.invoice}</span> },
                    { label: 'Fecha factura', value: formatDate(selectedInvoice.date) },
                    { label: 'Contacto', value: selectedInvoice.contact?.name || selectedInvoice.buyerSnapshot?.name || '—' },
                    { label: 'Total factura', value: money(selectedInvoice.total) },
                    { label: 'Estado SRI', value: selectedInvoice.sriStatus ? sriStatus(selectedInvoice.sriStatus).label : '—' },
                    { label: 'Autorización', value: selectedInvoice.numeroAutorizacion || '—' },
                  ]}
                />
              </div>
            )}
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Ítems de la nota</div>
            <div className="form-section-desc">
              {isCredit
                ? 'Valores que se acreditan al cliente. Si la factura original no se autorizó o los ítems no coinciden, ajústalos antes de emitir.'
                : 'Valores adicionales que se debitan al cliente. Puedes usar una línea libre o vincular un producto.'}
            </div>
            <LineItemsEditor
              items={items}
              onChange={setItems}
              products={isEdit ? [] : products}
              showUnit={isCredit}
              disabled={editLocked}
              onProductCreated={(product) => {
                if (!product?._id) return;
                setProducts((prev) =>
                  prev.some((p) => String(p._id) === String(product._id))
                    ? prev
                    : [...prev, product]
                );
              }}
            />
            <div className="mt-16">
              <TotalsBox items={items} />
            </div>
            {isCredit && (
              <div className="mt-12">
                <Checkbox
                  label="Restaurar stock de los productos al autorizarse la nota"
                  description="Marca esta opción en devoluciones. El stock se repone únicamente cuando el SRI autoriza la nota de crédito."
                  checked={form.restoreStock}
                  onChange={(v) => set('restoreStock', v)}
                />
              </div>
            )}
          </CardBody>
        </Card>

        <div className="form-actions">
          <Button variant="secondary" icon={X} onClick={() => navigate(base)} disabled={saving}>Cancelar</Button>
          {!editLocked && (
            <Button variant="primary" type="submit" icon={Save} loading={saving}>
              {isEdit ? 'Guardar cambios' : isCredit ? 'Guardar nota de crédito' : 'Guardar nota de débito'}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
