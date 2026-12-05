import { useEffect, useState } from 'react';
import api from '../api/axios';
import InvoiceForm from '../components/InvoiceForm';

export default function InvoiceList() {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState('');
  const [showForm, setShowForm] = useState(false);

  const loadInvoices = async () => {
    setLoading(true);
    try {
      const params = filterType ? { type: filterType } : {};
      const { data } = await api.get('/invoices', { params });
      setInvoices(data.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInvoices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterType]);

  const handleDelete = async (id) => {
    if (!confirm('¿Eliminar esta factura?')) return;
    try {
      await api.delete(`/invoices/${id}`);
      loadInvoices();
    } catch (err) {
      alert(err.response?.data?.message || 'Error al eliminar');
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold">Facturas</h1>
        <button
          onClick={() => setShowForm(!showForm)}
          className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
        >
          {showForm ? 'Cancelar' : '+ Nueva factura'}
        </button>
      </div>

      {showForm && (
        <div className="mb-6">
          <InvoiceForm
            onSuccess={() => {
              setShowForm(false);
              loadInvoices();
            }}
          />
        </div>
      )}

      <div className="mb-4">
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="border rounded px-3 py-2"
        >
          <option value="">Todas</option>
          <option value="sale">Ventas</option>
          <option value="purchase">Compras</option>
        </select>
      </div>

      {loading ? (
        <p>Cargando...</p>
      ) : invoices.length === 0 ? (
        <p className="text-gray-500">No hay facturas registradas.</p>
      ) : (
        <div className="overflow-x-auto bg-white rounded shadow">
          <table className="w-full text-sm">
            <thead className="bg-gray-100">
              <tr>
                <th className="p-3 text-left">Número</th>
                <th className="p-3 text-left">Tipo</th>
                <th className="p-3 text-left">Fecha</th>
                <th className="p-3 text-left">Contacto</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3 text-left">Estado</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv._id} className="border-t">
                  <td className="p-3">{inv.number}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-1 rounded text-xs ${
                        inv.type === 'sale'
                          ? 'bg-green-100 text-green-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {inv.type === 'sale' ? 'Venta' : 'Compra'}
                    </span>
                  </td>
                  <td className="p-3">{new Date(inv.date).toLocaleDateString()}</td>
                  <td className="p-3">{inv.contact?.name || '—'}</td>
                  <td className="p-3 text-right">${inv.total.toFixed(2)}</td>
                  <td className="p-3">{inv.status}</td>
                  <td className="p-3">
                    <button
                      onClick={() => handleDelete(inv._id)}
                      className="text-red-600 text-xs hover:underline"
                    >
                      Eliminar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}