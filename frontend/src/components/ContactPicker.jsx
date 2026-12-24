import React, { useCallback, useEffect, useMemo, useState } from 'react';
import api, { errorMessage } from '../api/client';
import { useToast } from '../context/ToastContext';
import { Alert, Button, Field, Input, Modal, Select } from './ui';
import { SearchableSelect } from './shared';
import { CONTACT_TYPES, TAX_TYPES, onlyDigits } from '../lib/format';

export default function ContactPicker({
  value,
  onChange,
  role = 'any',
  error,
  disabled = false,
  placeholder = 'Buscar contacto por nombre o RUC…',
}) {
  const toast = useToast();
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [quickOpen, setQuickOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({ name: '', type: 'client', taxType: '04', taxId: '', email: '', phone: '' });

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
  }, [load]);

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
    setForm({
      name: '',
      type: role === 'supplier' ? 'supplier' : role === 'client' ? 'client' : 'client',
      taxType: '04',
      taxId: '',
      email: '',
      phone: '',
    });
    setFormError('');
    setQuickOpen(true);
  };

  const submitQuick = async (e) => {
    e.preventDefault();
    setFormError('');
    if (form.name.trim().length < 2) {
      setFormError('Ingresa el nombre o razón social del contacto.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        type: form.type,
        taxType: form.taxType,
        taxId: form.taxType === '07' ? '9999999999999' : onlyDigits(form.taxId),
        email: form.email.trim(),
        phone: form.phone.trim(),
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
          <Field label="Nombre o razón social" required hint="Tal como consta en el RUC o documento de identidad.">
            <Input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} maxLength={200} />
          </Field>
          <div className="form-grid mt-8">
            <Field label="Tipo de contacto" hint="Cliente para ventas, proveedor para compras. «Ambos» sirve para los dos.">
              <Select value={form.type} onChange={(e) => setForm((p) => ({ ...p, type: e.target.value }))}>
                {CONTACT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            <Field label="Tipo de identificación" hint="RUC para empresas, cédula para personas naturales, consumidor final para ventas sin identificación.">
              <Select value={form.taxType} onChange={(e) => setForm((p) => ({ ...p, taxType: e.target.value }))}>
                {TAX_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            <Field label="Identificación" hint="Número de RUC (13 dígitos) o cédula (10 dígitos) sin guiones.">
              <Input
                value={form.taxId}
                disabled={form.taxType === '07'}
                onChange={(e) => setForm((p) => ({ ...p, taxId: onlyDigits(e.target.value).slice(0, 13) }))}
                inputMode="numeric"
                placeholder={form.taxType === '04' ? '1314899178001' : '1712345678'}
              />
            </Field>
            <Field label="Correo" hint="Se usa para enviar el RIDE o XML; es opcional.">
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
