import { useEffect, useState } from 'react';
import api from '../api/axios';

const TIPOS_ID = [
  { value: '04', label: 'RUC' },
  { value: '05', label: 'Cédula' },
  { value: '06', label: 'Pasaporte' },
  { value: '07', label: 'Consumidor Final' },
  { value: '08', label: 'Identificación del Exterior' },
];

const FORMAS_PAGO = [
  { value: '01', label: 'Efectivo' },
  { value: '16', label: 'Tarjeta de débito' },
  { value: '19', label: 'Tarjeta de crédito' },
  { value: '20', label: 'Transferencia / Depósito' },
];

export default function EmitirFactura() {
  const [contacts, setContacts] = useState([]);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState([{ descripcion: '', cantidad: 1, precioUnitario: 0, descuento: 0, tarifaIva: 15 }]);
  const [form, setForm] = useState({
    fechaEmision: new Date().toLocaleDateString('es-EC'),
    tipoIdentificacionComprador: '07',
    razonSocialComprador: 'CONSUMIDOR FINAL',
    identificacionComprador: '9999999999999',
    formaPago: '01',
    propina: 0,
  });

  useEffect(() => {
    api.get('/contacts', { params: { type: 'client', limit: 200 } })
      .then(({ data }) => setContacts(data.data || []))
      .catch(console.error);
  }, []);

  const selectClient = (contactId) => {
    const c = contacts.find((x) => x._id === contactId);
    if (!c) return;
    setForm({
      ...form,
      tipoIdentificacionComprador: c.taxId?.length === 13 ? '04' : '05',
      razonSocialComprador: c.name,
      identificacionComprador: c.taxId || '',
    });
  };

  const updateItem = (i, field, value) => {
    const next = [...items];
    next[i][field] = field === 'descripcion' ? value : Number(value);
    setItems(next);
  };

  const addItem = () => setItems([...items, { descripcion: '', cantidad: 1, precioUnitario: 0, descuento: 0, tarifaIva: 15 }]);
  const removeItem = (i) => setItems(items.filter((_, idx) => idx !== i));

  const calc = () => {
    let subtotal = 0, iva = 0;
    items.forEach((it) => {
      const line = it.cantidad * it.precioUnitario - it.descuento;
      subtotal += line;
      iva += line * (it.tarifaIva / 100);
    });
    return { subtotal, iva, total: subtotal + iva + Number(form.propina || 0) };
  };

  const { subtotal, iva, total } = calc();

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    setLoading(true);
    try {
      const body = {
        fechaEmision: form.fechaEmision,
        tipoIdentificacionComprador: form.tipoIdentificacionComprador,
        razonSocialComprador: form.razonSocialComprador,
        identificacionComprador: form.identificacionComprador,
        totalSinImpuestos: Number(subtotal.toFixed(2)),
        totalConImpuestos: [
          { codigo: '2', codigoPorcentaje: '4', baseImponible: Number(subtotal.toFixed(2)), valor: Number(iva.toFixed(2)) },
        ],
        propina: Number(form.propina || 0),
        importeTotal: Number(total.toFixed(2)),
        moneda: 'DOLAR',
        pagos: [{ formaPago: form.formaPago, total: Number(total.toFixed(2)) }],
        detalles: items.map((it, i) => ({
          codigoPrincipal: `ITEM${i + 1}`,
          descripcion: it.descripcion,
          cantidad: it.cantidad,
          precioUnitario: it.precioUnitario,
          descuento: it.descuento,
          precioTotalSinImpuesto: Number((it.cantidad * it.precioUnitario - it.descuento).toFixed(2)),
          impuestos: [
            {
              codigo: '2', codigoPorcentaje: '4', tarifa: it.tarifaIva,
              baseImponible: Number((it.cantidad * it.precioUnitario - it.descuento).toFixed(2)),
              valor: Number(((it.cantidad * it.precioUnitario - it.descuento) * (it.tarifaIva / 100)).toFixed(2)),
            },
          ],
        })),
      };
      const { data } = await api.post('/facturas/emitir', body);
      setResult(data);
    } catch (err) {
      setError(err.response?.data?.message || 'Error al emitir la factura');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Emitir Factura al SRI</h1>
      <p className="text-sm text-slate-500 mb-6">Genera, firma y envía un comprobante electrónico</p>

      {error && <div className="bg-red-50 text-red-700 p-3 rounded-lg mb-4 text-sm">{error}</div>}

      {result && (
        <div className={`p-4 rounded-lg mb-4 border ${result.estado === 'AUTORIZADO' ? 'bg-green-50 border-green-300' : 'bg-yellow-50 border-yellow-300'}`}>
          <p className="font-semibold mb-1">Estado: {result.estado}</p>
          {result.claveAcceso && <p className="text-sm break-all"><strong>Clave de acceso:</strong> {result.claveAcceso}</p>}
          {result.numeroAutorizacion && <p className="text-sm break-all"><strong>N° autorización:</strong> {result.numeroAutorizacion}</p>}
          {result.mensajes?.length > 0 && (
            <ul className="text-sm mt-2 list-disc list-inside text-slate-700">
              {result.mensajes.map((m, i) => <li key={i}>{m.mensaje || JSON.stringify(m)}</li>)}
            </ul>
          )}
        </div>
      )}

      <form onSubmit={submit} className="space-y-4">
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <h2 className="font-semibold mb-3">Comprador</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <select onChange={(e) => selectClient(e.target.value)} className="border rounded-lg px-3 py-2 text-sm md:col-span-3">
              <option value="">Seleccionar cliente registrado (opcional)</option>
              {contacts.map((c) => <option key={c._id} value={c._id}>{c.name} — {c.taxId}</option>)}
            </select>
            <select value={form.tipoIdentificacionComprador} onChange={(e) => setForm({ ...form, tipoIdentificacionComprador: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
              {TIPOS_ID.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
            <input required placeholder="Identificación" value={form.identificacionComprador} onChange={(e) => setForm({ ...form, identificacionComprador: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <input required placeholder="Razón social" value={form.razonSocialComprador} onChange={(e) => setForm({ ...form, razonSocialComprador: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
          </div>
        </section>

        <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold">Ítems</h2>
            <button type="button" onClick={addItem} className="text-blue-600 text-sm hover:underline">+ Añadir ítem</button>
          </div>
          <div className="space-y-2">
            {items.map((it, i) => (
              <div key={i} className="grid grid-cols-1 md:grid-cols-12 gap-2">
                <input required placeholder="Descripción" value={it.descripcion} onChange={(e) => updateItem(i, 'descripcion', e.target.value)} className="border rounded-lg px-2 py-1 text-sm md:col-span-4" />
                <input required type="number" min="0" placeholder="Cant." value={it.cantidad} onChange={(e) => updateItem(i, 'cantidad', e.target.value)} className="border rounded-lg px-2 py-1 text-sm md:col-span-1" />
                <input required type="number" min="0" step="0.01" placeholder="Precio" value={it.precioUnitario} onChange={(e) => updateItem(i, 'precioUnitario', e.target.value)} className="border rounded-lg px-2 py-1 text-sm md:col-span-2" />
                <input type="number" min="0" step="0.01" placeholder="Desc." value={it.descuento} onChange={(e) => updateItem(i, 'descuento', e.target.value)} className="border rounded-lg px-2 py-1 text-sm md:col-span-2" />
                <input type="number" min="0" placeholder="IVA%" value={it.tarifaIva} onChange={(e) => updateItem(i, 'tarifaIva', e.target.value)} className="border rounded-lg px-2 py-1 text-sm md:col-span-1" />
                <button type="button" onClick={() => removeItem(i)} className="text-red-600 text-sm md:col-span-2">Eliminar</button>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <h2 className="font-semibold mb-3">Totales y pago</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-slate-600">Subtotal:</span><span>${subtotal.toFixed(2)}</span></div>
              <div className="flex justify-between"><span className="text-slate-600">IVA:</span><span>${iva.toFixed(2)}</span></div>
              <div className="flex justify-between font-bold border-t pt-1"><span>Total:</span><span>${total.toFixed(2)}</span></div>
            </div>
            <div className="space-y-2">
              <select value={form.formaPago} onChange={(e) => setForm({ ...form, formaPago: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm">
                {FORMAS_PAGO.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
              <input type="number" step="0.01" placeholder="Propina" value={form.propina} onChange={(e) => setForm({ ...form, propina: e.target.value })} className="w-full border rounded-lg px-3 py-2 text-sm" />
            </div>
          </div>
        </section>

        <button type="submit" disabled={loading} className="w-full md:w-auto bg-green-600 hover:bg-green-700 text-white px-6 py-3 rounded-lg font-medium disabled:opacity-50">
          {loading ? 'Enviando al SRI...' : '📤 Emitir y enviar al SRI'}
        </button>
      </form>
    </div>
  );
}