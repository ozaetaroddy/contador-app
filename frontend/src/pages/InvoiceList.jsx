import { useEffect, useState } from 'react';
import api from '../api/axios';
import InvoiceForm from '../components/InvoiceForm';
import { FileText, Download, Trash2, Filter } from 'lucide-react';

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
      setInvoices(data.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInvoices();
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

  const downloadRide = async (invoiceId, invoiceNumber) => {
    try {
      const token = localStorage.getItem('token');
      const baseUrl = import.meta.env.VITE_API_BASE_URL;
      const response = await fetch(`${baseUrl}/invoices/${invoiceId}/ride`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.message || 'Error al generar RIDE');
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `RIDE-${invoiceNumber || invoiceId}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(err.message || 'No se pudo descargar el RIDE');
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Facturas</h1>
          <p className="text-sm text-slate-500">Registro de ventas y compras</p>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm font-medium"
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

      <div className="flex items-center gap-2 mb-4">
        <Filter className="w-4 h-4 text-slate-400" />
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="border border-slate-300 rounded-xl px-3 py-2 text-sm"
        >
          <option value="">Todas</option>
          <option value="sale">Ventas</option>
          <option value="purchase">Compras</option>
        </select>
      </div>

      {loading ? (
        <p className="p-6 text-center text-slate-500">Cargando facturas...</p>
      ) : invoices.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center">
          <FileText className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500">No hay facturas registradas.</p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="p-3 text-left">Número</th>
                <th className="p-3 text-left">Tipo</th>
                <th className="p-3 text-left">Fecha</th>
                <th className="p-3 text-left">Contacto</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3 text-left">Estado</th>
                <th className="p-3 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv._id} className="border-t hover:bg-slate-50">
                  <td className="p-3 font-medium">{inv.number}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium ${
                        inv.type === 'sale'
                          ? 'bg-green-100 text-green-700'
                          : 'bg-orange-100 text-orange-700'
                      }`}
                    >
                      {inv.type === 'sale' ? 'Venta' : 'Compra'}
                    </span>
                  </td>
                  <td className="p-3 text-slate-600">
                    {new Date(inv.date).toLocaleDateString('es-EC')}
                  </td>
                  <td className="p-3 text-slate-600">{inv.contact?.name || '—'}</td>
                  <td className="p-3 text-right font-medium">
                    ${(inv.total || 0).toFixed(2)}
                  </td>
                  <td className="p-3">
                    <span className="text-xs capitalize text-slate-500">
                      {inv.status || 'draft'}
                    </span>
                  </td>
                  <td className="p-3">
                    <div className="flex items-center justify-center gap-2">
                      <button
                        onClick={() => downloadRide(inv._id, inv.number)}
                        title="Descargar RIDE"
                        className="p-1 text-blue-600 hover:bg-blue-50 rounded"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(inv._id)}
                        title="Eliminar"
                        className="p-1 text-red-600 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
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