import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Save, X } from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Button, Card, CardBody, Checkbox, DraftNotice, Field, Input, PageHeader, Select, Spinner, Textarea,
} from '../components/ui';
import ContactPicker from '../components/ContactPicker';
import {
  LineItemsEditor, SearchableSelect, TotalsBox, emptyItem, stripLineKeys,
} from '../components/shared';
import {
  EC_PROVINCES, MOTIVOS_TRASLADO, TAX_TYPES, dateInput, formatDate, money, todayISO,
} from '../lib/format';
import { draftKey, loadDraft, useDraft } from '../hooks/useDraft';

const toLocalDateTime = (value, fallbackTime = '') => {
  if (!value) return fallbackTime;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return fallbackTime;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
};

const CARRIER_TAX_TYPES = TAX_TYPES.filter((t) => ['04', '05', '06', '07', '08'].includes(t.value));

const emptyForm = () => ({
  date: todayISO(),
  contact: '',
  motivoTraslado: '01',
  motivoTrasladoDescripcion: '',
  fechaInicioTransporte: `${todayISO()}T09:00`,
  fechaFinTransporte: `${todayISO()}T17:00`,
  transportistaPropio: true,
  transportista: {
    tipoIdentificacion: '04',
    ruc: '',
    razonSocial: '',
    direccion: '',
    email: '',
    telefono: '',
    placa: '',
  },
  vehiculo: {
    placa: '',
    marca: '',
    modelo: '',
    anio: '',
    color: '',
    tipo: '',
  },
  ruta: {
    puntoPartida: { direccion: '', establecimiento: '', provincia: '', canton: '' },
    puntoLlegada: { direccion: '', establecimiento: '', provincia: '', canton: '', contacto: '', telefono: '' },
  },
  invoice: '',
  manualRef: { number: '', date: '', numeroAutorizacion: '' },
  documentoAduanero: { tipo: '', numero: '', fecha: '', regimen: '' },
  notes: '',
  internalNotes: '',
});

const guideItem = (it, idx = 0) => ({
  ...emptyItem({
    product: it.product?._id || it.product || '',
    productCode: it.productCode || '',
    description: it.description || '',
    unit: it.unit || 'Unidad',
    quantity: it.quantity ?? 1,
    unitPrice: it.unitPrice ?? 0,
    weight: it.weight ?? 0,
    lotNumber: it.lotNumber || '',
    expiryDate: it.expiryDate ? dateInput(it.expiryDate) : '',
  }),
  _key: `guide-item-${idx}-${Math.random().toString(36).slice(2, 6)}`,
});

const restoreGuideForm = (saved) => {
  const base = emptyForm();
  if (!saved || typeof saved !== 'object') return base;
  return {
    ...base,
    ...saved,
    transportista: { ...base.transportista, ...(saved.transportista || {}) },
    vehiculo: { ...base.vehiculo, ...(saved.vehiculo || {}) },
    ruta: {
      puntoPartida: { ...base.ruta.puntoPartida, ...(saved.ruta?.puntoPartida || {}) },
      puntoLlegada: { ...base.ruta.puntoLlegada, ...(saved.ruta?.puntoLlegada || {}) },
    },
    manualRef: { ...base.manualRef, ...(saved.manualRef || {}) },
    documentoAduanero: { ...base.documentoAduanero, ...(saved.documentoAduanero || {}) },
  };
};

