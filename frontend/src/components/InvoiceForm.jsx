import { useState, useEffect } from 'react';
import api from '../api/axios';
import {
  Hash, Save, X, AlertCircle, Loader2, Sparkles, Pencil, Plus,
  FileText, User, CreditCard, Package, Calculator,
} from 'lucide-react';

// Unidades discretas → fuerza enteros
const INTEGER_UNITS = ['Unidad', 'Par', 'Docena', 'Caja'];
const isIntegerUnit = (unit) => INTEGER_UNITS.includes(unit);

// Bloque con título e ícono
function Section({ icon: Icon, title, subtitle, children }) {
  return (
    <div className="border border-slate-200 rounded-2xl overflow-hidden">
      <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-start gap-3">
        <div className="w-8 h-8 bg-white rounded-lg flex items-center justify-center border border-slate-200 flex-shrink-0">
          <Icon className="w-4 h-4 text-blue-600" />
        </div>
        <div>
          <h3 className="font-semibold text-slate-800 text-sm">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
      </div>
      <div className="p-4 space-y-3">{children}</div>
    </div>
  );
}

const EMPTY_ITEM = {
  product: null, productCode: '', description: '', unit: 'Unidad',
  quantity: 1, unitPrice: 0, discount: 0, taxRate: 15,
};

