import { useEffect, useState } from 'react';
import api from '../api/axios';
import { Receipt, Plus, X, Trash2, AlertCircle, Send, CheckCircle2 } from 'lucide-react';

const RENT_CODES = [
  { code: '303', label: 'Servicios profesionales', pct: 10 },
  { code: '304', label: 'Servicios de arrendamiento', pct: 8 },
  { code: '312', label: 'Transferencia bienes muebles', pct: 1.75 },
  { code: '320', label: 'Arrendamiento mercantil', pct: 2 },
  { code: '332', label: 'Otras retenciones', pct: 2 },
];

export default function Retentions() {
  const [data, setData] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [sendingId, setSendingId] = useState(null);

  const [form, setForm] = useState({
    date: new Date().toISOString().split('T')[0],
    contact: '',
    invoiceRef: { number: '', date: new Date().toISOString().split('T')[0], type: '01' },
    rentRetentions: [],
    ivaRetentions: [],
  });

  const load = async () => {
    setLoading(true);
    try {
      const [rRes, cRes] = await Promise.all([
        api.get('/retentions'),
        api.get('/contacts', { params: { type: 'supplier', limit: 200 } }),
      ]);
      setData(rRes.data.data || []);
      setContacts(cRes.data.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const addRent = () =>
    setForm({
      ...form,
      rentRetentions: [
        ...form.rentRetentions,
        { codigo: '303', baseImponible: 0, porcentaje: 10, valor: 0 },
      ],
    });

  const addIva = () =>
    setForm({
      ...form,
      ivaRetentions: [
        ...form.ivaRetentions,
        { codigo: '1', baseImponible: 0, porcentaje: 30, valor: 0 },
      ],
    });

  const updateLine = (kind, idx, field, value) => {
    const arr = [...form[kind]];
    arr[idx][field] = field === 'codigo' ? value : Number(value);

    if (field === 'baseImponible' || field === 'porcentaje') {
      arr[idx].valor = Number(
        ((arr[idx].baseImponible * arr[idx].porcentaje) / 100).toFixed(2)
      );
    }

    if (kind === 'rentRetentions' && field === 'codigo') {
      const found = RENT_CODES.find((r) => r.code === value);
      if (found) {
        arr[idx].porcentaje = found.pct;
        arr[idx].valor = Number(
          ((arr[idx].baseImponible * found.pct) / 100).toFixed(2)
        );
      }
    }

    setForm({ ...form, [kind]: arr });
  };

  const removeLine = (kind, idx) =>
    setForm({ ...form, [kind]: form[kind].filter((_, i) => i !== idx) });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/retentions', form);
      setShowForm(false);
      setForm({
        date: new Date().toISOString().split('T')[0],
        contact: '',
        invoiceRef: { number: '', date: new Date().toISOString().split('T')[0], type: '01' },
        rentRetentions: [],
        ivaRetentions: [],
      });
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Error al guardar la retención');
    }
  };

  const sendToSri = async (retentionId) => {
    setSendingId(retentionId);
    try {
      const { data: result } = await api.post(`/facturas/retencion/${retentionId}`);
      if (result.estado === 'AUTORIZADO') {
        alert(`✅ Retención autorizada por el SRI.\nClave de acceso: ${result.claveAcceso}`);
      } else {
        alert(`⚠️ Estado: ${result.estado}. Revisa los mensajes del SRI.`);
      }
      load();
    } catch (err) {
      alert(err.response?.data?.message || 'Error al enviar al SRI');
    } finally {
      setSendingId(null);
    }
  };

  const total = [...form.rentRetentions, ...form.ivaRetentions].reduce(
    (s, r) => s + (r.valor || 0),
    0
  );

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Comprobantes de retención</h1>
          <p className="text-sm text-slate-500">Retenciones de IVA y Renta (Formulario 103)</p>
        </div>
        <button
          onClick={() => setShowForm(true)}
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2"
        >
          <Plus className="w-4 h-4" /> Nueva retención
        </button>
      </div>

      {showForm && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 mb-4 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-slate-900">Nueva retención</h2>
            <button onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-600">
              <X className="w-5 h-5" />
            </button>
          </div>

          {error && (
            <div className="bg-red-50 text-red-700 p-3 rounded-xl mb-4 text-sm flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              {error}
            </div>
          )}

          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="date"
                required
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
                className="border rounded-xl px-3 py-2 text-sm"
              />
              <select
                required
                value={form.contact}
                onChange={(e) => setForm({ ...form, contact: e.target.value })}
                className="border rounded-xl px-3 py-2 text-sm"
              >
                <option value="">Seleccionar proveedor</option>
                {contacts.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name} — {c.taxId}
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="N° factura a retener"
                value={form.invoiceRef.number}
                onChange={(e) =>
                  setForm({
                    ...form,
                    invoiceRef: { ...form.invoiceRef, number: e.target.value },
                  })
                }
                className="border rounded-xl px-3 py-2 text-sm"
              />
            </div>

            {/* Retenciones de Renta */}
            <div>
              <div className="flex justify-between items-center mb-2">
                <h3 className="font-medium text-sm text-slate-700">Retenciones de Renta</h3>
                <button type="button" onClick={addRent} className="text-blue-600 text-xs hover:underline">
                  + Añadir
                </button>
              </div>
              {form.rentRetentions.map((r, i) => (
                <div key={i} className="grid grid-cols-12 gap-2 mb-2 items-center">
                  <select
                    value={r.codigo}
                    onChange={(e) => updateLine('rentRetentions', i, 'codigo', e.target.value)}
                    className="col-span-5 border rounded-lg px-2 py-1 text-sm"
                  >
                    {RENT_CODES.map((rc) => (
                      <option key={rc.code} value={rc.code}>
                        {rc.code} — {rc.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    placeholder="Base"
                    value={r.baseImponible}
                    onChange={(e) => updateLine('rentRetentions', i, 'baseImponible', e.target.value)}
                    className="col-span-3 border rounded-lg px-2 py-1 text-sm"
                  />
                  <input
                    type="number"
                    placeholder="%"
                    value={r.porcentaje}
                    onChange={(e) => updateLine('rentRetentions', i, 'porcentaje', e.target.value)}
                    className="col-span-2 border rounded-lg px-2 py-1 text-sm"
                  />
                  <span className="col-span-1 text-sm text-slate-700 text-right">
                    ${r.valor}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeLine('rentRetentions', i)}
                    className="col-span-1 text-red-600 flex justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* Retenciones de IVA */}
            <div>
              <div className="flex justify-between items-center mb-2">
                <h3 className="font-medium text-sm text-slate-700">Retenciones de IVA</h3>
                <button type="button" onClick={addIva} className="text-blue-600 text-xs hover:underline">
                  + Añadir
                </button>
              </div>
              {form.ivaRetentions.map((r, i) => (
                <div key={i} className="grid grid-cols-12 gap-2 mb-2 items-center">
                  <select
                    value={r.codigo}
                    onChange={(e) => updateLine('ivaRetentions', i, 'codigo', e.target.value)}
                    className="col-span-5 border rounded-lg px-2 py-1 text-sm"
                  >
                    <option value="1">30% del IVA</option>
                    <option value="2">70% del IVA</option>
                    <option value="3">100% del IVA</option>
                  </select>
                  <input
                    type="number"
                    placeholder="Base"
                    value={r.baseImponible}
                    onChange={(e) => updateLine('ivaRetentions', i, 'baseImponible', e.target.value)}
                    className="col-span-3 border rounded-lg px-2 py-1 text-sm"
                  />
                  <input
                    type="number"
                    placeholder="%"
                    value={r.porcentaje}
                    onChange={(e) => updateLine('ivaRetentions', i, 'porcentaje', e.target.value)}
                    className="col-span-2 border rounded-lg px-2 py-1 text-sm"
                  />
                  <span className="col-span-1 text-sm text-slate-700 text-right">
                    ${r.valor}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeLine('ivaRetentions', i)}
                    className="col-span-1 text-red-600 flex justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap justify-between items-center pt-3 border-t border-slate-200 gap-2">
              <p className="font-semibold text-slate-800">
                Total retenido:{' '}
                <span className="text-blue-600">${total.toFixed(2)}</span>
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="px-4 py-2 text-sm border rounded-xl hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button type="submit" className="px-6 py-2 text-sm bg-blue-600 text-white rounded-xl hover:bg-blue-700">
                  Guardar
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        {loading ? (
          <p className="p-6 text-center text-slate-500">Cargando...</p>
        ) : data.length === 0 ? (
          <div className="p-12 text-center">
            <Receipt className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <p className="text-slate-500">No hay retenciones registradas.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="p-3 text-left">Comprobante</th>
                <th className="p-3 text-left">Fecha</th>
                <th className="p-3 text-left">Proveedor</th>
                <th className="p-3 text-right">Renta</th>
                <th className="p-3 text-right">IVA</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3 text-center">SRI</th>
              </tr>
            </thead>
            <tbody>
              {data.map((r) => {
                const rentaTotal = (r.rentRetentions || []).reduce(
                  (s, x) => s + (x.valor || 0),
                  0
                );
                const ivaTotal = (r.ivaRetentions || []).reduce(
                  (s, x) => s + (x.valor || 0),
                  0
                );
                return (
                  <tr key={r._id} className="border-t hover:bg-slate-50">
                    <td className="p-3 font-medium">{r.number}</td>
                    <td className="p-3 text-slate-600">
                      {new Date(r.date).toLocaleDateString('es-EC')}
                    </td>
                    <td className="p-3 text-slate-600">{r.contact?.name || '—'}</td>
                    <td className="p-3 text-right">${rentaTotal.toFixed(2)}</td>
                    <td className="p-3 text-right">${ivaTotal.toFixed(2)}</td>
                    <td className="p-3 text-right font-semibold">
                      ${(r.totalRetenido || 0).toFixed(2)}
                    </td>
                    <td className="p-3 text-center">
                      {r.sriStatus === 'authorized' ? (
                        <span className="inline-flex items-center gap-1 text-xs text-green-700">
                          <CheckCircle2 className="w-3 h-3" /> Autorizado
                        </span>
                      ) : (
                        <button
                          onClick={() => sendToSri(r._id)}
                          disabled={sendingId === r._id}
                          className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline disabled:opacity-50"
                        >
                          <Send className="w-3 h-3" />
                          {sendingId === r._id ? 'Enviando...' : 'Enviar al SRI'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}