export default function RemissionGuideForm() {
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const isEdit = Boolean(id);
  const { activeCompany } = useCompany();
  const toast = useToast();

  const draftStorageKey = draftKey('remission-guide', activeCompany?._id, isEdit ? id : 'new');
  const savedDraft = !isEdit ? loadDraft(draftStorageKey) : null;

  const [form, setForm] = useState(() => restoreGuideForm(savedDraft?.data?.form));
  const [items, setItems] = useState(() => {
    const saved = savedDraft?.data?.items;
    return Array.isArray(saved) && saved.length > 0
      ? saved.map((it, idx) => guideItem(it, idx))
      : [emptyItem({ weight: 0 })];
  });
  const [original, setOriginal] = useState(null);
  const [products, setProducts] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const draft = useDraft(draftStorageKey, { form, items }, { enabled: !isEdit });

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }));
  const setNested = (section, key, value) => setForm((p) => ({ ...p, [section]: { ...p[section], [key]: value } }));
  const setRuta = (point, key, value) =>
    setForm((p) => ({ ...p, ruta: { ...p.ruta, [point]: { ...p.ruta[point], [key]: value } } }));

  const discardDraft = () => {
    draft.discard();
    setForm(emptyForm());
    setItems([emptyItem({ weight: 0 })]);
    setError('');
  };

  useEffect(() => {
    Promise.all([
      api.get('/products', { params: { limit: 500, active: 'true' } }),
      api.get('/invoices', { params: { type: 'sale', limit: 100 } }),
    ])
      .then(([pRes, iRes]) => {
        setProducts(pRes.data?.data || []);
        setInvoices((iRes.data?.data || []).filter((i) => i.status !== 'cancelled'));
      })
      .catch(() => {});
  }, [activeCompany?._id]);

  const applyInvoice = useCallback((inv, fillContact = true, fillItems = false) => {
    setForm((p) => ({
      ...p,
      ...(fillContact && inv.contact?._id ? { contact: inv.contact._id } : {}),
      invoice: inv._id || '',
      manualRef: {
        number: inv.number || '',
        date: dateInput(inv.date),
        numeroAutorizacion: inv.numeroAutorizacion || '',
      },
      ruta: {
        ...p.ruta,
        puntoLlegada: {
          ...p.ruta.puntoLlegada,
          ...(fillContact && inv.buyerSnapshot?.address && !p.ruta.puntoLlegada.direccion
            ? { direccion: inv.buyerSnapshot.address }
            : {}),
        },
      },
    }));
    if (fillItems && inv.items?.length) {
      setItems(inv.items.map((it, idx) => guideItem({ ...it, weight: 0 }, idx)));
    }
  }, []);

  useEffect(() => {
    if (isEdit) return;
    const facturaId = searchParams.get('factura');
    if (!facturaId) return;
    api.get(`/invoices/${facturaId}`)
      .then(({ data }) => applyInvoice(data, true, true))
      .catch(() => {});
  }, [isEdit, searchParams, applyInvoice]);

  useEffect(() => {
    if (!isEdit) return undefined;
    let alive = true;
    setLoading(true);
    api.get(`/remission-guides/${id}`)
      .then(({ data }) => {
        if (!alive) return;
        setOriginal(data);
        const contactId = data.contact?._id || data.contact || '';
        const t = data.transportista || {};
        const v = data.vehiculo || {};
        const r = data.ruta || {};
        setForm({
          date: dateInput(data.date) || todayISO(),
          contact: contactId,
          motivoTraslado: data.motivoTraslado || '01',
          motivoTrasladoDescripcion: data.motivoTrasladoDescripcion || '',
          fechaInicioTransporte: toLocalDateTime(data.fechaInicioTransporte, `${todayISO()}T09:00`),
          fechaFinTransporte: toLocalDateTime(data.fechaFinTransporte, `${todayISO()}T17:00`),
          transportistaPropio: data.transportistaPropio !== false,
          transportista: {
            tipoIdentificacion: t.tipoIdentificacion || '04',
            ruc: t.ruc || '',
            razonSocial: t.razonSocial || '',
            direccion: t.direccion || '',
            email: t.email || '',
            telefono: t.telefono || '',
            placa: t.placa || '',
          },
          vehiculo: {
            placa: v.placa || '',
            marca: v.marca || '',
            modelo: v.modelo || '',
            anio: v.anio ?? '',
            color: v.color || '',
            tipo: v.tipo || '',
          },
          ruta: {
            puntoPartida: {
              direccion: r.puntoPartida?.direccion || '',
              establecimiento: r.puntoPartida?.establecimiento || '',
              provincia: r.puntoPartida?.provincia || '',
              canton: r.puntoPartida?.canton || '',
            },
            puntoLlegada: {
              direccion: r.puntoLlegada?.direccion || '',
              establecimiento: r.puntoLlegada?.establecimiento || '',
              provincia: r.puntoLlegada?.provincia || '',
              canton: r.puntoLlegada?.canton || '',
              contacto: r.puntoLlegada?.contacto || '',
              telefono: r.puntoLlegada?.telefono || '',
            },
          },
          invoice: data.invoice?._id || data.invoice || data.invoiceRef?.invoice?._id || data.invoiceRef?.invoice || '',
          manualRef: {
            number: data.invoiceRef?.number || '',
            date: data.invoiceRef?.date ? dateInput(data.invoiceRef.date) : '',
            numeroAutorizacion: data.invoiceRef?.numeroAutorizacion || '',
          },
          documentoAduanero: {
            tipo: data.documentoAduanero?.tipo || '',
            numero: data.documentoAduanero?.numero || '',
            fecha: data.documentoAduanero?.fecha ? dateInput(data.documentoAduanero.fecha) : '',
            regimen: data.documentoAduanero?.regimen || '',
          },
          notes: data.notes || '',
          internalNotes: data.internalNotes || '',
        });
        setItems((data.items || []).map((it, idx) => guideItem(it, idx)));
      })
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [id, isEdit]);

  const locked = isEdit && !['pending', 'error', 'returned'].includes(original?.sriStatus);

  const invoiceOptions = useMemo(
    () =>
      invoices.map((inv) => ({
        value: inv._id,
        label: `${inv.number} · ${inv.contact?.name || inv.buyerSnapshot?.name || 'Sin contacto'}`,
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
      .then(({ data }) => applyInvoice(data, true, false))
      .catch(() => set('invoice', invId));
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.contact) {
      setError('Selecciona el destinatario de la guía (quien recibe la mercadería).');
      return;
    }
    if (!form.fechaInicioTransporte || !form.fechaFinTransporte) {
      setError('Indica la fecha y hora de inicio y fin del traslado.');
      return;
    }
    if (new Date(form.fechaFinTransporte) < new Date(form.fechaInicioTransporte)) {
      setError('La fecha de fin del traslado no puede ser anterior a la fecha de inicio.');
      return;
    }
    if (form.motivoTraslado === '08' && !form.motivoTrasladoDescripcion.trim()) {
      setError('Describe el motivo de traslado cuando eliges «Otros motivos».');
      return;
    }
    if (form.motivoTraslado === '04' && !form.documentoAduanero.numero.trim()) {
      setError('Para importación/exportación debes indicar el número del documento aduanero.');
      return;
    }
    if (!form.ruta.puntoPartida.direccion.trim()) {
      setError('Indica la dirección de partida.');
      return;
    }
    if (!form.ruta.puntoLlegada.direccion.trim()) {
      setError('Indica la dirección de llegada.');
      return;
    }
    if (!form.transportistaPropio) {
      if (!form.transportista.ruc.trim() || !form.transportista.razonSocial.trim()) {
        setError('El transportista externo requiere identificación/RUC y razón social.');
        return;
      }
    }
    const cleanItems = stripLineKeys(items)
      .filter((it) => String(it.description || '').trim() && Number(it.quantity) > 0)
      .map((it) => ({
        product: it.product || undefined,
        productCode: it.productCode || undefined,
        description: it.description.trim(),
        unit: it.unit || 'Unidad',
        quantity: Number(it.quantity),
        unitPrice: Number(it.unitPrice) || 0,
        weight: Number(it.weight) || 0,
        lotNumber: it.lotNumber?.trim() || undefined,
        expiryDate: it.expiryDate || undefined,
      }));
    if (cleanItems.length === 0) {
      setError('Agrega al menos un ítem con descripción y cantidad.');
      return;
    }

    const stripEmpty = (obj) =>
      Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== '' && v !== null && v !== undefined));

    const payload = {
      date: form.date,
      contact: form.contact,
      motivoTraslado: form.motivoTraslado,
      motivoTrasladoDescripcion: form.motivoTrasladoDescripcion.trim(),
      fechaInicioTransporte: new Date(form.fechaInicioTransporte).toISOString(),
      fechaFinTransporte: new Date(form.fechaFinTransporte).toISOString(),
      transportistaPropio: form.transportistaPropio,
      transportista: form.transportistaPropio
        ? undefined
        : stripEmpty({
            ...form.transportista,
            ruc: form.transportista.ruc.trim(),
            razonSocial: form.transportista.razonSocial.trim(),
          }),
      vehiculo: stripEmpty({
        ...form.vehiculo,
        placa: form.vehiculo.placa.trim().toUpperCase(),
        anio: form.vehiculo.anio ? Number(form.vehiculo.anio) : undefined,
      }),
      ruta: {
        puntoPartida: stripEmpty({
          ...form.ruta.puntoPartida,
          direccion: form.ruta.puntoPartida.direccion.trim(),
        }),
        puntoLlegada: stripEmpty({
          ...form.ruta.puntoLlegada,
          direccion: form.ruta.puntoLlegada.direccion.trim(),
        }),
      },
      items: cleanItems,
      notes: form.notes.trim(),
      internalNotes: form.internalNotes.trim(),
    };

    if (form.invoice) {
      payload.invoice = form.invoice;
    } else if (form.manualRef.number.trim() && form.manualRef.date) {
      payload.invoiceRef = {
        number: form.manualRef.number.trim(),
        date: form.manualRef.date,
        numeroAutorizacion: form.manualRef.numeroAutorizacion.trim() || undefined,
      };
    }
    if (form.motivoTraslado === '04') {
      payload.documentoAduanero = stripEmpty({
        ...form.documentoAduanero,
        numero: form.documentoAduanero.numero.trim(),
      });
    }

    setSaving(true);
    try {
      let saved;
      if (isEdit) {
        const { data } = await api.put(`/remission-guides/${id}`, payload);
        saved = data;
        toast.success('Guía de remisión actualizada correctamente.');
      } else {
        const { data } = await api.post('/remission-guides', payload);
        saved = data;
        toast.success('Guía de remisión creada. Ya puedes emitirla al SRI.');
      }
      draft.clear();
      navigate(`/guias-remision/${saved?._id || id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <>
        <PageHeader title="Editar guía de remisión" onBack={() => navigate('/guias-remision')} backLabel="Volver" />
        <div className="loading-inline"><Spinner /> Cargando guía…</div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={isEdit ? `Editar guía ${original?.number || ''}` : 'Nueva guía de remisión'}
        subtitle="La guía respalda el traslado de mercaderías. Completa destinatario, motivo, transportista, vehículo, ruta e ítems. Se guarda como borrador hasta emitirla al SRI."
        onBack={() => navigate('/guias-remision')}
        backLabel="Volver a guías de remisión"
      />

      {!isEdit && (
        <DraftNotice restored={draft.restored} savedAt={draft.savedAt} onDiscard={discardDraft} />
      )}

      {locked && (
        <Alert tone="warning" title="Esta guía ya no se puede editar" style={{ marginBottom: 14 }}>
          Solo se pueden editar guías en estado pendiente, devuelta o con error de envío al SRI.
        </Alert>
      )}
      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <form onSubmit={submit} noValidate>
        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Datos generales</div>
            <div className="form-section-desc">
              Identifican la guía, el destinatario y el motivo del traslado según el catálogo del SRI.
            </div>
            <div className="form-grid">
              <Field label="Destinatario" required hint="Persona o empresa que recibe la mercadería. Se usa su nombre, RUC y dirección como punto de llegada.">
                <ContactPicker value={form.contact} onChange={(v) => set('contact', v)} disabled={locked} />
              </Field>
              <Field label="Fecha de emisión" required hint="Fecha de emisión de la guía. No puede ser anterior a la fecha del comprobante que la sustenta.">
                <Input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} max={todayISO()} disabled={locked} />
              </Field>
              <Field label="Motivo de traslado" required hint="Razón del movimiento de mercaderías según catálogo SRI: venta, traslado entre establecimientos, compra, importación, devolución, etc.">
                <Select value={form.motivoTraslado} onChange={(e) => set('motivoTraslado', e.target.value)} disabled={locked}>
                  {MOTIVOS_TRASLADO.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </Select>
              </Field>
              {(form.motivoTraslado === '08' || form.motivoTrasladoDescripcion) && (
                <Field
                  label="Descripción del motivo"
                  required={form.motivoTraslado === '08'}
                  hint="Obligatoria cuando el motivo es «Otros motivos de traslado». Describe brevemente la razón del traslado."
                  className="span-2"
                >
                  <Input value={form.motivoTrasladoDescripcion} onChange={(e) => set('motivoTrasladoDescripcion', e.target.value)} maxLength={300} disabled={locked} />
                </Field>
              )}
              <Field label="Inicio del traslado" required hint="Fecha y hora en que sale la mercadería de la dirección de partida.">
                <Input type="datetime-local" value={form.fechaInicioTransporte} onChange={(e) => set('fechaInicioTransporte', e.target.value)} disabled={locked} />
              </Field>
              <Field label="Fin del traslado" required hint="Fecha y hora estimada de llegada. Debe ser igual o posterior al inicio.">
                <Input type="datetime-local" value={form.fechaFinTransporte} min={form.fechaInicioTransporte || undefined} onChange={(e) => set('fechaFinTransporte', e.target.value)} disabled={locked} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Transportista y vehículo</div>
            <div className="form-section-desc">
              Si el transporte lo hace tu propia empresa, el SRI usa tus datos. Si usas un transportista externo, registra su identificación, razón social y placa.
            </div>
            <div style={{ marginBottom: 14 }}>
              <Checkbox
                label="Transportista propio (flota de la empresa)"
                description="Marca esta opción si el traslado lo realiza la propia empresa con sus vehículos."
                checked={form.transportistaPropio}
                onChange={(v) => set('transportistaPropio', v)}
                disabled={locked}
              />
            </div>
            {!form.transportistaPropio && (
              <div className="form-grid">
                <Field label="Tipo de identificación" required hint="Tipo de documento del transportista: RUC (04), cédula (05), pasaporte (06), consumidor final (07) o identificación del exterior (08).">
                  <Select value={form.transportista.tipoIdentificacion} onChange={(e) => setNested('transportista', 'tipoIdentificacion', e.target.value)} disabled={locked}>
                    {CARRIER_TAX_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </Select>
                </Field>
                <Field label="Identificación / RUC" required hint="Número de RUC o cédula del transportista externo, sin guiones.">
                  <Input value={form.transportista.ruc} onChange={(e) => setNested('transportista', 'ruc', e.target.value)} maxLength={20} disabled={locked} />
                </Field>
                <Field label="Razón social" required hint="Nombre o razón social del transportista tal como consta en su RUC.">
                  <Input value={form.transportista.razonSocial} onChange={(e) => setNested('transportista', 'razonSocial', e.target.value)} maxLength={300} disabled={locked} />
                </Field>
                <Field label="Placa del transportista" optional hint="Placa del vehículo asociado al transportista, si aplica.">
                  <Input value={form.transportista.placa} onChange={(e) => setNested('transportista', 'placa', e.target.value)} maxLength={10} disabled={locked} />
                </Field>
                <Field label="Dirección" optional hint="Dirección del transportista.">
                  <Input value={form.transportista.direccion} onChange={(e) => setNested('transportista', 'direccion', e.target.value)} maxLength={500} disabled={locked} />
                </Field>
                <Field label="Correo" optional hint="Correo del transportista.">
                  <Input type="email" value={form.transportista.email} onChange={(e) => setNested('transportista', 'email', e.target.value)} maxLength={200} disabled={locked} />
                </Field>
                <Field label="Teléfono" optional hint="Teléfono del transportista.">
                  <Input value={form.transportista.telefono} onChange={(e) => setNested('transportista', 'telefono', e.target.value)} maxLength={30} disabled={locked} />
                </Field>
              </div>
            )}
            <div className="form-grid mt-12">
              <Field label="Placa del vehículo" required={!form.transportistaPropio} hint="Placa del vehículo que transporta la mercadería. Obligatoria para transportista externo y al emitir.">
                <Input value={form.vehiculo.placa} onChange={(e) => setNested('vehiculo', 'placa', e.target.value.toUpperCase())} maxLength={10} disabled={locked} />
              </Field>
              <Field label="Marca" optional hint="Marca del vehículo (ej. Chevrolet, Toyota).">
                <Input value={form.vehiculo.marca} onChange={(e) => setNested('vehiculo', 'marca', e.target.value)} maxLength={100} disabled={locked} />
              </Field>
              <Field label="Modelo" optional hint="Modelo del vehículo.">
                <Input value={form.vehiculo.modelo} onChange={(e) => setNested('vehiculo', 'modelo', e.target.value)} maxLength={100} disabled={locked} />
              </Field>
              <Field label="Año" optional hint="Año de fabricación del vehículo.">
                <Input type="number" min="1900" max="2100" value={form.vehiculo.anio} onChange={(e) => setNested('vehiculo', 'anio', e.target.value)} disabled={locked} />
              </Field>
              <Field label="Color" optional hint="Color del vehículo.">
                <Input value={form.vehiculo.color} onChange={(e) => setNested('vehiculo', 'color', e.target.value)} maxLength={50} disabled={locked} />
              </Field>
              <Field label="Tipo" optional hint="Tipo de vehículo (camión, furgoneta, moto, etc.).">
                <Input value={form.vehiculo.tipo} onChange={(e) => setNested('vehiculo', 'tipo', e.target.value)} maxLength={50} disabled={locked} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Ruta de traslado</div>
            <div className="form-section-desc">
              El SRI exige la dirección de origen y destino. Puedes completar establecimiento, provincia y cantón para mayor precisión.
            </div>
            <div className="form-grid">
              <div style={{ gridColumn: '1 / -1' }} className="strong small">Punto de partida</div>
              <Field label="Dirección de partida" required hint="Calle, número y ciudad donde se recoge o sale la mercadería." className="span-2">
                <Input value={form.ruta.puntoPartida.direccion} onChange={(e) => setRuta('puntoPartida', 'direccion', e.target.value)} maxLength={500} disabled={locked} />
              </Field>
              <Field label="Establecimiento" optional hint="Nombre o número del establecimiento de origen.">
                <Input value={form.ruta.puntoPartida.establecimiento} onChange={(e) => setRuta('puntoPartida', 'establecimiento', e.target.value)} maxLength={200} disabled={locked} />
              </Field>
              <Field label="Provincia" optional hint="Provincia de origen según el catálogo del SRI.">
                <Select value={form.ruta.puntoPartida.provincia} onChange={(e) => setRuta('puntoPartida', 'provincia', e.target.value)} disabled={locked}>
                  <option value="">Seleccionar provincia…</option>
                  {EC_PROVINCES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                </Select>
              </Field>
              <Field label="Cantón" optional hint="Cantón de origen.">
                <Input value={form.ruta.puntoPartida.canton} onChange={(e) => setRuta('puntoPartida', 'canton', e.target.value)} maxLength={100} disabled={locked} />
              </Field>
              <div style={{ gridColumn: '1 / -1' }} className="strong small mt-8">Punto de llegada</div>
              <Field label="Dirección de llegada" required hint="Calle, número y ciudad donde se entrega la mercadería." className="span-2">
                <Input value={form.ruta.puntoLlegada.direccion} onChange={(e) => setRuta('puntoLlegada', 'direccion', e.target.value)} maxLength={500} disabled={locked} />
              </Field>
              <Field label="Establecimiento" optional hint="Nombre o número del establecimiento de destino.">
                <Input value={form.ruta.puntoLlegada.establecimiento} onChange={(e) => setRuta('puntoLlegada', 'establecimiento', e.target.value)} maxLength={200} disabled={locked} />
              </Field>
              <Field label="Provincia" optional hint="Provincia de destino según el catálogo del SRI.">
                <Select value={form.ruta.puntoLlegada.provincia} onChange={(e) => setRuta('puntoLlegada', 'provincia', e.target.value)} disabled={locked}>
                  <option value="">Seleccionar provincia…</option>
                  {EC_PROVINCES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                </Select>
              </Field>
              <Field label="Cantón" optional hint="Cantón de destino.">
                <Input value={form.ruta.puntoLlegada.canton} onChange={(e) => setRuta('puntoLlegada', 'canton', e.target.value)} maxLength={100} disabled={locked} />
              </Field>
              <Field label="Contacto en destino" optional hint="Nombre de la persona que recibe la mercadería.">
                <Input value={form.ruta.puntoLlegada.contacto} onChange={(e) => setRuta('puntoLlegada', 'contacto', e.target.value)} maxLength={200} disabled={locked} />
              </Field>
              <Field label="Teléfono en destino" optional hint="Teléfono de contacto en el punto de llegada.">
                <Input value={form.ruta.puntoLlegada.telefono} onChange={(e) => setRuta('puntoLlegada', 'telefono', e.target.value)} maxLength={30} disabled={locked} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Ítems transportados</div>
            <div className="form-section-desc">
              Detalla los bienes que se trasladan: descripción, cantidad, unidad, peso y lote. El precio se usa como referencia del valor transportado.
            </div>
            <LineItemsEditor
              items={items}
              onChange={setItems}
              products={locked ? [] : products}
              showTax={false}
              showDiscount={false}
              showWeight
              showLot
              disabled={locked}
              addLabel="Agregar ítem"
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
              <TotalsBox items={items} extraRows={[{ label: 'Peso total (kg)', value: items.reduce((s, it) => s + (Number(it.weight) || 0), 0).toFixed(2) }]} />
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="form-section-title">Documento de sustento, aduana y notas</div>
            <div className="form-section-desc">
              Opcionalmente vincula la guía a una factura de venta. Para importación/exportación indica el documento aduanero (obligatorio en motivo 04).
            </div>
            <div className="form-grid">
              <Field label="Factura de venta relacionada" optional hint="Factura que sustenta el traslado. Al seleccionarla se completan el contacto, la referencia y la dirección de llegada." className="span-2">
                <SearchableSelect
                  value={form.invoice}
                  onChange={selectInvoice}
                  options={invoiceOptions}
                  disabled={locked}
                  clearable
                  placeholder="Sin factura vinculada (referencia manual o ninguna)"
                />
              </Field>
              {!form.invoice && (
                <>
                  <Field label="N° documento de sustento" optional hint="Número del comprobante que respalda el traslado si no está en el sistema (formato 001-001-000000001).">
                    <Input value={form.manualRef.number} onChange={(e) => setForm((p) => ({ ...p, manualRef: { ...p.manualRef, number: e.target.value } }))} maxLength={20} disabled={locked} />
                  </Field>
                  <Field label="Fecha del sustento" optional hint="Fecha de emisión del comprobante referenciado.">
                    <Input type="date" value={form.manualRef.date} onChange={(e) => setForm((p) => ({ ...p, manualRef: { ...p.manualRef, date: e.target.value } }))} max={form.date || undefined} disabled={locked} />
                  </Field>
                  <Field label="N° autorización del sustento" optional hint="Número de autorización SRI del comprobante referenciado, si se conoce." className="span-2">
                    <Input value={form.manualRef.numeroAutorizacion} onChange={(e) => setForm((p) => ({ ...p, manualRef: { ...p.manualRef, numeroAutorizacion: e.target.value } }))} maxLength={49} disabled={locked} />
                  </Field>
                </>
              )}
              {form.motivoTraslado === '04' && (
                <>
                  <Field label="Tipo de documento aduanero" optional hint="Tipo de documento de aduana (ej. DAV, declaración de importación).">
                    <Input value={form.documentoAduanero.tipo} onChange={(e) => setNested('documentoAduanero', 'tipo', e.target.value)} maxLength={30} disabled={locked} />
                  </Field>
                  <Field label="Número de documento aduanero" required hint="Número del documento aduanero. Obligatorio para traslados por importación o exportación.">
                    <Input value={form.documentoAduanero.numero} onChange={(e) => setNested('documentoAduanero', 'numero', e.target.value)} maxLength={50} disabled={locked} />
                  </Field>
                  <Field label="Fecha del documento aduanero" optional hint="Fecha de emisión del documento aduanero.">
                    <Input type="date" value={form.documentoAduanero.fecha} onChange={(e) => setNested('documentoAduanero', 'fecha', e.target.value)} disabled={locked} />
                  </Field>
                  <Field label="Régimen aduanero" optional hint="Código o descripción del régimen aduanero.">
                    <Input value={form.documentoAduanero.regimen} onChange={(e) => setNested('documentoAduanero', 'regimen', e.target.value)} maxLength={20} disabled={locked} />
                  </Field>
                </>
              )}
              <Field label="Notas para el destinatario" optional hint="Observaciones visibles en el RIDE de la guía." className="span-2">
                <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={2000} disabled={locked} />
              </Field>
              <Field label="Notas internas" optional hint="Solo visibles para tu equipo; no se envían al SRI." className="span-2">
                <Textarea value={form.internalNotes} onChange={(e) => set('internalNotes', e.target.value)} rows={2} maxLength={2000} disabled={locked} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <div className="form-actions">
          <Button variant="secondary" icon={X} onClick={() => navigate('/guias-remision')} disabled={saving}>Cancelar</Button>
          {!locked && (
            <Button variant="primary" type="submit" icon={Save} loading={saving}>
              {isEdit ? 'Guardar cambios' : 'Guardar guía de remisión'}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
