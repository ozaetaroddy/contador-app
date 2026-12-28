import React, { useEffect, useRef, useState } from 'react';
import { Search, ShieldCheck } from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Button, Checkbox, DraftNotice, Field, Input, Modal, Select, Textarea,
} from './ui';
import { draftKey, loadDraft, removeDraft, useDraft } from '../hooks/useDraft';
import {
  CONTACT_TYPES, PAYMENT_METHODS, TAX_TYPES, isEmail, onlyDigits,
} from '../lib/format';

const RIMPE_TYPES = [
  { value: 'ninguno', label: 'No aplica / ninguno' },
  { value: 'emprendedor', label: 'RIMPE – Emprendedor' },
  { value: 'negocio_popular', label: 'RIMPE – Negocio Popular' },
];

const RENT_CODES = [
  { value: '', label: 'Sin código por defecto' },
  { value: '303', label: '303 – Honorarios profesionales' },
  { value: '304', label: '304 – Servicios de mano de obra' },
  { value: '305', label: '305 – Arrendamiento de inmuebles' },
  { value: '307', label: '307 – Servicios de transporte' },
  { value: '308', label: '308 – Servicios de publicidad' },
  { value: '309', label: '309 – Servicios de comunicación' },
  { value: '312', label: '312 – Capacitación' },
  { value: '313', label: '313 – Consultoría' },
  { value: '319', label: '319 – Arrendamiento de bienes muebles' },
  { value: '320', label: '320 – Construcción' },
  { value: '322', label: '322 – Servicios de salud' },
  { value: '323', label: '323 – Servicios de educación' },
  { value: '325', label: '325 – Alimentación' },
  { value: '326', label: '326 – Hospedaje' },
  { value: '329', label: '329 – Servicios técnicos' },
  { value: '340', label: '340 – Servicios de informática' },
  { value: '342', label: '342 – Otros servicios' },
];

const inferTaxTypeByLength = (digits, currentType) => {
  if (currentType !== '04' && currentType !== '05') return currentType;
  if (digits.length === 10) return '05';
  if (digits.length === 13) return '04';
  return currentType;
};

const allowsManualSriFallback = (err) => {
  const code = err?.response?.data?.code;
  return !['INVALID_CEDULA', 'INVALID_RUC', 'INVALID_IDENTIFICACION'].includes(code);
};

const emptyForm = (overrides = {}) => ({
  name: '',
  type: 'client',
  taxType: '04',
  taxId: '',
  tradeName: '',
  email: '',
  phone: '',
  mobile: '',
  website: '',
  contactPerson: '',
  address: '',
  structuredAddress: {
    provincia: '',
    canton: '',
    parroquia: '',
    callePrincipal: '',
    numero: '',
    calleSecundaria: '',
    referencia: '',
  },
  country: 'ECU',
  isRimpe: false,
  rimpeType: 'ninguno',
  isSpecialTaxpayer: false,
  isRetentionAgent: false,
  retentionRate: 0,
  retentionIvaRate: 0,
  retentionCodeRent: '',
  defaultPaymentMethod: 'cash',
  creditLimit: 0,
  creditDays: 0,
  priceList: '',
  category: '',
  tags: '',
  notes: '',
  active: true,
  ...overrides,
});