export default function InvoiceForm({ onSuccess, invoiceId = null }) {
  const isEdit = !!invoiceId;
  const [autoNumber, setAutoNumber] = useState(true);
  const [form, setForm] = useState({
    type: 'sale', number: '', date: new Date().toISOString().split('T')[0], dueDate: '',
    contact: '', paymentMethod: 'cash', paymentTerms: 0,
    items: [{ ...EMPTY_ITEM }], notes: '',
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
    if (!invoiceId) return;
    api.get(`/invoices/${invoiceId}`).then(({ data }) => {
      setForm({
        type: data.type, number: data.number || '',
        date: data.date ? new Date(data.date).toISOString().split('T')[0] : '',
        dueDate: data.dueDate ? new Date(data.dueDate).toISOString().split('T')[0] : '',
        contact: data.contact?._id || data.contact || '',
        paymentMethod: data.paymentMethod || 'cash',
        paymentTerms: data.paymentTerms || 0,
        items: data.items?.map((it) => ({
          product: it.product || null, productCode: it.productCode || '',
          description: it.description, unit: it.unit || 'Unidad',
          quantity: it.quantity, unitPrice: it.unitPrice,
          discount: it.discount || 0, taxRate: it.taxRate ?? 15,
        })) || [],
        notes: data.notes || '',
      });
      setAutoNumber(false);
    }).catch(console.error);
  }, [invoiceId]);

  const handleTypeChange = (newType) => {
    setForm({ ...form, type: newType, contact: '' });
    if (!isEdit) setAutoNumber(newType === 'sale');
  };

  const updateItem = (i, field, value) => {
    const items = [...form.items];
    if (['description', 'productCode', 'unit'].includes(field)) {
      items[i][field] = value;
    } else {
      let num = Number(value);
      // Si es cantidad y la unidad es entera, redondear
      if (field === 'quantity' && isIntegerUnit(items[i].unit)) {
        num = Math.max(1, Math.round(num) || 1);
      }
      items[i][field] = num;
    }
    setForm({ ...form, items });
  };

  const selectProduct = (i, productId) => {
    const items = [...form.items];
    const prod = products.find((p) => p._id === productId);
    if (prod) {
      items[i] = {
        ...items[i],
        product: prod._id,
        productCode: prod.code,
        description: prod.name,
        unit: prod.unit || 'Unidad',
        unitPrice: form.type === 'purchase'
          ? (prod.avgCost || prod.unitCost || 0)
          : (prod.price || 0),
        taxRate: prod.taxRate ?? 15,
        // Si es unitario, cantidad se mantiene entera
        quantity: isIntegerUnit(prod.unit || 'Unidad')
          ? Math.max(1, Math.round(items[i].quantity || 1))
          : (items[i].quantity || 1),
      };
    } else {
      items[i] = { ...EMPTY_ITEM };
    }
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
        items: form.items.map((it) => ({
          product: it.product || undefined,
          productCode: it.productCode || undefined,
          description: it.description,
          unit: it.unit,
          quantity: isIntegerUnit(it.unit) ? Math.max(1, Math.round(it.quantity)) : Number(it.quantity),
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
    } finally {
      setLoading(false);
    }
  };

  const filteredContacts = contacts.filter((c) =>
    form.type === 'sale' ? c.type === 'client' : c.type === 'supplier'
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl flex gap-2 text-sm">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> {error}
        </div>
      )}

      {/* ─── Comprobante ─── */}
      <Section
        icon={FileText}
        title="Información del comprobante"
        subtitle="Tipo, número y fechas del documento"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Tipo de documento</label>
            <select
              value={form.type}
              onChange={(e) => handleTypeChange(e.target.value)}
              className="w-full border rounded-xl px-3 py-2 text-sm bg-white"
            >
              <option value="sale">Venta (factura emitida)</option>
              <option value="purchase">Compra (factura recibida)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Fecha de emisión *</label>
            <input
              type="date"
              required
              value={form.date}
              onChange={(e) => setForm({ ...form, date: e.target.value })}
              className="w-full border rounded-xl px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Fecha de vencimiento</label>
            <input
              type="date"
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
              className="w-full border rounded-xl px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Numeración</label>
          <div className="flex flex-wrap gap-2 items-center">
            <div className="inline-flex rounded-lg border p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setAutoNumber(true)}
                className={`px-3 py-1.5 text-xs rounded-md font-medium flex items-center gap-1 ${
                  autoNumber ? 'bg-white shadow text-blue-600' : 'text-slate-500'
                }`}
              >
                <Sparkles className="w-3 h-3" /> Automático
              </button>
              <button
                type="button"
                onClick={() => setAutoNumber(false)}
                className={`px-3 py-1.5 text-xs rounded-md font-medium flex items-center gap-1 ${
                  !autoNumber ? 'bg-white shadow text-blue-600' : 'text-slate-500'
                }`}
              >
                <Pencil className="w-3 h-3" /> Manual
              </button>
            </div>
            {autoNumber ? (
              <span className="text-xs text-slate-500 italic flex items-center gap-1">
                <Hash className="w-3 h-3" /> Se generará al guardar (ej: 001-001-000000001)
              </span>
            ) : (
              <input
                required
                placeholder="001-001-000000123"
                value={form.number}
                onChange={(e) => setForm({ ...form, number: e.target.value })}
                className="flex-1 min-w-[180px] border rounded-xl px-3 py-2 text-sm font-mono"
              />
            )}
          </div>
        </div>
      </Section>

      {/* ─── Contacto ─── */}
      <Section
        icon={User}
        title={form.type === 'sale' ? 'Datos del cliente' : 'Datos del proveedor'}
        subtitle={form.type === 'sale' ? '¿A quién se emite la factura?' : '¿De quién se recibe la factura?'}
      >
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">
            {form.type === 'sale' ? 'Cliente' : 'Proveedor'} *
          </label>
          <select
            required
            value={form.contact}
            onChange={(e) => setForm({ ...form, contact: e.target.value })}
            className="w-full border rounded-xl px-3 py-2 text-sm bg-white"
          >
            <option value="">— Selecciona un contacto —</option>
            {filteredContacts.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name} · RUC/Céd: {c.taxId || 'sin identificación'}
              </option>
            ))}
          </select>
          <p className="text-xs text-slate-500 mt-1">
            ¿No aparece? Créalo primero en <strong>Contactos</strong>.
          </p>
        </div>
      </Section>

      {/* ─── Pago ─── */}
      <Section icon={CreditCard} title="Forma de pago" subtitle="Cómo se cancela o cancelará el documento">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Método</label>
            <select
              value={form.paymentMethod}
              onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
              className="w-full border rounded-xl px-3 py-2 text-sm bg-white"
            >
              <option value="cash">Efectivo</option>
              <option value="transfer">Transferencia</option>
              <option value="card">Tarjeta de crédito/débito</option>
              <option value="credit">Crédito</option>
              <option value="check">Cheque</option>
              <option value="other">Otro</option>
            </select>
          </div>
          {form.paymentMethod === 'credit' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Días de crédito</label>
              <input
                type="number"
                min="0"
                step="1"
                value={form.paymentTerms}
                onChange={(e) => setForm({ ...form, paymentTerms: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
                className="w-full border rounded-xl px-3 py-2 text-sm"
              />
            </div>
          )}
        </div>
      </Section>

      {/* ─── Ítems ─── */}
      <Section
        icon={Package}
        title="Productos y servicios"
        subtitle="Puedes elegir productos del inventario o escribir líneas libres"
      >
        <div className="space-y-2">
          {form.items.map((it, i) => {
            const isInt = isIntegerUnit(it.unit);
            return (
              <div
                key={i}
                className="grid grid-cols-12 gap-2 items-start bg-slate-50 rounded-xl p-3 border border-slate-200"
              >
                <div className="col-span-12 md:col-span-3">
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                    Producto
                  </label>
                  <select
                    value={it.product || ''}
                    onChange={(e) => selectProduct(i, e.target.value)}
                    className="w-full border rounded-lg px-2 py-1.5 text-sm bg-white"
                  >
                    <option value="">— Línea libre —</option>
                    {products.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.code} · {p.name}
                        {p.trackStock ? ` (stock: ${p.stock})` : ''}
                      </option>
                    ))}
                  </select>
                  {it.productCode && (
                    <p className="text-[10px] text-slate-500 mt-1">Código: {it.productCode}</p>
                  )}
                </div>

                <div className="col-span-12 md:col-span-3">
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                    Descripción *
                  </label>
                  <input
                    required
                    placeholder="Descripción del ítem"
                    value={it.description}
                    onChange={(e) => updateItem(i, 'description', e.target.value)}
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>

                <div className="col-span-6 md:col-span-1">
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                    Cant. {isInt && <span className="text-blue-600">(entero)</span>}
                  </label>
                  <input
                    required
                    type="number"
                    min={isInt ? 1 : 0.01}
                    step={isInt ? 1 : 0.01}
                    value={it.quantity}
                    onChange={(e) => updateItem(i, 'quantity', e.target.value)}
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>

                <div className="col-span-6 md:col-span-1">
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">P.unit</label>
                  <input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={it.unitPrice}
                    onChange={(e) => updateItem(i, 'unitPrice', e.target.value)}
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>

                <div className="col-span-6 md:col-span-1">
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">Desc. $</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={it.discount}
                    onChange={(e) => updateItem(i, 'discount', e.target.value)}
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>

                <div className="col-span-6 md:col-span-1">
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">IVA %</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={it.taxRate}
                    onChange={(e) => updateItem(i, 'taxRate', e.target.value)}
                    className="w-full border rounded-lg px-2 py-1.5 text-sm"
                  />
                </div>

                <div className="col-span-9 md:col-span-1">
                  <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">Subtotal</label>
                  <p className="text-sm font-semibold text-slate-800 py-1.5 text-right">
                    ${((it.quantity * it.unitPrice) - (it.discount || 0)).toFixed(2)}
                  </p>
                </div>

                <div className="col-span-3 md:col-span-1 flex items-end justify-end">
                  <button
                    type="button"
                    onClick={() => removeItem(i)}
                    disabled={form.items.length === 1}
                    className="p-1.5 text-red-500 hover:bg-red-50 rounded-lg disabled:opacity-30"
                    title="Eliminar ítem"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={addItem}
          className="w-full border-2 border-dashed border-slate-300 hover:border-blue-400 hover:bg-blue-50/50 text-slate-600 hover:text-blue-600 py-2 rounded-xl text-sm font-medium flex items-center justify-center gap-2 transition"
        >
          <Plus className="w-4 h-4" /> Añadir ítem
        </button>
      </Section>

      {/* ─── Notas y totales ─── */}
      <Section icon={Calculator} title="Notas y totales" subtitle="Observaciones y resumen del comprobante">
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Observaciones (opcional)</label>
          <textarea
            rows={2}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="Observaciones, condiciones especiales, etc."
            className="w-full border rounded-xl px-3 py-2 text-sm"
          />
        </div>

        <div className="bg-slate-50 rounded-xl p-4 space-y-1.5 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-600">Subtotal</span>
            <span className="font-medium">${subtotal.toFixed(2)}</span>
          </div>
          {discountTotal > 0 && (
            <div className="flex justify-between">
              <span className="text-slate-600">Descuento</span>
              <span className="font-medium text-orange-600">-${discountTotal.toFixed(2)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-slate-600">IVA</span>
            <span className="font-medium">${taxTotal.toFixed(2)}</span>
          </div>
          <div className="flex justify-between border-t border-slate-300 pt-2 text-base">
            <span className="font-bold text-slate-900">Total</span>
            <span className="font-bold text-blue-600 text-lg">${total.toFixed(2)}</span>
          </div>
        </div>
      </Section>

      {/* Botones */}
      <div className="flex justify-end gap-2 sticky bottom-0 bg-white py-3 -mx-2 px-2 border-t">
        <button
          type="button"
          onClick={onSuccess}
          className="px-4 py-2.5 text-sm border border-slate-300 rounded-xl hover:bg-slate-50 font-medium"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={loading}
          className="px-6 py-2.5 text-sm bg-blue-600 hover:bg-blue-700 text-white rounded-xl flex items-center gap-2 disabled:opacity-50 font-medium shadow-lg shadow-blue-500/20"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {isEdit ? 'Guardar cambios' : 'Guardar factura'}
        </button>
      </div>
    </form>
  );
}