import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/axios';
import InvoiceForm from '../components/InvoiceForm';
import { FileText, Download, Trash2, Filter, Printer, Pencil, TrendingUp, TrendingDown, Wallet } from 'lucide-react';

export default function InvoiceList() {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const navigate = useNavigate();

  const load = async () => {
    setLoading(true);
    try {
      const params = filterType ? { type: filterType } : {};
      const { data } = await api.get('/invoices', { params });
      setInvoices(data.data || []);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [filterType]);

  const handleDelete = async (id) => {
    if (!confirm('¿Eliminar esta factura? Se revertirá el stock.')) return;
    try { await api.delete(`/invoices/${id}`); load(); }
    catch (err) { alert(err.response?.data?.message || 'Error'); }
  };

  const downloadRide = async (id, number) => {
    try {
      const token = localStorage.getItem('token');
      const baseUrl = import.meta.env.VITE_API_BASE_URL;
      const res = await fetch(`${baseUrl}/invoices/${id}/ride`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error((await res.json()).message || 'Error');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `RIDE-${number}.pdf`; a.click();
      URL.revokeObjectURL(url);
    } catch (err) { alert(err.message); }
  };

  // Totales para KPIs
  const salesTotal = invoices.filter(i => i.type === 'sale').reduce((s, i) => s + (i.total || 0), 0);
  const purchasesTotal = invoices.filter(i => i.type === 'purchase').reduce((s, i) => s + (i.total || 0), 0);
  const balance = salesTotal - purchasesTotal;

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Facturas de venta y compra</h1>
          <p className="text-sm text-slate-500">
            Registra aquí tus comprobantes. Puedes editarlos, imprimirlos o descargar el RIDE en PDF.
          </p>
        </div>
        <button
          onClick={() => { setEditingId(null); setShowForm(true); }}
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm font-medium shadow-lg shadow-blue-500/20"
        >
          + Nueva factura
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
        <div className="bg-white border rounded-2xl p-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-emerald-100 text-emerald-600 rounded-xl flex items-center justify-center">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs text-slate-500">Total ventas</p>
            <p className="text-xl font-bold text-slate-900">${salesTotal.toFixed(2)}</p>
          </div>
        </div>
        <div className="bg-white border rounded-2xl p-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-red-100 text-red-600 rounded-xl flex items-center justify-center">
            <TrendingDown className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs text-slate-500">Total compras</p>
            <p className="text-xl font-bold text-slate-900">${purchasesTotal.toFixed(2)}</p>
          </div>
        </div>
        <div className="bg-white border rounded-2xl p-4 flex items-center gap-3">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${balance >= 0 ? 'bg-blue-100 text-blue-600' : 'bg-orange-100 text-orange-600'}`}>
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs text-slate-500">Balance</p>
            <p className={`text-xl font-bold ${balance >= 0 ? 'text-slate-900' : 'text-orange-600'}`}>${balance.toFixed(2)}</p>
          </div>
        </div>
      </div>

      {showForm && (
        <div className="mb-6">
          <InvoiceForm
            invoiceId={editingId}
            onSuccess={() => { setShowForm(false); setEditingId(null); load(); }}
          />
        </div>
      )}

      {/* Filtros */}
      <div className="bg-white border rounded-2xl p-3 mb-4 flex items-center gap-2">
        <Filter className="w-4 h-4 text-slate-400" />
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
        >
          <option value="">Todos los comprobantes</option>
          <option value="sale">Solo ventas</option>
          <option value="purchase">Solo compras</option>
        </select>
      </div>

      {/* Tabla */}
      {loading ? (
        <p className="p-6 text-center text-slate-500">Cargando...</p>
      ) : invoices.length === 0 ? (
        <div className="bg-white border rounded-2xl p-12 text-center">
          <FileText className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="font-medium text-slate-700">No hay facturas registradas</p>
          <p className="text-sm text-slate-500 mt-1">Crea la primera con el botón "Nueva factura".</p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="p-3 text-left">Número</th>
                <th className="p-3 text-left">Tipo</th>
                <th className="p-3 text-left">Fecha</th>
                <th className="p-3 text-left">Contacto</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv._id} className="border-t hover:bg-slate-50">
                  <td className="p-3 font-mono text-xs">{inv.number}</td>
                  <td className="p-3">
                    <span className={`px-2 py-1 rounded-full text-xs font-medium ${inv.type === 'sale' ? 'bg-emerald-100 text-emerald-700' : 'bg-orange-100 text-orange-700'}`}>
                      {inv.type === 'sale' ? 'Venta' : 'Compra'}
                    </span>
                  </td>
                  <td className="p-3 text-slate-600">{new Date(inv.date).toLocaleDateString('es-EC')}</td>
                  <td className="p-3 text-slate-600">{inv.contact?.name || '—'}</td>
                  <td className="p-3 text-right font-medium">${(inv.total || 0).toFixed(2)}</td>
                  <td className="p-3">
                    <div className="flex items-center justify-center gap-1">
                      <button onClick={() => navigate(`/facturas/${inv._id}/imprimir`)} title="Ver / Imprimir" className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"><Printer className="w-4 h-4" /></button>
                      <button onClick={() => downloadRide(inv._id, inv.number)} title="RIDE PDF" className="p-1.5 text-blue-600 hover:bg-blue-50 rounded"><Download className="w-4 h-4" /></button>
                      <button onClick={() => { setEditingId(inv._id); setShowForm(true); }} title="Editar" className="p-1.5 text-blue-600 hover:bg-blue-50 rounded"><Pencil className="w-4 h-4" /></button>
                      <button onClick={() => handleDelete(inv._id)} title="Eliminar" className="p-1.5 text-red-600 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4" /></button>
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