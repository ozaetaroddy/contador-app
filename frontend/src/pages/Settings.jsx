import { useEffect, useState } from 'react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';

export default function Settings() {
  const { user } = useAuth();
  const [form, setForm] = useState({
    name: '', ruc: '', razonSocial: '', nombreComercial: '',
    dirMatriz: '', establecimiento: '001', puntoEmision: '001',
    direccionEstablecimiento: '', obligadoContabilidad: true,
  });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    api.get('/auth/me').then(({ data }) => {
      setForm({
        name: data.name || '', ruc: data.ruc || '', razonSocial: data.razonSocial || '',
        nombreComercial: data.nombreComercial || '', dirMatriz: data.dirMatriz || '',
        establecimiento: data.establecimiento || '001', puntoEmision: data.puntoEmision || '001',
        direccionEstablecimiento: data.direccionEstablecimiento || '',
        obligadoContabilidad: data.obligadoContabilidad !== false,
      });
    }).catch(console.error);
  }, []);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    try {
      await api.put('/auth/me', form);
      setMsg('Datos actualizados correctamente');
    } catch (err) {
      setMsg(err.response?.data?.message || 'Error al guardar');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Ajustes del emisor</h1>
      <p className="text-sm text-slate-500 mb-6">Datos que aparecerán en tus facturas electrónicas</p>

      {msg && <div className="bg-blue-50 text-blue-700 p-3 rounded-lg mb-4 text-sm">{msg}</div>}

      <form onSubmit={save} className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4 max-w-3xl">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Nombre completo" value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
          <Field label="RUC" value={form.ruc} onChange={(v) => setForm({ ...form, ruc: v })} maxLength={13} />
          <Field label="Razón social" value={form.razonSocial} onChange={(v) => setForm({ ...form, razonSocial: v })} />
          <Field label="Nombre comercial" value={form.nombreComercial} onChange={(v) => setForm({ ...form, nombreComercial: v })} />
          <Field label="Dirección matriz" value={form.dirMatriz} onChange={(v) => setForm({ ...form, dirMatriz: v })} className="md:col-span-2" />
          <Field label="Establecimiento" value={form.establecimiento} onChange={(v) => setForm({ ...form, establecimiento: v })} maxLength={3} />
          <Field label="Punto de emisión" value={form.puntoEmision} onChange={(v) => setForm({ ...form, puntoEmision: v })} maxLength={3} />
          <Field label="Dirección del establecimiento" value={form.direccionEstablecimiento} onChange={(v) => setForm({ ...form, direccionEstablecimiento: v })} className="md:col-span-2" />
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.obligadoContabilidad} onChange={(e) => setForm({ ...form, obligadoContabilidad: e.target.checked })} />
          Obligado a llevar contabilidad
        </label>

        <button type="submit" disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded-lg text-sm font-medium disabled:opacity-50">
          {saving ? 'Guardando...' : 'Guardar cambios'}
        </button>
      </form>
    </div>
  );
}

function Field({ label, value, onChange, className = '', ...props }) {
  return (
    <div className={className}>
      <label className="block text-sm font-medium text-slate-700 mb-1">{label}</label>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
        {...props}
      />
    </div>
  );
}