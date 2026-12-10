import { useEffect, useState } from 'react';
import api from '../api/axios';
import {
  FileX, Plus, X, AlertCircle, Send, CheckCircle2, Trash2, ArrowLeft,
} from 'lucide-react';

const REASONS = [
  { value: 'devolucion', label: 'Devolución de mercadería' },
  { value: 'descuento', label: 'Descuento posterior' },
  { value: 'anulacion', label: 'Anulación total' },
  { value: 'correccion', label: 'Corrección de datos' },
  { value: 'otros', label: 'Otros motivos' },
];

const EMPTY_ITEM = { productCode: '', description: '', quantity: 1, unitPrice: 0, discount: 0, taxRate: 15 };

export default function CreditNotes() {
  const [notes, setNotes] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [sending, setSending] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    invoice: '', reason: 'devolucion', reasonDetail: '',
    items: [{ ...EMPTY_ITEM }],
  });

  const load = async () => {
    setLoading(true);
    try {
      const [nRes, iRes] = await Promise.all([
        api.get('/credit-notes'),
        api.get('/invoices', { params: { type: 'sale', limit: 200 } }),
      ]);
      setNotes(nRes.data.data || []);
      setInvoices(iRes.data.data || []);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const selectInvoice = async (invoiceId) => {
    if (!invoiceId) {
      setForm({ ...form, invoice: '', items: [{ ...EMPTY_ITEM }] });
      return;
    }
    try {
      const { data } = await api.get(`/invoices/${invoiceId}`);
      setForm({
        ...form,
        invoice: invoiceId,
        items: data.items.map((it) => ({
          product: it.product,
          productCode: it.productCode || '',
          description: it.description,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          discount: it.discount || 0,
          taxRate: it.taxRate || 15,
        })),
      });
    } catch {
      setForm({ ...form, invoice: invoiceId });
    }
  };

  const updateItem = (i, field, value) => {
    const items = [...form.items];
    items[i][field] = ['productCode', 'description'].includes(field) ? value : Number(value);
    setForm({ ...form, items });
  };

  const addItem = () => setForm({ ...form, items: [...form.items, { ...EMPTY_ITEM }] });
  const removeItem = (i) => setForm({ ...form, items: form.items.filter((_, idx) => idx !== i) });

  const calc = () => {
    let subtotal = 0, taxTotal = 0, discountTotal = 0;
    form.items.forEach((it) => {
      const line = (it.quantity || 0) * (it.unitPrice || 0);
      const disc = it.discount || 0;
      subtotal += line;
      discountTotal += disc;
      taxTotal += (line - disc) * ((it.taxRate || 0) / 100);
    });
    return {
      subtotal: Number(subtotal.toFixed(2)),
      discountTotal: Number(discountTotal.toFixed(2)),
      taxTotal: Number(taxTotal.toFixed(2)),
      total: Number((subtotal - discountTotal + taxTotal).toFixed(2)),
    };
  };
  const { subtotal, taxTotal, total } = calc();

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/credit-notes', form);
      setShowForm(false);
      setForm({ invoice: '', reason: 'devolucion', reasonDetail: '', items: [{ ...EMPTY_ITEM }] });
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Error al crear nota');
    }
  };

  const emit = async (id) => {
    setSending(id);
    try {
      const { data } = await api.post(`/credit-notes/${id}/emit`);
      alert(`Estado: ${data.estado}\nClave: ${data.claveAcceso || 'N/A'}`);
      load();
    } catch (err) {
      alert(err.response?.data?.message || 'Error al emitir');
    } finally { setSending(null); }
  };

  const remove = async (id) => {
    if (!confirm('¿Eliminar esta nota de crédito?')) return;
    try { await api.delete(`/credit-notes/${id}`); load(); }
    catch (err) { alert(err.response?.data?.message || 'Error'); }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Notas de crédito</h1>
          <p className="text-sm text-slate-500">
            Anula o reduce una factura ya emitida (devoluciones, descuentos posteriores)
          </p>
        </div>
        <button
          onClick={() => { setShowForm(true); setError(''); }}
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2"
        >
          <Plus className="w-4 h-4" /> Nueva nota de crédito
        </button>
      </div>

      {showForm && (
        <div className="bg-white border rounded-2xl p-6 mb-4 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold">Nueva nota de crédito</h2>
            <button onClick={() => setShowForm(false)} className="text-slate-400"><X className="w-5 h-5" /></button>
          </div>

          {error && (
            <div className="bg-red-50 text-red-700 p-3 rounded-xl mb-4 text-sm flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> {error}
            </div>
          )}

          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Factura a modificar *</label>
                <select
                  required
                  value={form.invoice}
                  onChange={(e) => selectInvoice(e.target.value)}
                  className="w-full border rounded-xl px-3 py-2 text-sm bg-white"
                >
                  <option value="">— Selecciona factura de venta —</option>
                  {invoices.map((i) => (
                    <option key={i._id} value={i._id}>
                      {i.number} · {i.contact?.name} · ${(i.total || 0).toFixed(2)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Motivo *</label>
                <select
                  required
                  value={form.reason}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                  className="w-full border rounded-xl px-3 py-2 text-sm bg-white"
                >
                  {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">Detalle del motivo</label>
                <input
                  placeholder="Explica brevemente el motivo"
                  value={form.reasonDetail}
                  onChange={(e) => setForm({ ...form, reasonDetail: e.target.value })}
                  className="w-full border rounded-xl px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-medium text-slate-700">Ítems a acreditar</label>
                <button type="button" onClick={addItem} className="text-blue-600 text-xs hover:underline">+ Añadir ítem</button>
              </div>
              <div className="space-y-2">
                {form.items.map((it, i) => (
                  <div key={i} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-xl">
                    <input placeholder="Código" value={it.productCode} onChange={(e) => updateItem(i, 'productCode', e.target.value)} className="col-span-2 border rounded-lg px-2 py-1.5 text-sm" />
                    <input required placeholder="Descripción" value={it.description} onChange={(e) => updateItem(i, 'description', e.target.value)} className="col-span-3 border rounded-lg px-2 py-1.5 text-sm" />
                    <input required type="number" min="0.01" step="0.01" placeholder="Cant." value={it.quantity} onChange={(e) => updateItem(i, 'quantity', e.target.value)} className="col-span-1 border rounded-lg px-2 py-1.5 text-sm" />
                    <input required type="number" min="0" step="0.01" placeholder="P.unit" value={it.unitPrice} onChange={(e) => updateItem(i, 'unitPrice', e.target.value)} className="col-span-2 border rounded-lg px-2 py-1.5 text-sm" />
                    <input type="number" min="0" step="0.01" placeholder="Desc." value={it.discount} onChange={(e) => updateItem(i, 'discount', e.target.value)} className="col-span-1 border rounded-lg px-2 py-1.5 text-sm" />
                    <input type="number" min="0" max="100" placeholder="IVA" value={it.taxRate} onChange={(e) => updateItem(i, 'taxRate', e.target.value)} className="col-span-1 border rounded-lg px-2 py-1.5 text-sm" />
                    <span className="col-span-1 text-sm text-right font-medium">${((it.quantity * it.unitPrice) - (it.discount || 0)).toFixed(2)}</span>
                    <button type="button" onClick={() => removeItem(i)} disabled={form.items.length === 1} className="col-span-1 text-red-500 disabled:opacity-30 flex justify-center"><X className="w-4 h-4" /></button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap justify-between items-end gap-2 pt-3 border-t">
              <div className="text-sm space-y-0.5">
                <div>Subtotal: <span className="font-medium">${subtotal.toFixed(2)}</span></div>
                <div>IVA: <span className="font-medium">${taxTotal.toFixed(2)}</span></div>
                <div className="text-base font-bold">Total a acreditar: <span className="text-blue-600">${total.toFixed(2)}</span></div>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-sm border rounded-xl">Cancelar</button>
                <button type="submit" className="px-6 py-2 text-sm bg-blue-600 text-white rounded-xl">Crear nota</button>
              </div>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
        {loading ? <p className="p-6 text-center text-slate-500">Cargando...</p> :
          notes.length === 0 ? (
            <div className="p-12 text-center">
              <FileX className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="text-slate-500">No hay notas de crédito registradas</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-3 text-left">Número</th>
                  <th className="p-3 text-left">Fecha</th>
                  <th className="p-3 text-left">Factura</th>
                  <th className="p-3 text-left">Cliente</th>
                  <th className="p-3 text-left">Motivo</th>
                  <th className="p-3 text-right">Total</th>
                  <th className="p-3 text-center">SRI</th>
                  <th className="p-3"></th>
                </tr>
              </thead>
              <tbody>
                {notes.map((n) => (
                  <tr key={n._id} className="border-t hover:bg-slate-50">
                    <td className="p-3 font-mono text-xs">{n.number}</td>
                    <td className="p-3 text-slate-600">{new Date(n.date).toLocaleDateString('es-EC')}</td>
                    <td className="p-3 text-xs">{n.invoiceNumber}</td>
                    <td className="p-3 text-slate-700">{n.contact?.name}</td>
                    <td className="p-3 text-xs capitalize">{n.reason}</td>
                    <td className="p-3 text-right font-medium">${(n.total || 0).toFixed(2)}</td>
                    <td className="p-3 text-center">
                      {n.sriStatus === 'authorized' ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                          <CheckCircle2 className="w-3 h-3" /> Autorizada
                        </span>
                      ) : (
                        <button
                          onClick={() => emit(n._id)}
                          disabled={sending === n._id}
                          className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline disabled:opacity-50"
                        >
                          <Send className="w-3 h-3" />
                          {sending === n._id ? 'Enviando...' : 'Enviar al SRI'}
                        </button>
                      )}
                    </td>
                    <td className="p-3 text-center">
                      {n.sriStatus !== 'authorized' && (
                        <button onClick={() => remove(n._id)} className="text-red-600 hover:bg-red-50 p-1 rounded">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
    </div>
  );
}