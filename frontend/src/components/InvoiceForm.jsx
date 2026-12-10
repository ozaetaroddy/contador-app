import { useState, useEffect } from 'react';
import api from '../api/axios';
import { Hash, Save, X, AlertCircle, Loader2, Sparkles, Pencil } from 'lucide-react';

export default function InvoiceForm({ onSuccess, invoiceId = null }) {
  const isEdit = !!invoiceId;
  const [autoNumber, setAutoNumber] = useState(true);
  const [form, setForm] = useState({
    type: 'sale',
    number: '',
    date: new Date().toISOString().split('T')[0],
    dueDate: '',
    contact: '',
    items: [{ description: '', quantity: 1, unitPrice: 0, taxRate: 15 }],
    notes: '',
  });
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Cargar contactos
  useEffect(() => {
    api.get('/contacts', { params: { limit: 500 } })
      .then(({ data }) => setContacts(data.data || []))
      .catch(console.error);
  }, []);

  // Cargar factura en modo edición
  useEffect(() => {
    if (invoiceId) {
      api.get(`/invoices/${invoiceId}`)
        .then(({ data }) => {
          setForm({
            type: data.type,
            number: data.number || '',
            date: data.date ? new Date(data.date).toISOString().split('T')[0] : '',
            dueDate: data.dueDate ? new Date(data.dueDate).toISOString().split('T')[0] : '',
            contact: data.contact?._id || data.contact || '',
            items: data.items?.length ? data.items : [{ description: '', quantity: 1, unitPrice: 0, taxRate: 15 }],
            notes: data.notes || '',
          });
          setAutoNumber(false);
        })
        .catch(console.error);
    }
  }, [invoiceId]);

  const handleTypeChange = (newType) => {
    setForm({ ...form, type: newType, contact: '' });
    // Venta → auto | Compra → manual (comportamiento por defecto en Ecuador)
    if (!isEdit) setAutoNumber(newType === 'sale');
  };

  const addItem = () => setForm({
    ...form,
    items: [...form.items, { description: '', quantity: 1, unitPrice: 0, taxRate: 15 }],
  });

  const updateItem = (i, field, value) => {
    const items = [...form.items];
    items[i][field] = field === 'description' ? value : Number(value);
    setForm({ ...form, items });
  };

  const removeItem = (i) => setForm({
    ...form,
    items: form.items.filter((_, idx) => idx !== i),
  });

  const calc = () => {
    let subtotal = 0, taxTotal = 0;
    form.items.forEach((it) => {
      const line = (it.quantity || 0) * (it.unitPrice || 0);
      subtotal += line;
      taxTotal += line * ((it.taxRate || 0) / 100);
    });
    return {
      subtotal: Number(subtotal.toFixed(2)),
      taxTotal: Number(taxTotal.toFixed(2)),
      total: Number((subtotal + taxTotal).toFixed(2)),
    };
  };

  const { subtotal, taxTotal, total } = calc();

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const payload = {
        ...form,
        number: autoNumber ? '' : (form.number || '').trim(),
        dueDate: form.dueDate || null,
      };
      if (isEdit) {
        await api.put(`/invoices/${invoiceId}`, payload);
      } else {
        await api.post('/invoices', payload);
      }
      onSuccess?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Error al guardar');
    } finally {
      setLoading(false);
    }
  };

  const filteredContacts = contacts.filter((c) =>
    form.type === 'sale' ? c.type === 'client' : c.type === 'supplier'
  );

  return (
    <form onSubmit={submit} className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
      {error && (
        <div className="bg-red-50 text-red-700 p-3 rounded-xl flex items-start gap-2 text-sm">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          {error}
        </div>
      )}

      {/* Tipo + Numeración */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Tipo</label>
          <select
            value={form.type}
            onChange={(e) => handleTypeChange(e.target.value)}
            className="w-full border rounded-xl px-3 py-2 text-sm"
          >
            <option value="sale">Venta (factura emitida)</option>
            <option value="purchase">Compra (factura recibida)</option>
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Numeración</label>
          <div className="flex flex-wrap gap-2 items-center">
            <div className="inline-flex rounded-lg border border-slate-300 p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setAutoNumber(true)}
                className={`px-3 py-1 text-xs rounded-md font-medium transition flex items-center gap-1 ${
                  autoNumber ? 'bg-white shadow text-blue-600' : 'text-slate-500'
                }`}
              >
                <Sparkles className="w-3 h-3" /> Automático
              </button>
              <button
                type="button"
                onClick={() => setAutoNumber(false)}
                className={`px-3 py-1 text-xs rounded-md font-medium transition flex items-center gap-1 ${
                  !autoNumber ? 'bg-white shadow text-blue-600' : 'text-slate-500'
                }`}
              >
                <Pencil className="w-3 h-3" /> Manual
              </button>
            </div>

            {autoNumber ? (
              <span className="text-xs text-slate-500 italic flex items-center gap-1">
                <Hash className="w-3 h-3" />
                Se generará al guardar (ej: 001-001-000000001)
              </span>
            ) : (
              <input
                required={!autoNumber}
                placeholder="Ej: 001-001-000000123"
                value={form.number}
                onChange={(e) => setForm({ ...form, number: e.target.value })}
                className="flex-1 min-w-[180px] border rounded-xl px-3 py-2 text-sm font-mono"
              />
            )}
          </div>
        </div>
      </div>

      {/* Fechas + Contacto */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Fecha emisión *</label>
          <input
            type="date"
            required
            value={form.date}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
            className="w-full border rounded-xl px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Fecha vencimiento</label>
          <input
            type="date"
            value={form.dueDate}
            onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            className="w-full border rounded-xl px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">
            {form.type === 'sale' ? 'Cliente *' : 'Proveedor *'}
          </label>
          <select
            required
            value={form.contact}
            onChange={(e) => setForm({ ...form, contact: e.target.value })}
            className="w-full border rounded-xl px-3 py-2 text-sm"
          >
            <option value="">Seleccionar...</option>
            {filteredContacts.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name} — {c.taxId || 's/RUC'}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Ítems */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="text-sm font-medium text-slate-700">Ítems</label>
          <button type="button" onClick={addItem} className="text-blue-600 text-xs hover:underline">
            + Añadir ítem
          </button>
        </div>
        <div className="space-y-2">
          {form.items.map((it, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-center">
              <input
                required
                placeholder="Descripción"
                value={it.description}
                onChange={(e) => updateItem(i, 'description', e.target.value)}
                className="col-span-5 border rounded-lg px-2 py-1.5 text-sm"
              />
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                placeholder="Cant."
                value={it.quantity}
                onChange={(e) => updateItem(i, 'quantity', e.target.value)}
                className="col-span-1 border rounded-lg px-2 py-1.5 text-sm"
              />
              <input
                required
                type="number"
                min="0"
                step="0.01"
                placeholder="P. unit"
                value={it.unitPrice}
                onChange={(e) => updateItem(i, 'unitPrice', e.target.value)}
                className="col-span-2 border rounded-lg px-2 py-1.5 text-sm"
              />
              <input
                type="number"
                min="0"
                max="100"
                placeholder="IVA %"
                value={it.taxRate}
                onChange={(e) => updateItem(i, 'taxRate', e.target.value)}
                className="col-span-1 border rounded-lg px-2 py-1.5 text-sm"
              />
              <span className="col-span-2 text-sm text-right text-slate-700 font-medium">
                ${((it.quantity || 0) * (it.unitPrice || 0)).toFixed(2)}
              </span>
              <button
                type="button"
                onClick={() => removeItem(i)}
                className="col-span-1 text-red-500 hover:text-red-700 flex justify-center disabled:opacity-30"
                disabled={form.items.length === 1}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Notas */}
      <div>
        <label className="block text-xs font-medium text-slate-600 mb-1">Notas</label>
        <textarea
          rows={2}
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          className="w-full border rounded-xl px-3 py-2 text-sm"
          placeholder="Observaciones (opcional)"
        />
      </div>

      {/* Totales + acciones */}
      <div className="flex flex-wrap items-end justify-between gap-3 pt-3 border-t">
        <div className="text-sm text-slate-600 space-y-0.5">
          <div>Subtotal: <span className="font-medium">${subtotal.toFixed(2)}</span></div>
          <div>IVA: <span className="font-medium">${taxTotal.toFixed(2)}</span></div>
          <div className="text-base font-bold text-slate-900">
            Total: <span className="text-blue-600">${total.toFixed(2)}</span>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onSuccess}
            className="px-4 py-2 text-sm border border-slate-300 rounded-xl hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-2 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-xl flex items-center gap-2 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isEdit ? 'Guardar cambios' : 'Guardar factura'}
          </button>
        </div>
      </div>
    </form>
  );
}