import { useState } from 'react';
import api from '../api/axios';

export default function InvoiceForm({ onSuccess }) {
  const [form, setForm] = useState({
    type: 'sale',
    number: '',
    date: new Date().toISOString().split('T')[0],
    contact: '',
    items: [{ description: '', quantity: 1, unitPrice: 0, taxRate: 21 }],
    notes: ''
  });

  const addItem = () => {
    setForm({ ...form, items: [...form.items, { description: '', quantity: 1, unitPrice: 0, taxRate: 21 }] });
  };

  const updateItem = (index, field, value) => {
    const newItems = [...form.items];
    newItems[index][field] = value;
    setForm({ ...form, items: newItems });
  };

  const removeItem = (index) => {
    setForm({ ...form, items: form.items.filter((_, i) => i !== index) });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/invoices', form);
      onSuccess?.();
    } catch (error) {
      alert(error.response?.data?.message || 'Error al guardar');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4 p-4 bg-white rounded shadow">
      <div className="flex gap-4">
        <select value={form.type} onChange={(e) => setForm({...form, type: e.target.value})} className="border p-2 rounded">
          <option value="sale">Venta</option>
          <option value="purchase">Compra</option>
        </select>
        <input type="text" placeholder="Número" value={form.number} onChange={(e) => setForm({...form, number: e.target.value})} className="border p-2 rounded" required />
        <input type="date" value={form.date} onChange={(e) => setForm({...form, date: e.target.value})} className="border p-2 rounded" required />
      </div>
      {/* Selector de contacto (se asume que hay un componente aparte) */}
      <input type="text" placeholder="ID del contacto" value={form.contact} onChange={(e) => setForm({...form, contact: e.target.value})} className="border p-2 rounded w-full" required />

      <div>
        <h3 className="font-bold">Ítems</h3>
        {form.items.map((item, idx) => (
          <div key={idx} className="flex gap-2 mb-2">
            <input type="text" placeholder="Descripción" value={item.description} onChange={(e) => updateItem(idx, 'description', e.target.value)} className="border p-2 rounded flex-1" required />
            <input type="number" placeholder="Cant." value={item.quantity} onChange={(e) => updateItem(idx, 'quantity', parseFloat(e.target.value))} className="border p-2 rounded w-20" required />
            <input type="number" placeholder="Precio" value={item.unitPrice} onChange={(e) => updateItem(idx, 'unitPrice', parseFloat(e.target.value))} className="border p-2 rounded w-24" required />
            <input type="number" placeholder="IVA %" value={item.taxRate} onChange={(e) => updateItem(idx, 'taxRate', parseFloat(e.target.value))} className="border p-2 rounded w-20" />
            <button type="button" onClick={() => removeItem(idx)} className="text-red-500">✕</button>
          </div>
        ))}
        <button type="button" onClick={addItem} className="text-blue-600 text-sm">+ Añadir ítem</button>
      </div>
      <textarea placeholder="Notas" value={form.notes} onChange={(e) => setForm({...form, notes: e.target.value})} className="border p-2 rounded w-full" />
      <button type="submit" className="bg-blue-600 text-white px-4 py-2 rounded">Guardar Factura</button>
    </form>
  );
}