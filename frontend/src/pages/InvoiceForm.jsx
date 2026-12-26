import React, { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Save, X, AlertTriangle, Search } from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Button, Card, CardBody, DraftNotice, Field, Input, PageHeader, Select, Spinner, Textarea,
} from '../components/ui';
import ContactPicker from '../components/ContactPicker';
import {
  LineItemsEditor, TotalsBox, computeItemTotals, emptyItem, newLineKey, stripLineKeys,
} from '../components/shared';
import {
  PAYMENT_METHODS, addDays, dateInput, formatDate, money, onlyDigits, todayISO,
} from '../lib/format';
import { draftKey, loadDraft, useDraft } from '../hooks/useDraft';

const SUSTENTO_CODES = [
  { value: '01', label: '01 – Factura' },
  { value: '02', label: '02 – Nota de venta' },
  { value: '03', label: '03 – Liquidación de compra' },
  { value: '04', label: '04 – Nota de crédito' },
  { value: '05', label: '05 – Nota de débito' },
  { value: '09', label: '09 – Recibo de caja' },
  { value: '10', label: '10 – Ticket' },
  { value: '11', label: '11 – Recibo de ingresos' },
  { value: '12', label: '12 – Documento del exterior' },
  { value: '13', label: '13 – Comprobante de pago del exterior' },
];

const initialForm = () => ({
  date: todayISO(),
  dueDate: '',
  contact: '',
  paymentMethod: 'cash',
  paymentTerms: 0,
  notes: '',
  internalNotes: '',
  tags: '',
  deliveryDate: '',
  shippingAddress: '',
  codSustento: '01',
  tipoComprobante: '01',
  manualInvoiceNumber: '',
  numeroAutorizacion: '',
});

const initialItems = () => [emptyItem()];