const fromContact = (c) => ({
  ...emptyForm(),
  name: c.name || '',
  type: c.type || 'client',
  taxType: c.taxType || '04',
  taxId: c.taxId || '',
  tradeName: c.tradeName || '',
  email: c.email || '',
  phone: c.phone || '',
  mobile: c.mobile || '',
  website: c.website || '',
  contactPerson: c.contactPerson || '',
  address: c.address || '',
  structuredAddress: {
    provincia: c.structuredAddress?.provincia || '',
    canton: c.structuredAddress?.canton || '',
    parroquia: c.structuredAddress?.parroquia || '',
    callePrincipal: c.structuredAddress?.callePrincipal || '',
    numero: c.structuredAddress?.numero || '',
    calleSecundaria: c.structuredAddress?.calleSecundaria || '',
    referencia: c.structuredAddress?.referencia || '',
  },
  country: c.country || 'ECU',
  isRimpe: Boolean(c.isRimpe),
  rimpeType: c.rimpeType || 'ninguno',
  isSpecialTaxpayer: Boolean(c.isSpecialTaxpayer),
  isRetentionAgent: Boolean(c.isRetentionAgent),
  retentionRate: c.retentionRate ?? 0,
  retentionIvaRate: c.retentionIvaRate ?? 0,
  retentionCodeRent: c.retentionCodeRent || '',
  defaultPaymentMethod: c.defaultPaymentMethod || 'cash',
  creditLimit: c.creditLimit ?? 0,
  creditDays: c.creditDays ?? 0,
  priceList: c.priceList || '',
  category: c.category || '',
  tags: (c.tags || []).join(', '),
  notes: c.notes || '',
  active: c.active !== false,
});

