import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api, { errorMessage } from '../api/client';
import { useToast } from '../context/ToastContext';
import { ShieldCheck } from 'lucide-react';
import { Alert, Button, Field, Input, Modal, Select } from './ui';
import { SearchableSelect } from './shared';
import { CONTACT_TYPES, TAX_TYPES, isEmail, onlyDigits } from '../lib/format';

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

export default function ContactPicker({
  value,
  onChange,
  role = 'any',
  error,
  disabled = false,
  reloadKey = 0,
  placeholder = 'Buscar contacto por nombre o RUC…',
}) {
  const toast = useToast();
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [quickOpen, setQuickOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sriLoading, setSriLoading] = useState(false);
  const [sriInfo, setSriInfo] = useState(null);
  const [sriError, setSriError] = useState('');
  const [sriManual, setSriManual] = useState(false);
  const [formError, setFormError] = useState('');
  const autoTimerRef = useRef(null);
  const lastLookupRef = useRef('');
  const lookupSeqRef = useRef(0);
  const [form, setForm] = useState({
    name: '', type: 'client', taxType: '04', taxId: '', tradeName: '', address: '',
    email: '', phone: '', isRimpe: false, rimpeType: 'ninguno',
    isSpecialTaxpayer: false, isRetentionAgent: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { limit: 200, active: 'true' };
      if (role === 'client') params.type = 'client';
      if (role === 'supplier') params.type = 'supplier';
      const { data } = await api.get('/contacts', { params });
      setContacts(data?.data || []);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [role, toast]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  useEffect(() => () => {
    clearTimeout(autoTimerRef.current);
    lookupSeqRef.current += 1;
  }, []);
  useEffect(() => {
    if (!quickOpen) {
      clearTimeout(autoTimerRef.current);
      lastLookupRef.current = '';
      lookupSeqRef.current += 1;
      setSriLoading(false);
    }
  }, [quickOpen]);

  // Si el contacto seleccionado no está en el primer lote de opciones
  // (inactivo o fuera del límite), cargarlo por ID para mostrar su nombre.
  useEffect(() => {
    if (!value || loading) return undefined;
    if (contacts.some((c) => String(c._id) === String(value))) return undefined;
    let alive = true;
    api.get(`/contacts/${value}`)
      .then(({ data }) => {
        if (!alive || !data?._id) return;
        setContacts((prev) =>
          prev.some((c) => String(c._id) === String(data._id))
            ? prev
            : [...prev, data].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
        );
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [value, loading, contacts]);

  const options = useMemo(
    () =>
      contacts.map((c) => ({
        value: c._id,
        label: c.name,
        sublabel: [c.tradeName, c.taxId].filter(Boolean).join(' · '),
        search: `${c.name || ''} ${c.tradeName || ''} ${c.taxId || ''}`,
      })),
    [contacts]
  );

  const openQuick = () => {
    clearTimeout(autoTimerRef.current);
    lastLookupRef.current = '';
    lookupSeqRef.current += 1;
    setSriLoading(false);
    setForm({
      name: '',
      type: role === 'supplier' ? 'supplier' : role === 'client' ? 'client' : 'client',
      taxType: '04',
      taxId: '',
      tradeName: '',
      address: '',
      email: '',
      phone: '',
      isRimpe: false,
      rimpeType: 'ninguno',
      isSpecialTaxpayer: false,
      isRetentionAgent: false,
    });
    setFormError('');
    setSriInfo(null);
    setSriError('');
    setSriManual(false);
    setQuickOpen(true);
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
      setSriInfo({ ...data, identificacion, tipoIdentificacion: tipo });
      setSriManual(false);
      setForm((p) => ({
        ...p,
        taxType: tipo,
        taxId: identificacion,
        name: data.razonSocial || p.name,
        tradeName: data.nombreComercial || p.tradeName || '',
        address: p.address?.trim() ? p.address : (data.direccion || ''),
        isRimpe: Boolean(data.isRimpe),
        rimpeType: data.rimpeType || 'ninguno',
        isSpecialTaxpayer: Boolean(data.contribuyenteEspecial),
        isRetentionAgent: Boolean(data.agenteRetencion),
      }));
      toast.success(`Datos de "${data.razonSocial}" cargados desde el SRI.`);
    } catch (err) {
      if (lookupSeqRef.current !== reqId) return;
      const msg = errorMessage(err);
      const manual = allowsManualSriFallback(err);
      setSriError(msg);
      setSriManual(manual);
      setSriInfo(null);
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

  const handleTaxIdChange = (value) => {
    const digits = onlyDigits(value).slice(0, 13);
    clearTimeout(autoTimerRef.current);
    lastLookupRef.current = '';
    lookupSeqRef.current += 1;
    setSriLoading(false);
    setForm((p) => ({
      ...p,
      taxId: digits,
      taxType: inferTaxTypeByLength(digits, p.taxType),
    }));
    setSriInfo(null);
    setSriError('');
    setSriManual(false);
    if (digits.length === 10 || digits.length === 13) {
      autoTimerRef.current = setTimeout(() => {
        if (lastLookupRef.current === digits) return;
        lookupSriIdentification(digits, { auto: true });
      }, 450);
    }
  };

  const submitQuick = async (e) => {
    e.preventDefault();
    setFormError('');
    if (form.name.trim().length < 2) {
      setFormError('Ingresa el nombre o razón social del contacto.');
      return;
    }
    if (form.email.trim() && !isEmail(form.email)) {
      setFormError('El correo electrónico no tiene un formato válido.');
      return;
    }
    setSaving(true);
    try {
      const taxDigits = onlyDigits(form.taxId);
      const effectiveTaxType = inferTaxTypeByLength(taxDigits, form.taxType);
      const lockedType = role === 'supplier' ? 'supplier' : role === 'client' ? 'client' : form.type;
      const payload = {
        name: form.name.trim(),
        type: lockedType,
        taxType: effectiveTaxType,
        taxId: effectiveTaxType === '07' ? '9999999999999' : taxDigits,
        tradeName: (form.tradeName || '').trim(),
        address: (form.address || '').trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        isRimpe: Boolean(form.isRimpe),
        rimpeType: form.isRimpe ? form.rimpeType || 'ninguno' : 'ninguno',
        isSpecialTaxpayer: Boolean(form.isSpecialTaxpayer),
        isRetentionAgent: Boolean(form.isRetentionAgent),
        ...(form.isRimpe ? { retentionRate: 0 } : {}),
      };
      const { data } = await api.post('/contacts', payload);
      setContacts((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
      onChange?.(data._id, data);
      setQuickOpen(false);
      toast.success(`Contacto "${data.name}" creado.`);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <SearchableSelect
        value={value}
        onChange={onChange}
        options={options}
        loading={loading}
        disabled={disabled}
        error={error}
        placeholder={placeholder}
        clearable
        onCreate={openQuick}
        createLabel="Crear contacto nuevo"
        ariaLabel="Contacto"
      />
      <Modal
        open={quickOpen}
        onClose={saving ? undefined : () => setQuickOpen(false)}
        title="Crear contacto"
        subtitle="Registra lo mínimo para usarlo en este comprobante. Podrás completar más datos luego."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setQuickOpen(false)} disabled={saving}>Cancelar</Button>
            <Button variant="primary" type="submit" form="quick-contact-form" loading={saving}>Crear y seleccionar</Button>
          </>
        }
      >
        <form id="quick-contact-form" onSubmit={submitQuick} noValidate>
          {formError && <Alert tone="danger" style={{ marginBottom: 12 }}>{formError}</Alert>}
          {sriError && (
            <Alert tone={sriManual ? 'warning' : 'danger'} style={{ marginBottom: 12 }}>
              {sriError}
              {sriManual
                ? ' Puedes registrar el contacto manualmente completando los datos; el tipo de identificación se ajustó automáticamente según los dígitos.'
                : ''}
            </Alert>
          )}
          {sriInfo && (
            <Alert tone={sriInfo.estado === 'ACTIVO' ? 'success' : 'warning'} style={{ marginBottom: 12 }}>
              <strong>{sriInfo.razonSocial}</strong>
              {sriInfo.nombreComercial ? ` (${sriInfo.nombreComercial})` : ''}
              {' · '}Estado SRI: {sriInfo.estado || '—'}
              {sriInfo.agenteRetencion ? ' · Agente de retención' : ''}
              {sriInfo.contribuyenteEspecial ? ' · Contribuyente especial' : ''}
            </Alert>
          )}
          <Field label="Nombre o razón social" required hint="Tal como consta en el RUC o documento de identidad.">
            <Input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} maxLength={200} />
          </Field>
          <div className="form-grid mt-8">
            <Field label="Tipo de contacto" hint={role === 'client' || role === 'supplier' ? 'Definido por el tipo de selector actual.' : 'Cliente para ventas, proveedor para compras. «Ambos» sirve para los dos.'}>
              <Select
                value={role === 'supplier' ? 'supplier' : role === 'client' ? 'client' : form.type}
                disabled={role === 'client' || role === 'supplier'}
                onChange={(e) => setForm((p) => ({ ...p, type: e.target.value }))}
              >
                {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            <Field label="Tipo de identificación" hint="RUC para empresas, cédula para personas naturales, consumidor final para ventas sin identificación.">
              <Select
                value={form.taxType}
                onChange={(e) => {
                  clearTimeout(autoTimerRef.current);
                  lastLookupRef.current = '';
                  lookupSeqRef.current += 1;
                  setSriLoading(false);
                  setForm((p) => ({ ...p, taxType: e.target.value }));
                  setSriInfo(null);
                  setSriError('');
                  setSriManual(false);
                }}
              >
                {TAX_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            <Field
              label="Identificación"
              className="span-2"
              hint={
                form.taxType === '04'
                  ? 'Número de RUC (13 dígitos) sin guiones. Al escribirlo completo o pulsar «Consultar SRI» se autocompletan razón social, nombre comercial y dirección.'
                  : form.taxType === '05'
                    ? 'Número de cédula (10 dígitos) sin guiones. Al escribirlo completo o pulsar «Consultar SRI» se autocompletan los datos registrados en el SRI.'
                    : 'Número de identificación sin guiones.'
              }
            >
              <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                <Input
                  value={form.taxId}
                  disabled={form.taxType === '07'}
                  onChange={(e) => handleTaxIdChange(e.target.value)}
                  inputMode="numeric"
                  placeholder={form.taxType === '04' ? '1314899178001' : '1712345678'}
                  style={{ flex: '1 1 160px' }}
                />
                {(form.taxType === '04' || form.taxType === '05') && (
                  <Button
                    variant="secondary"
                    icon={ShieldCheck}
                    onClick={() => lookupSriIdentification()}
                    loading={sriLoading}
                  >
                    Consultar SRI
                  </Button>
                )}
              </div>
            </Field>
            <Field label="Correo" hint="Si lo registras, al facturar se enviará automáticamente un correo de agradecimiento con el RIDE y el XML. Es opcional.">
              <Input type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
            </Field>
            <Field label="Teléfono" hint="Teléfono de contacto opcional.">
              <Input value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
            </Field>
          </div>
        </form>
      </Modal>
    </>
  );
}
