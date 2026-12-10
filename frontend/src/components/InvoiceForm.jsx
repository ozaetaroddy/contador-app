import { useState, useEffect, useRef } from 'react';
import api from '../api/axios';
import { Hash, Save, X, AlertCircle, Loader2, Sparkles, Pencil, Package, Plus } from 'lucide-react';

export default function InvoiceForm({ onSuccess, invoiceId = null }) {
  const isEdit = !!invoiceId;
  const [autoNumber, setAutoNumber] = useState(true);
  const [form, setForm] = useState({
    type: 'sale', number: '', date: new Date().toISOString().split('T')[0], dueDate: '',
    contact: '', paymentMethod: 'cash', paymentTerms: 0,
    items: [{ product: null, productCode: '', description: '', unit: 'Unidad', quantity: 1, unitPrice: 0, discount: 0, taxRate: 15 }],
    notes: '',
  });
  const [contacts, setContacts] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/contacts', { params: { limit: 500 } }).then(({ data }) => setContacts(data.data || [])).catch(console.error);
    api.get('/products', { params: { limit: 500 } }).then(({ data }) => setProducts(data.data || [])).catch(console.error);
  }, []);

  useEffect(() => {
    if (invoiceId) {
      api.get(`/invoices/${invoiceId}`).then(({ data }) => {
        setForm({
          type: data.type, number: data.number || '',
          date: data.date ? new Date(data.date).toISOString().split('T')[0] : '',
          dueDate: data.dueDate ? new Date(data.dueDate).toISOString().split('T')[0] : '',
          contact: data.contact?._id || data.contact || '',
          paymentMethod: data.paymentMethod || 'cash',
          paymentTerms: data.paymentTerms || 0,
          items: data.items?.map(it => ({
            product: it.product || null, productCode: it.productCode || '',
            description: it.description, unit: it.unit || 'Unidad',
            quantity: it.quantity, unitPrice: it.unitPrice,
            discount: it.discount || 0, taxRate: it.taxRate ?? 15,
          })) || [],
          notes: data.notes || '',
        });
        setAutoNumber(false);
      }).catch(console.error);
    }
  }, [invoiceId]);

  const handleTypeChange = (newType) => {
    setForm({ ...form, type: newType, contact: '' });
    if (!isEdit) setAutoNumber(newType === 'sale');
  };

  const updateItem = (i, field, value) => {
    const items = [...form.items];
    items[i][field] = ['description', 'productCode', 'unit'].includes(field) ? value : Number(value);
    setForm({ ...form, items });
  };

  const selectProduct = (i, productId) => {
    const items = [...form.items];
    const prod = products.find(p => p._id === productId);
    if (prod) {
      items[i] = {
        ...items[i],
        product: prod._id,
        productCode: prod.code,
        description: prod.name,
        unit: prod.unit,
        unitPrice: form.type === 'purchase' ? (prod.avgCost || prod.unitCost || 0) : (prod.price || 0),
        taxRate: prod.taxRate ?? 15,
      };
    } else {
      items[i] = { ...items[i], product: null, productCode: '', description: '', unit: 'Unidad', unitPrice: 0, taxRate: 15 };
    }
    setForm({ ...form, items });
  };

  const addItem = () => setForm({
    ...form,
    items: [...form.items, { product: null, productCode: '', description: '', unit: 'Unidad', quantity: 1, unitPrice: 0, discount: 0, taxRate: 15 }],
  });

  const removeItem = (i) => setForm({ ...form, items: form.items.filter((_, idx) => idx !== i) });

  const calc = () => {
    let subtotal = 0, taxTotal = 0, discountTotal = 0;
    form.items.forEach(it => {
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

  const { subtotal, discountTotal, taxTotal, total } = calc();

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const payload = {
        ...form,
        number: autoNumber ? '' : (form.number || '').trim(),
        dueDate: form.dueDate || null,
        items: form.items.map(it => ({
          product: it.product || undefined,
          productCode: it.productCode || undefined,
          description: it.description,
          unit: it.unit,
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice),
          discount: Number(it.discount) || 0,
          taxRate: Number(it.taxRate) || 0,
        })),
      };
      if (isEdit) await api.put(`/invoices/${invoiceId}`, payload);
      else await api.post('/invoices', payload);
      onSuccess?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Error al guardar');
    } finally { setLoading(false); }
  };

  const filteredContacts = contacts.filter(c => form.type === 'sale' ? c.type === 'client' : c.type === 'supplier');

  return (
    <form onSubmit={submit} className="bg-white border rounded-2xl p-6 shadow-sm space-y-4">
      {error && <div className="bg-red-50 text-red-700 p-3 rounded-xl flex gap-2 text-sm"><AlertCircle className="w-4 h-4 mt-0.5" />{error}</div>}

      {/* Tipo + Numeración */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Tipo</label>
          <select value={form.type} onChange={e => handleTypeChange(e.target.value)} className="w-full border rounded-xl px-3 py-2 text-sm">
            <option value="sale">Venta (emitida)</option>
            <option value="purchase">Compra (recibida)</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Numeración</label>
          <div className="flex flex-wrap gap-2 items-center">
            <div className="inline-flex rounded-lg border p-0.5 bg-slate-50">
              <button type="button" onClick={() => setAutoNumber(true)} className={`px-3 py-1 text-xs rounded-md font-medium flex items-center gap-1 ${autoNumber ? 'bg-white shadow text-blue-600' : 'text-slate-500'}`}>
                <Sparkles className="w-3 h-3" /> Automático
              </button>
              <button type="button" onClick={() => setAutoNumber(false)} className={`px-3 py-1 text-xs rounded-md font-medium flex items-center gap-1 ${!autoNumber ? 'bg-white shadow text-blue-600' : 'text-slate-500'}`}>
                <Pencil className="w-3 h-3" /> Manual
              </button>
            </div>
            {autoNumber ? (
              <span className="text-xs text-slate-500 italic flex items-center gap-1"><Hash className="w-3 h-3" />Se generará al guardar</span>
            ) : (
              <input required placeholder="001-001-000000123" value={form.number} onChange={e => setForm({ ...form, number: e.target.value })} className="flex-1 min-w-[180px] border rounded-xl px-3 py-2 text-sm font-mono" />
            )}
          </div>
        </div>
      </div>

      {/* Fechas + Contacto */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Fecha emisión *</label>
          <input type="date" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Fecha vencimiento</label>
          <input type="date" value={form.dueDate} onChange={e => setForm({ ...form, dueDate: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">{form.type === 'sale' ? 'Cliente *' : 'Proveedor *'}</label>
          <select required value={form.contact} onChange={e => setForm({ ...form, contact: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm">
            <option value="">Seleccionar...</option>
            {filteredContacts.map(c => <option key={c._id} value={c._id}>{c.name} — {c.taxId || 's/RUC'}</option>)}
          </select>
        </div>
      </div>

      {/* Pago */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Forma de pago</label>
          <select value={form.paymentMethod} onChange={e => setForm({ ...form, paymentMethod: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm">
            <option value="cash">Efectivo</option>
            <option value="transfer">Transferencia</option>
            <option value="card">Tarjeta</option>
            <option value="credit">Crédito</option>
            <option value="check">Cheque</option>
            <option value="other">Otro</option>
          </select>
        </div>
        {form.paymentMethod === 'credit' && (
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Días de crédito</label>
            <input type="number" min="0" value={form.paymentTerms} onChange={e => setForm({ ...form, paymentTerms: Number(e.target.value) })} className="w-full border rounded-xl px-3 py-2 text-sm" />
          </div>
        )}
      </div>

      {/* Ítems */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="text-sm font-medium text-slate-700">Ítems</label>
          <button type="button" onClick={addItem} className="text-blue-600 text-xs hover:underline flex items-center gap-1"><Plus className="w-3 h-3" />Añadir ítem</button>
        </div>
        <div className="space-y-2">
          {form.items.map((it, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-xl">
              <div className="col-span-3">
                <select value={it.product || ''} onChange={e => selectProduct(i, e.target.value)} className="w-full border rounded-lg px-2 py-1.5 text-sm">
                  <option value="">— Libre —</option>
                  {products.map(p => (
                    <option key={p._id} value={p._id}>
                      {p.code} — {p.name}{p.trackStock ? ` (${p.stock})` : ''}
                    </option>
                  ))}
                </select>
                {it.productCode && <p className="text-[10px] text-slate-500 mt-0.5">{it.productCode}</p>}
              </div>
              <input required placeholder="Descripción" value={it.description} onChange={e => updateItem(i, 'description', e.target.value)} className="col-span-3 border rounded-lg px-2 py-1.5 text-sm" />
              <input required type="number" min="0.01" step="0.01" placeholder="Cant." value={it.quantity} onChange={e => updateItem(i, 'quantity', e.target.value)} className="col-span-1 border rounded-lg px-2 py-1.5 text-sm" />
              <input required type="number" min="0" step="0.01" placeholder="P.unit" value={it.unitPrice} onChange={e => updateItem(i, 'unitPrice', e.target.value)} className="col-span-1 border rounded-lg px-2 py-1.5 text-sm" />
              <input type="number" min="0" step="0.01" placeholder="Desc." value={it.discount} onChange={e => updateItem(i, 'discount', e.target.value)} className="col-span-1 border rounded-lg px-2 py-1.5 text-sm" />
              <input type="number" min="0" max="100" placeholder="IVA" value={it.taxRate} onChange={e => updateItem(i, 'taxRate', e.target.value)} className="col-span-1 border rounded-lg px-2 py-1.5 text-sm" />
              <span className="col-span-1 text-sm text-right font-medium">${((it.quantity * it.unitPrice) - it.discount).toFixed(2)}</span>
              <button type="button" onClick={() => removeItem(i)} disabled={form.items.length === 1} className="col-span-1 text-red-500 disabled:opacity-30 flex justify-center"><X className="w-4 h-4" /></button>
            </div>
          ))}
        </div>
      </div>

      {/* Notas */}
      <textarea rows={2} placeholder="Observaciones" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />

      {/* Totales */}
      <div className="flex flex-wrap items-end justify-between gap-3 pt-3 border-t">
        <div className="text-sm text-slate-600 space-y-0.5">
          <div>Subtotal: <span className="font-medium">${subtotal.toFixed(2)}</span></div>
          {discountTotal > 0 && <div>Descuento: <span className="font-medium text-orange-600">-${discountTotal.toFixed(2)}</span></div>}
          <div>IVA: <span className="font-medium">${taxTotal.toFixed(2)}</span></div>
          <div className="text-base font-bold">Total: <span className="text-blue-600">${total.toFixed(2)}</span></div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onSuccess} className="px-4 py-2 text-sm border rounded-xl">Cancelar</button>
          <button type="submit" disabled={loading} className="px-6 py-2 text-sm bg-blue-600 text-white rounded-xl flex items-center gap-2 disabled:opacity-50">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {isEdit ? 'Guardar cambios' : 'Guardar factura'}
          </button>
        </div>
      </div>
    </form>
  );
}