export default function ContactFormModal({ open, onClose, contact, defaultType = 'client', onSaved }) {
  const toast = useToast();
  const { activeCompany } = useCompany();
  const isEdit = Boolean(contact?._id);
  const draftStorageKey = draftKey('contact', activeCompany?._id, isEdit ? contact._id : `new-${defaultType}`);
  const [form, setForm] = useState(emptyForm({ type: defaultType }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [taxCheck, setTaxCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [sriLoading, setSriLoading] = useState(false);
  const [sriData, setSriData] = useState(null);
  const [sriError, setSriError] = useState('');
  const [sriManual, setSriManual] = useState(false);
  const [restored, setRestored] = useState(false);
  const [restoredAt, setRestoredAt] = useState(0);
  const autoTimerRef = useRef(null);
  const lastLookupRef = useRef('');
  const lookupSeqRef = useRef(0);
  const draft = useDraft(draftStorageKey, { form }, { enabled: open && !isEdit });

  useEffect(() => () => {
    clearTimeout(autoTimerRef.current);
    lookupSeqRef.current += 1;
  }, []);

  useEffect(() => {
    if (!open) {
      clearTimeout(autoTimerRef.current);
      lastLookupRef.current = '';
      lookupSeqRef.current += 1;
      setSriLoading(false);
      return;
    }
    setError('');
    setTaxCheck(null);
    setSriData(null);
    setSriError('');
    setSriManual(false);
    draft.revive();
    if (contact?._id) {
      setForm(fromContact(contact));
      setRestored(false);
      setRestoredAt(0);
      return;
    }
    const base = emptyForm({ type: defaultType });
    const saved = loadDraft(draftStorageKey);
    if (
      saved?.data?.form &&
      JSON.stringify(saved.data.form) !== JSON.stringify(base)
    ) {
      setForm({
        ...base,
        ...saved.data.form,
        structuredAddress: {
          ...base.structuredAddress,
          ...(saved.data.form.structuredAddress || {}),
        },
      });
      setRestored(true);
      setRestoredAt(saved.savedAt || 0);
    } else {
      if (saved) removeDraft(draftStorageKey);
      setForm(base);
      setRestored(false);
      setRestoredAt(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contact, defaultType, draftStorageKey]);

  const discardDraft = () => {
    clearTimeout(autoTimerRef.current);
    lastLookupRef.current = '';
    lookupSeqRef.current += 1;
    setSriLoading(false);
    draft.discard();
    setForm(emptyForm({ type: defaultType }));
    setRestored(false);
    setRestoredAt(0);
    setError('');
    setTaxCheck(null);
    setSriData(null);
    setSriError('');
    setSriManual(false);
  };

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }));
  const setAddr = (key, value) =>
    setForm((p) => ({ ...p, structuredAddress: { ...p.structuredAddress, [key]: value } }));

  const validateTaxId = async () => {
    if (!form.taxId.trim()) {
      setTaxCheck({ valid: false, error: 'Ingresa una identificación para validar.' });
      return;
    }
    setChecking(true);
    try {
      const { data } = await api.get(`/contacts/validate-tax-id/${form.taxType}/${onlyDigits(form.taxId)}`);
      setTaxCheck(data);
      if (data.valid) set('taxId', data.normalized || onlyDigits(form.taxId));
    } catch (err) {
      setTaxCheck({ valid: false, error: errorMessage(err) });
    } finally {
      setChecking(false);
    }
  };

  const lookupSriIdentification = async (rawId = form.taxId, { auto = false } = {}) => {
    clearTimeout(autoTimerRef.current);
    const reqId = ++lookupSeqRef.current;
    const digits = onlyDigits(rawId);
    if (digits.length !== 10 && digits.length !== 13) {
      const msg = 'Ingresa una cédula de 10 dígitos o un RUC de 13 dígitos para consultar el SRI.';
      setSriError(msg);
      setSriManual(false);
      setSriLoading(false);
      if (!auto) toast.error(msg);
      return;
    }
    lastLookupRef.current = digits;
    setSriLoading(true);
    setSriError('');
    setSriManual(false);
    try {
      const { data } = await api.get(`/sri/identificacion/${digits}`);
      if (lookupSeqRef.current !== reqId) return;
      const tipo = data.tipoIdentificacion || (digits.length === 10 ? '05' : '04');
      const identificacion =
        data.identificacion ||
        (tipo === '05' ? String(data.ruc || digits).slice(0, 10) : data.ruc || digits);
      setSriData({ ...data, identificacion, tipoIdentificacion: tipo });
      setSriManual(false);
      setTaxCheck({ valid: true, normalized: identificacion });
      setForm((p) => ({
        ...p,
        taxType: tipo,
        taxId: identificacion,
        name: data.razonSocial || p.name,
        tradeName: data.nombreComercial || p.tradeName || '',
        address: p.address?.trim() ? p.address : (data.direccion || ''),
        structuredAddress: {
          ...p.structuredAddress,
          provincia: data.provincia || p.structuredAddress.provincia || '',
          canton: data.canton || p.structuredAddress.canton || '',
          parroquia: data.parroquia || p.structuredAddress.parroquia || '',
        },
        isRimpe: Boolean(data.isRimpe),
        rimpeType: data.rimpeType || 'ninguno',
        isSpecialTaxpayer: Boolean(data.contribuyenteEspecial),
        isRetentionAgent: Boolean(data.agenteRetencion),
        ...(data.isRimpe ? { retentionRate: 0 } : {}),
      }));
      toast.success(`Datos de "${data.razonSocial}" cargados desde el SRI.`);
    } catch (err) {
      if (lookupSeqRef.current !== reqId) return;
      const msg = errorMessage(err);
      const manual = allowsManualSriFallback(err);
      setSriError(msg);
      setSriManual(manual);
      setSriData(null);
      setTaxCheck(null);
      // Aunque la consulta SRI falle, inferimos el tipo por longitud para
      // permitir guardar el contacto manualmente con la identificación correcta.
      setForm((p) => {
        const inferred = inferTaxTypeByLength(digits, p.taxType);
        if (inferred === p.taxType) return p;
        return { ...p, taxType: inferred };
      });
      if (!auto) toast.error(manual ? `${msg} Puedes registrarlo manualmente.` : msg);
    } finally {
      if (lookupSeqRef.current === reqId) setSriLoading(false);
    }
  };

  const handleTaxIdChange = (e) => {
    const digits = onlyDigits(e.target.value).slice(0, 13);
    clearTimeout(autoTimerRef.current);
    lastLookupRef.current = '';
    lookupSeqRef.current += 1;
    setSriLoading(false);
    setForm((p) => ({
      ...p,
      taxId: digits,
      taxType: inferTaxTypeByLength(digits, p.taxType),
    }));
    setTaxCheck(null);
    setSriData(null);
    setSriError('');
    setSriManual(false);
    if (digits.length === 10 || digits.length === 13) {
      autoTimerRef.current = setTimeout(() => {
        if (lastLookupRef.current === digits) return;
        lookupSriIdentification(digits, { auto: true });
      }, 450);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.name.trim().length < 2) {
      setError('Ingresa el nombre o razón social (mínimo 2 caracteres).');
      return;
    }
    if (form.email.trim() && !isEmail(form.email)) {
      setError('El correo electrónico no tiene un formato válido.');
      return;
    }
    if (form.structuredAddress.provincia && !/^\d{2}$/.test(form.structuredAddress.provincia)) {
      setError('La provincia de la dirección estructurada debe ser un código de 2 dígitos (ej. 17 para Pichincha).');
      return;
    }
    if (form.isRimpe && Number(form.retentionRate) > 0) {
      set('retentionRate', 0);
    }

    const hasStructured = Object.values(form.structuredAddress).some((v) => String(v).trim());
    const taxDigits = onlyDigits(form.taxId);
    const effectiveTaxType = inferTaxTypeByLength(taxDigits, form.taxType);
    const payload = {
      name: form.name.trim(),
      type: form.type,
      taxType: effectiveTaxType,
      taxId: effectiveTaxType === '07' ? '9999999999999' : taxDigits,
      tradeName: form.tradeName.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      mobile: form.mobile.trim(),
      website: form.website.trim(),
      contactPerson: form.contactPerson.trim(),
      address: form.address.trim(),
      ...(hasStructured ? { structuredAddress: form.structuredAddress } : {}),
      country: (form.country || 'ECU').toUpperCase(),
      isRimpe: Boolean(form.isRimpe),
      rimpeType: form.isRimpe ? form.rimpeType : 'ninguno',
      isSpecialTaxpayer: Boolean(form.isSpecialTaxpayer),
      isRetentionAgent: Boolean(form.isRetentionAgent),
      retentionRate: form.isRimpe ? 0 : Number(form.retentionRate) || 0,
      retentionIvaRate: Number(form.retentionIvaRate) || 0,
      retentionCodeRent: form.retentionCodeRent,
      defaultPaymentMethod: form.defaultPaymentMethod,
      creditLimit: Number(form.creditLimit) || 0,
      creditDays: Number(form.creditDays) || 0,
      priceList: form.priceList.trim(),
      category: form.category.trim(),
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      notes: form.notes.trim(),
      active: Boolean(form.active),
    };

    setSaving(true);
    try {
      const { data } = isEdit
        ? await api.put(`/contacts/${contact._id}`, payload)
        : await api.post('/contacts', payload);
      toast.success(isEdit ? 'Contacto actualizado correctamente.' : 'Contacto creado correctamente.');
      if (!isEdit) draft.clear();
      setRestored(false);
      onSaved?.(data);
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
      title={isEdit ? `Editar contacto` : 'Nuevo contacto'}
      subtitle="Datos fiscales y comerciales del cliente o proveedor. El RUC/cédula se usa en los comprobantes electrónicos y reportes al SRI."
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="contact-form-modal" loading={saving}>
            {isEdit ? 'Guardar cambios' : 'Crear contacto'}
          </Button>
        </>
      }
    >
      <form id="contact-form-modal" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 12 }}>{error}</Alert>}
        {!isEdit && (
          <DraftNotice restored={restored} savedAt={restoredAt} onDiscard={discardDraft} />
        )}

        <div className="form-section-title">Datos generales</div>
        <div className="form-section-desc">
          Identificación básica del contacto. El tipo define si lo verás al facturar ventas (cliente) o registrar compras (proveedor).
        </div>
        <div className="form-grid">
          <Field label="Nombre o razón social" required hint="Tal como consta en el RUC o documento de identidad. Aparece en facturas, notas y retenciones.">
            <Input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={200} />
          </Field>
          <Field label="Tipo de contacto" required hint="Cliente: recibe facturas de venta. Proveedor: emite facturas de compra. Cliente y proveedor: sirve para ambos.">
            <Select value={form.type} onChange={(e) => set('type', e.target.value)}>
              {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </Field>
          <Field label="Nombre comercial" optional hint="Nombre con el que se conoce al negocio, si difiere de la razón social.">
            <Input value={form.tradeName} onChange={(e) => set('tradeName', e.target.value)} maxLength={200} />
          </Field>
          <Field label="Tipo de identificación" hint="RUC para empresas, cédula para personas naturales, consumidor final para ventas sin identificación, pasaporte o identificación del exterior para extranjeros.">
            <Select
              value={form.taxType}
              onChange={(e) => {
                clearTimeout(autoTimerRef.current);
                lastLookupRef.current = '';
                lookupSeqRef.current += 1;
                setSriLoading(false);
                set('taxType', e.target.value);
                setTaxCheck(null);
                setSriData(null);
                setSriError('');
                setSriManual(false);
              }}
            >
              {TAX_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </Field>
          <Field
            label="Identificación (RUC / cédula)"
            hint={
              form.taxType === '04'
                ? 'Número sin guiones (13 dígitos). Al escribirlo completo o pulsar «Consultar SRI» se autocompletan razón social, dirección y situación tributaria.'
                : form.taxType === '05'
                  ? 'Número sin guiones (10 dígitos). Al escribirlo completo o pulsar «Consultar SRI» se autocompletan los datos registrados en el SRI.'
                  : 'Número sin guiones. El SRI valida su estructura según el tipo: RUC 13 dígitos, cédula 10 dígitos.'
            }
          >
            <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
              <Input
                value={form.taxId}
                onChange={handleTaxIdChange}
                disabled={form.taxType === '07'}
                inputMode="numeric"
                placeholder={form.taxType === '04' ? '1314899178001' : form.taxType === '05' ? '1712345678' : ''}
                style={{ flex: '1 1 140px' }}
              />
              {form.taxType === '04' || form.taxType === '05' ? (
                <Button variant="secondary" icon={ShieldCheck} onClick={validateTaxId} loading={checking}>
                  Validar
                </Button>
              ) : null}
              {form.taxType === '04' || form.taxType === '05' ? (
                <Button
                  variant="secondary"
                  icon={Search}
                  onClick={() => lookupSriIdentification()}
                  loading={sriLoading}
                >
                  Consultar SRI
                </Button>
              ) : null}
            </div>
          </Field>
          {taxCheck && (
            <div className="span-2">
              <Alert tone={taxCheck.valid ? 'success' : 'danger'}>
                {taxCheck.valid
                  ? `Identificación válida (${taxCheck.normalized || form.taxId}).`
                  : taxCheck.error || 'La identificación no es válida.'}
              </Alert>
            </div>
          )}
          {sriError && (
            <div className="span-2">
              <Alert tone={sriManual ? 'warning' : 'danger'}>
                {sriError}
                {sriManual
                  ? ' Puedes registrar el contacto manualmente completando los datos; el tipo de identificación se ajustó automáticamente según los dígitos.'
                  : ''}
              </Alert>
            </div>
          )}
          {sriData && (
            <div className="span-2">
              <Alert tone={sriData.estado === 'ACTIVO' ? 'success' : 'warning'}>
                <strong>{sriData.razonSocial}</strong>
                {sriData.nombreComercial ? ` (${sriData.nombreComercial})` : ''}
                {' · '}Estado SRI: {sriData.estado || '—'}
                {sriData.actividadEconomica ? ` · ${sriData.actividadEconomica}` : ''}
                {sriData.estado && sriData.estado !== 'ACTIVO'
                  ? ' — Verifica la situación del contacto antes de emitir o registrar comprobantes.'
                  : ''}
              </Alert>
            </div>
          )}
          <Field label="Correo electrónico" optional hint="Si lo registras, al facturar se enviará automáticamente un correo de agradecimiento con el RIDE y el XML de la factura. Debe tener formato de correo válido.">
            <Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} maxLength={200} />
          </Field>
          <Field label="Teléfono" optional hint="Teléfono fijo o convencional del contacto.">
            <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} maxLength={30} />
          </Field>
          <Field label="Celular" optional hint="Número de celular para mensajería o WhatsApp.">
            <Input value={form.mobile} onChange={(e) => set('mobile', e.target.value)} maxLength={30} />
          </Field>
          <Field label="Sitio web" optional hint="Página web del contacto o empresa.">
            <Input value={form.website} onChange={(e) => set('website', e.target.value)} maxLength={300} />
          </Field>
          <Field label="Persona de contacto" optional hint="Nombre del representante o contacto comercial dentro de la empresa.">
            <Input value={form.contactPerson} onChange={(e) => set('contactPerson', e.target.value)} maxLength={200} />
          </Field>
          <Field label="País" optional hint="Código de 3 letras del país (ISO). Ecuador es ECU.">
            <Input value={form.country} onChange={(e) => set('country', e.target.value.toUpperCase())} maxLength={3} />
          </Field>
        </div>

        <div className="form-section-title" style={{ marginTop: 18 }}>Dirección</div>
        <div className="form-section-desc">
          La dirección se imprime en el RIDE y se envía en el XML. Puedes usar la dirección libre o la estructurada para facturación electrónica.
        </div>
        <div className="form-grid">
          <Field label="Dirección" optional hint="Dirección completa en texto libre (calle, número, ciudad, referencia)." className="span-2">
            <Input value={form.address} onChange={(e) => set('address', e.target.value)} maxLength={500} />
          </Field>
          <Field label="Provincia (código)" optional hint="Código de 2 dígitos de la provincia: 17 Pichincha, 09 Guayas, 01 Azuay, etc.">
            <Input value={form.structuredAddress.provincia} onChange={(e) => setAddr('provincia', onlyDigits(e.target.value).slice(0, 2))} maxLength={2} placeholder="17" />
          </Field>
          <Field label="Cantón" optional hint="Nombre del cantón o ciudad.">
            <Input value={form.structuredAddress.canton} onChange={(e) => setAddr('canton', e.target.value)} maxLength={100} />
          </Field>
          <Field label="Parroquia" optional hint="Nombre de la parroquia.">
            <Input value={form.structuredAddress.parroquia} onChange={(e) => setAddr('parroquia', e.target.value)} maxLength={100} />
          </Field>
          <Field label="Calle principal" optional hint="Calle principal de la dirección.">
            <Input value={form.structuredAddress.callePrincipal} onChange={(e) => setAddr('callePrincipal', e.target.value)} maxLength={200} />
          </Field>
          <Field label="Número" optional hint="Número de casa o edificio.">
            <Input value={form.structuredAddress.numero} onChange={(e) => setAddr('numero', e.target.value)} maxLength={20} />
          </Field>
          <Field label="Calle secundaria" optional hint="Calle secundaria o intersección.">
            <Input value={form.structuredAddress.calleSecundaria} onChange={(e) => setAddr('calleSecundaria', e.target.value)} maxLength={200} />
          </Field>
          <Field label="Referencia" optional hint="Indicaciones adicionales para ubicar la dirección." className="span-2">
            <Input value={form.structuredAddress.referencia} onChange={(e) => setAddr('referencia', e.target.value)} maxLength={300} />
          </Field>
        </div>

        <div className="form-section-title" style={{ marginTop: 18 }}>Situación tributaria</div>
        <div className="form-section-desc">
          Determina retenciones y tratamientos especiales del SRI. Los contribuyentes RIMPE no sufren retención de renta.
        </div>
        <div className="form-grid">
          <div className="span-2">
            <Checkbox
              label="Contribuyente RIMPE"
              description="Régimen Simplificado para Emprendedores y Negocios Populares. Si lo marcas, la retención de renta se guarda en 0."
              checked={form.isRimpe}
              onChange={(v) => { set('isRimpe', v); if (v) set('retentionRate', 0); else set('rimpeType', 'ninguno'); }}
            />
          </div>
          {form.isRimpe && (
            <Field label="Tipo de RIMPE" hint="Emprendedor (RIMPE general) o Negocio Popular (ingresos menores).">
              <Select value={form.rimpeType} onChange={(e) => set('rimpeType', e.target.value)}>
                {RIMPE_TYPES.filter((r) => r.value !== 'ninguno' || form.rimpeType === 'ninguno').map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </Select>
            </Field>
          )}
          <div className="span-2">
            <Checkbox
              label="Contribuyente especial"
              description="Marca si el contacto tiene calificación de contribuyente especial ante el SRI."
              checked={form.isSpecialTaxpayer}
              onChange={(v) => set('isSpecialTaxpayer', v)}
            />
          </div>
          <div className="span-2">
            <Checkbox
              label="Agente de retención"
              description="Marca si el contacto es agente de retención designado por el SRI."
              checked={form.isRetentionAgent}
              onChange={(v) => set('isRetentionAgent', v)}
            />
          </div>
          <Field label="% retención de renta" optional hint="Porcentaje que la empresa retiene a este proveedor al pagar. Se usa como valor sugerido en retenciones.">
            <Input
              type="number"
              min="0"
              max="100"
              step="0.01"
              value={form.retentionRate}
              onChange={(e) => set('retentionRate', e.target.value)}
              disabled={form.isRimpe}
            />
          </Field>
          <Field label="% retención de IVA" optional hint="Porcentaje de retención de IVA: 0, 30, 70 o 100 según el tipo de contribuyente.">
            <Select value={String(form.retentionIvaRate)} onChange={(e) => set('retentionIvaRate', Number(e.target.value))}>
              <option value="0">0% – Sin retención de IVA</option>
              <option value="30">30%</option>
              <option value="70">70%</option>
              <option value="100">100%</option>
            </Select>
          </Field>
          <Field label="Código de renta por defecto" optional hint="Código SRI de renta que se aplicará por defecto en retenciones para este proveedor.">
            <Select value={form.retentionCodeRent} onChange={(e) => set('retentionCodeRent', e.target.value)}>
              {RENT_CODES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
          </Field>
        </div>

        <div className="form-section-title" style={{ marginTop: 18 }}>Condiciones comerciales</div>
        <div className="form-section-desc">
          Preferencias de pago y crédito para agilizar facturación y controlar cartera.
        </div>
        <div className="form-grid">
          <Field label="Forma de pago habitual" optional hint="Método de pago sugerido al crear facturas para este contacto.">
            <Select value={form.defaultPaymentMethod} onChange={(e) => set('defaultPaymentMethod', e.target.value)}>
              {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </Field>
          <Field label="Límite de crédito" optional hint="Monto máximo de crédito otorgado (en dólares). 0 significa sin límite definido.">
            <Input type="number" min="0" step="0.01" value={form.creditLimit} onChange={(e) => set('creditLimit', e.target.value)} />
          </Field>
          <Field label="Días de crédito" optional hint="Plazo habitual de pago en días (0 = contado, máximo 365).">
            <Input type="number" min="0" max="365" value={form.creditDays} onChange={(e) => set('creditDays', e.target.value)} />
          </Field>
          <Field label="Lista de precios" optional hint="Nombre de la lista de precios asignada al contacto (ej. mayorista, minorista).">
            <Input value={form.priceList} onChange={(e) => set('priceList', e.target.value)} maxLength={50} />
          </Field>
          <Field label="Categoría" optional hint="Categoría interna para segmentar contactos (ej. distribuidores, corporativos).">
            <Input value={form.category} onChange={(e) => set('category', e.target.value)} maxLength={100} />
          </Field>
          <Field label="Etiquetas" optional hint="Palabras clave separadas por coma para filtrar y clasificar.">
            <Input value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="vip, mayorista" />
          </Field>
          <div className="span-2">
            <Checkbox
              label="Contacto activo"
              description="Los contactos inactivos no aparecen como sugerencia en nuevos comprobantes, pero conservan su historial."
              checked={form.active}
              onChange={(v) => set('active', v)}
            />
          </div>
          <Field label="Notas" optional hint="Observaciones internas sobre este contacto (no se envían al SRI)." className="span-2">
            <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={2000} />
          </Field>
        </div>
      </form>
    </Modal>
  );
}