export default function InvoiceForm({ type = 'sale' }) {
  const isPurchase = type === 'purchase';
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isEdit = Boolean(id);
  const { activeCompany } = useCompany();
  const toast = useToast();

  const draftStorageKey = draftKey('invoice', type, activeCompany?._id, isEdit ? id : 'new');
  const savedDraft = !isEdit ? loadDraft(draftStorageKey) : null;

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [products, setProducts] = useState([]);
  const [original, setOriginal] = useState(null);
  const [sriLoading, setSriLoading] = useState(false);
  const [sriError, setSriError] = useState('');
  const [sriInfo, setSriInfo] = useState(null);
  const [contactReloadKey, setContactReloadKey] = useState(0);
  const [form, setForm] = useState(() => ({
    ...initialForm(),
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

  useEffect(() => {
    if (isEdit) return;
    const contactId = searchParams.get('contacto');
    if (contactId) setForm((p) => ({ ...p, contact: contactId }));
  }, [isEdit, searchParams]);

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }));

  const handleDateChange = (value) => setForm((p) => {
    const prevAuto = Number(p.paymentTerms) > 0 && p.date ? addDays(p.date, p.paymentTerms) : '';
    const shouldAuto = !p.dueDate || p.dueDate === prevAuto;
    return {
      ...p,
      date: value,
      ...(shouldAuto && Number(p.paymentTerms) > 0 && value
        ? { dueDate: addDays(value, p.paymentTerms) }
        : {}),
    };
  });

  const handlePaymentTermsChange = (value) => setForm((p) => {
    const prevAuto = Number(p.paymentTerms) > 0 && p.date ? addDays(p.date, p.paymentTerms) : '';
    const shouldAuto = !p.dueDate || p.dueDate === prevAuto;
    const days = Number(value) || 0;
    return {
      ...p,
      paymentTerms: value,
      ...(shouldAuto && days > 0 && p.date ? { dueDate: addDays(p.date, days) } : {}),
    };
  });

  const discardDraft = () => {
    draft.discard();
    setForm(initialForm());
    setItems(initialItems());
    setError('');
    setSriError('');
    setSriInfo(null);
  };

  useEffect(() => {
    api.get('/products', { params: { limit: 500, active: 'true' } })
      .then(({ data }) => setProducts(data?.data || []))
      .catch(() => {});
  }, [activeCompany?._id]);

  useEffect(() => {
    if (!isEdit) return;
    let alive = true;
    setLoading(true);
    api.get(`/invoices/${id}`)
      .then(({ data }) => {
        if (!alive) return;
        setOriginal(data);
        setForm({
          date: dateInput(data.date),
          dueDate: dateInput(data.dueDate),
          contact: data.contact?._id || data.contact || '',
          paymentMethod: data.paymentMethod || 'cash',
          paymentTerms: data.paymentTerms || 0,
          notes: data.notes || '',
          internalNotes: data.internalNotes || '',
          tags: (data.tags || []).join(', '),
          deliveryDate: dateInput(data.deliveryDate),
          shippingAddress: data.shippingAddress || '',
          codSustento: data.codSustento || '01',
          tipoComprobante: data.tipoComprobante || '01',
          manualInvoiceNumber: data.manualInvoiceNumber || '',
          numeroAutorizacion: data.numeroAutorizacion || data.claveAcceso || '',
        });
        setItems(
          (data.items || []).map((it, idx) => ({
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
            _key: `existing-${idx}`,
          }))
        );
      })
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [id, isEdit]);

  const locked = isEdit && (['authorized', 'sent', 'cancelled'].includes(original?.status) || ['authorized', 'sent', 'cancelled'].includes(original?.sriStatus));
  const itemsLocked = locked || (isEdit && isPurchase);
  const totals = useMemo(() => computeItemTotals(items), [items]);

  const addDefaultProduct = (product) => {
    const linePrice = isPurchase
      ? Number(product.unitCost) || Number(product.lastCost) || Number(product.price) || 0
      : Number(product.price) || 0;
    setItems((prev) => [
      ...prev.filter((it) => it.description || Number(it.unitPrice) > 0 || Number(it.quantity) !== 1),
      emptyItem({
        product: product._id,
        productCode: product.code || '',
        description: product.name,
        unit: product.unit || 'Unidad',
        unitPrice: linePrice,
        taxRate: product.taxRate ?? 15,
      }),
    ]);
  };

  const handleProductCreated = (product) => {
    if (!product?._id) return;
    setProducts((prev) =>
      prev.some((p) => String(p._id) === String(product._id)) ? prev : [...prev, product]
    );
  };

  const lookupSriInvoice = async () => {
    const clave = onlyDigits(form.numeroAutorizacion);
    if (!/^\d{49}$/.test(clave)) {
      setSriError('El número de autorización o clave de acceso debe tener 49 dígitos.');
      return;
    }
    setSriLoading(true);
    setSriError('');
    setSriInfo(null);
    try {
      const { data } = await api.get(`/sri/comprobante/${clave}`);
      const comp = data.comprobante || {};
      const prov = data.proveedor || {};
      const emisor = comp.emisor || {};

      let contactId = '';
      let contactNotice = '';
      const rucProveedor = String(prov.ruc || emisor.ruc || '').trim();
      if (rucProveedor) {
        try {
          const { data: list } = await api.get('/contacts', {
            params: { search: rucProveedor, limit: 10 },
          });
          const found = (list?.data || []).find(
            (c) => String(c.taxId || '') === rucProveedor
          );
          if (found) {
            contactId = found._id;
            if (!['supplier', 'both'].includes(found.type)) {
              await api.put(`/contacts/${found._id}`, { type: 'both' });
              setContactReloadKey((k) => k + 1);
              contactNotice = `El contacto "${found.name}" existía como cliente y se habilitó también como proveedor.`;
            }
          } else {
            const structuredAddress = {};
            if (prov.provincia) structuredAddress.provincia = prov.provincia;
            if (prov.canton) structuredAddress.canton = String(prov.canton).slice(0, 100);
            if (prov.parroquia) structuredAddress.parroquia = String(prov.parroquia).slice(0, 100);
            if (prov.calle) structuredAddress.callePrincipal = String(prov.calle).slice(0, 200);
            const contactPayload = {
              name: String(prov.razonSocial || emisor.razonSocial || `Proveedor ${rucProveedor}`).slice(0, 200),
              type: 'supplier',
              taxType: '04',
              taxId: rucProveedor,
              tradeName: String(prov.nombreComercial || emisor.nombreComercial || '').slice(0, 200),
              address: String(prov.direccion || emisor.dirMatriz || '').slice(0, 500),
              ...(Object.keys(structuredAddress).length > 0 ? { structuredAddress } : {}),
              isRimpe: Boolean(prov.isRimpe),
              rimpeType: prov.rimpeType || 'ninguno',
              isSpecialTaxpayer: Boolean(prov.contribuyenteEspecial),
              isRetentionAgent: Boolean(prov.agenteRetencion),
              ...(prov.isRimpe ? { retentionRate: 0 } : {}),
            };
            const { data: created } = await api.post('/contacts', contactPayload);
            contactId = created._id;
            setContactReloadKey((k) => k + 1);
            contactNotice = `Proveedor "${created.name}" creado automáticamente con los datos del SRI.`;
          }
        } catch (contactErr) {
          contactNotice = `No se pudo registrar automáticamente el proveedor: ${errorMessage(contactErr)}`;
        }
      }

      setForm((prev) => ({
        ...prev,
        ...(contactId ? { contact: contactId } : {}),
        manualInvoiceNumber: comp.numero || prev.manualInvoiceNumber,
        numeroAutorizacion: data.numeroAutorizacion || data.claveAcceso || clave,
        date: comp.fechaEmision || prev.date,
        paymentMethod: comp.formaPago || prev.paymentMethod,
      }));

      const sriItems = (comp.items || [])
        .filter((it) => String(it.description || '').trim())
        .map((it) => emptyItem({
          productCode: it.productCode || '',
          description: String(it.description || '').trim(),
          unit: it.unit || 'Unidad',
          quantity: it.quantity ?? 1,
          unitPrice: it.unitPrice ?? 0,
          discount: it.discount ?? 0,
          taxRate: it.taxRate ?? 0,
        }));
      if (sriItems.length > 0) setItems(sriItems);

      setSriInfo({ ...data, contactNotice });
      toast.success(`Factura ${comp.numero || clave.slice(-9)} cargada desde el SRI.`);
      if (contactNotice) toast.info(contactNotice);
    } catch (err) {
      const msg = errorMessage(err);
      setSriError(msg);
      toast.error(msg);
    } finally {
      setSriLoading(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.contact) {
      setError('Selecciona un contacto (cliente o proveedor) para el comprobante.');
      return;
    }
    if (!form.date) {
      setError('Indica la fecha de emisión.');
      return;
    }
    // Enviar solo los campos que acepta la API de facturas (sin weight,
    // lotNumber ni expiryDate, que son propios de guías de remisión).
    const cleanItems = stripLineKeys(items)
      .filter((it) => String(it.description || '').trim() && Number(it.quantity) > 0)
      .map((it) => ({
        product: it.product || undefined,
        productCode: (it.productCode || '').trim() || undefined,
        description: String(it.description || '').trim(),
        unit: it.unit || 'Unidad',
        quantity: Number(it.quantity),
        unitPrice: Number(it.unitPrice) || 0,
        discount: Number(it.discount) || 0,
        taxRate: Number(it.taxRate) || 0,
      }));
    if (!isEdit || !isPurchase) {
      if (cleanItems.length === 0) {
        setError('Agrega al menos una línea con descripción y cantidad mayor a cero.');
        return;
      }
    }
    if (cleanItems.some((it) => Number(it.unitPrice) < 0)) {
      setError('El precio unitario no puede ser negativo.');
      return;
    }
    if (form.dueDate && form.dueDate < form.date) {
      setError('La fecha de vencimiento no puede ser anterior a la fecha de emisión.');
      return;
    }

    const payload = {
      date: form.date,
      dueDate: form.dueDate || undefined,
      paymentMethod: form.paymentMethod,
      paymentTerms: Number(form.paymentTerms) || 0,
      notes: form.notes.trim(),
      internalNotes: form.internalNotes.trim(),
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      deliveryDate: form.deliveryDate || undefined,
      shippingAddress: form.shippingAddress.trim(),
      codSustento: form.codSustento,
      tipoComprobante: form.tipoComprobante,
      ...(isPurchase
        ? {
            manualInvoiceNumber: (form.manualInvoiceNumber || '').trim(),
            numeroAutorizacion: onlyDigits(form.numeroAutorizacion).slice(0, 49),
          }
        : {}),
    };
    if (!isEdit) {
      payload.type = type;
      payload.contact = form.contact;
      payload.items = cleanItems;
    } else if (!isPurchase) {
      // En ventas se pueden editar los ítems mientras la factura siga editable.
      payload.items = cleanItems;
    }

    setSaving(true);
    try {
      let saved;
      if (isEdit) {
        const { data } = await api.put(`/invoices/${id}`, payload);
        saved = data;
        toast.success('Factura actualizada correctamente.');
      } else {
        const { data } = await api.post('/invoices', payload);
        saved = data;
        toast.success(
          isPurchase
            ? 'Factura de compra registrada correctamente.'
            : 'Factura de venta creada en borrador. Ya puedes emitirla al SRI.'
        );
      }
      if (saved?.accountingWarning) {
        toast.info(`Aviso contable: ${saved.accountingWarning}`);
      }
      draft.clear();
      navigate(`${isPurchase ? '/compras' : '/facturas'}/${saved._id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <>
        <PageHeader title={isEdit ? 'Editar factura' : isPurchase ? 'Registrar factura de compra' : 'Nueva factura de venta'} />
        <div className="loading-inline"><Spinner /> Cargando comprobante…</div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={isEdit ? `Editar factura ${original?.number || ''}` : isPurchase ? 'Registrar factura de compra' : 'Nueva factura de venta'}
        subtitle={
          isPurchase
            ? 'Ingresa los datos del comprobante recibido de tu proveedor. El IVA de compras se registra como crédito tributario.'
            : 'Completa los datos del cliente, los ítems y las condiciones de pago. La factura se guarda como borrador hasta que la emitas al SRI.'
        }
        onBack={() => navigate(isPurchase ? '/compras' : '/facturas')}
        backLabel="Volver a facturas"
      />

      {!isEdit && (
        <DraftNotice restored={draft.restored} savedAt={draft.savedAt} onDiscard={discardDraft} />
      )}

      {locked && (
        <Alert tone="warning" icon={AlertTriangle} title="Esta factura ya no se puede editar" style={{ marginBottom: 14 }}>
          {original?.sriStatus === 'authorized'
            ? 'La factura está autorizada por el SRI. Para corregirla debes emitir una nota de crédito.'
            : 'El comprobante fue enviado al SRI o está anulado. Solo puedes consultarlo.'}
        </Alert>
      )}
      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <form onSubmit={submit} noValidate>
        {isPurchase && (
          <Card style={{ marginBottom: 16 }}>
            <CardBody>
              <div className="form-section-title">Factura recibida / Consulta SRI</div>
              <div className="form-section-desc">
                Ingresa el número de autorización o clave de acceso de 49 dígitos que consta en la factura del proveedor y pulsa «Consultar SRI» para precargar el comprobante, los ítems y los datos del proveedor. También puedes completar el número de factura y la autorización manualmente.
              </div>
              <div className="form-grid">
                <Field
                  label="Número de autorización (SRI)"
                  optional
                  hint="Clave de acceso de 49 dígitos impresa en la factura del proveedor. Se guarda como número de autorización del comprobante."
                  className="span-2"
                >
                  <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                    <Input
                      value={form.numeroAutorizacion}
                      onChange={(e) => {
                        set('numeroAutorizacion', onlyDigits(e.target.value).slice(0, 49));
                        setSriError('');
                        setSriInfo(null);
                      }}
                      inputMode="numeric"
                      maxLength={49}
                      placeholder="Pega la clave de acceso de 49 dígitos"
                      disabled={locked}
                      style={{ flex: '1 1 260px' }}
                    />
                    <Button
                      variant="secondary"
                      icon={Search}
                      onClick={lookupSriInvoice}
                      loading={sriLoading}
                      disabled={locked || (isEdit && isPurchase)}
                    >
                      Consultar SRI
                    </Button>
                  </div>
                </Field>
                <Field
                  label="Número de factura manual"
                  optional
                  hint="Número impreso por el proveedor (ej. 001-001-000000123). La numeración interna de compras se sigue asignando automáticamente."
                >
                  <Input
                    value={form.manualInvoiceNumber}
                    onChange={(e) => set('manualInvoiceNumber', e.target.value)}
                    maxLength={50}
                    placeholder="001-001-000000123"
                    disabled={locked}
                  />
                </Field>
              </div>
              {sriError && (
                <Alert tone="danger" style={{ marginTop: 12 }}>{sriError}</Alert>
              )}
              {sriInfo && (
                <Alert tone="success" title="Factura cargada desde el SRI" style={{ marginTop: 12 }}>
                  <div>
                    <strong>{sriInfo.comprobante?.numero || sriInfo.numeroAutorizacion || 'Comprobante'}</strong>
                    {sriInfo.proveedor?.razonSocial
                      ? ` · ${sriInfo.proveedor.razonSocial}`
                      : ''}
                    {sriInfo.proveedor?.ruc ? ` (${sriInfo.proveedor.ruc})` : ''}
                    {sriInfo.proveedor?.estado ? ` · Estado: ${sriInfo.proveedor.estado}` : ''}
                  </div>
                  <div className="small" style={{ marginTop: 4 }}>
                    Fecha: {formatDate(sriInfo.comprobante?.fechaEmision) || '—'}
                    {' · '}Total SRI: {money(sriInfo.comprobante?.total || 0)}
                    {' · '}Ítems: {(sriInfo.comprobante?.items || []).length}
                    {sriInfo.fechaAutorizacion
                      ? ` · Autorizada: ${formatDate(sriInfo.fechaAutorizacion)}`
                      : ''}
                  </div>
                  {sriInfo.contactNotice && (
                    <div className="xsmall" style={{ marginTop: 4 }}>{sriInfo.contactNotice}</div>
                  )}
                </Alert>
              )}
            </CardBody>
          </Card>
        )}

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Datos generales</div>
            <div className="form-section-desc">
              Identifican el comprobante y al tercero. La numeración se asigna automáticamente con el establecimiento y punto de emisión de la empresa.
            </div>
            <div className="form-grid">
              <Field
                label={isPurchase ? 'Proveedor' : 'Cliente'}
                required
                hint={
                  isPurchase
                    ? 'Proveedor que emitió la factura de compra. Si no existe, créalo aquí mismo.'
                    : 'Persona o empresa que recibe la factura. Su RUC/cédula y datos se copian al XML del SRI.'
                }
              >
                <ContactPicker
                  value={form.contact}
                  onChange={(v) => set('contact', v)}
                  role={isPurchase ? 'supplier' : 'client'}
                  disabled={locked || isEdit}
                  reloadKey={contactReloadKey}
                />
              </Field>
              <Field
                label="Fecha de emisión"
                required
                hint="Fecha en que se emite el comprobante. El SRI admite fechas desde 10 años atrás hasta un mes adelante."
              >
                <Input type="date" value={form.date} onChange={(e) => handleDateChange(e.target.value)} max={todayISO()} disabled={locked} />
              </Field>
              <Field
                label="Fecha de vencimiento"
                optional
                hint="Fecha límite para el pago. Si el pago es inmediato puedes dejarla vacía. No puede ser anterior a la emisión."
              >
                <Input type="date" value={form.dueDate} min={form.date || undefined} onChange={(e) => set('dueDate', e.target.value)} disabled={locked} />
              </Field>
              <Field
                label="Forma de pago"
                hint="Cómo se cancela el comprobante: efectivo, transferencia, tarjeta, crédito (plazo), cheque u otro."
              >
                <Select value={form.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value)} disabled={locked}>
                  {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </Select>
              </Field>
              <Field
                label="Días de crédito"
                hint="Plazo en días cuando la forma de pago es crédito (0 = pago inmediato). Ayuda a calcular vencimientos y cartera."
              >
                <Input
                  type="number"
                  min="0"
                  max="365"
                  value={form.paymentTerms}
                  onChange={(e) => handlePaymentTermsChange(e.target.value)}
                  disabled={locked}
                />
              </Field>
              <Field
                label="Etiquetas"
                optional
                hint="Palabras clave separadas por coma para clasificar y filtrar el comprobante (ej. proyecto, sucursal, importación)."
              >
                <Input value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="proyecto, sucursal" disabled={locked} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Ítems / detalle</div>
            <div className="form-section-desc">
              {isPurchase
                ? 'Detalla los bienes o servicios recibidos. El IVA de cada línea se usa para el crédito tributario y el ATS.'
                : 'Detalla cada bien o servicio vendido. Puedes vincular un producto para completar código, unidad, precio y tarifa de IVA.'}
            </div>
            {itemsLocked && isEdit && isPurchase && (
              <Alert tone="info" style={{ marginBottom: 12 }}>
                En facturas de compra los ítems quedan bloqueados al momento de registrarlos, porque afectan el costo promedio del inventario.
              </Alert>
            )}
            {products.length > 0 && !itemsLocked && (
              <div className="row gap-8 mb-12" style={{ flexWrap: 'wrap' }}>
                <span className="small muted">Agregar rápido desde catálogo:</span>
                {products.slice(0, 5).map((p) => (
                  <Button key={p._id} variant="secondary" size="sm" onClick={() => addDefaultProduct(p)}>
                    + {p.name.slice(0, 28)}
                  </Button>
                ))}
              </div>
            )}
            <LineItemsEditor
              items={items}
              onChange={setItems}
              products={itemsLocked ? [] : products}
              disabled={itemsLocked}
              priceField={isPurchase ? 'unitCost' : 'price'}
              priceLabel={isPurchase ? 'Costo unitario' : 'Precio unitario'}
              onProductCreated={handleProductCreated}
              productPlaceholder={
                isPurchase
                  ? 'Seleccionar o crear producto a inventariar…'
                  : 'Seleccionar o crear producto…'
              }
            />
            <div className="mt-16">
              <TotalsBox items={items} />
            </div>
            {totals.subtotal > 0 && (
              <div className="xsmall muted mt-8" style={{ textAlign: 'right' }}>
                El servidor recalcula los totales al guardar para coincidir con el XML del SRI.
              </div>
            )}
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Envío, notas y datos SRI</div>
            <div className="form-section-desc">
              Información opcional de entrega y trazabilidad. CodSustento y TipoComprobante se usan en el ATS de compras.
            </div>
            <div className="form-grid">
              <Field label="Fecha de entrega" optional hint="Fecha en que se entregan los bienes o servicios (logística).">
                <Input type="date" value={form.deliveryDate} onChange={(e) => set('deliveryDate', e.target.value)} disabled={locked} />
              </Field>
              <Field label="Dirección de envío" optional hint="Dirección donde se entrega la mercadería. Aparece en el detalle interno y puede usarse en guías de remisión." className="span-2">
                <Input value={form.shippingAddress} onChange={(e) => set('shippingAddress', e.target.value)} maxLength={500} disabled={locked} />
              </Field>
              <Field label="Código de sustento (ATS)" hint="Tipo de comprobante que sustenta la transacción para el ATS. En ventas normalmente 01 (Factura).">
                <Select value={form.codSustento} onChange={(e) => set('codSustento', e.target.value)} disabled={locked}>
                  {SUSTENTO_CODES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </Select>
              </Field>
              <Field label="Tipo de comprobante (ATS)" hint="Código del tipo de comprobante para el ATS. Para facturas usa 01.">
                <Select value={form.tipoComprobante} onChange={(e) => set('tipoComprobante', e.target.value)} disabled={locked}>
                  {SUSTENTO_CODES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </Select>
              </Field>
              <Field label="Notas para el cliente" optional hint="Texto visible en el RIDE y en el correo enviado al cliente (observaciones, condiciones)." className="span-2">
                <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={3} maxLength={2000} disabled={locked} />
              </Field>
              <Field label="Notas internas" optional hint="Solo las ve tu equipo; no se imprimen en el RIDE ni se envían al cliente." className="span-2">
                <Textarea value={form.internalNotes} onChange={(e) => set('internalNotes', e.target.value)} rows={3} maxLength={2000} disabled={locked} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <div className="form-actions">
          <Button variant="secondary" icon={X} onClick={() => navigate(isPurchase ? '/compras' : '/facturas')} disabled={saving}>
            Cancelar
          </Button>
          {!locked && (
            <Button variant="primary" type="submit" icon={Save} loading={saving}>
              {isEdit ? 'Guardar cambios' : isPurchase ? 'Registrar compra' : 'Guardar borrador'}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
