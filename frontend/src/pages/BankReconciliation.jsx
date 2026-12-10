import { useEffect, useState } from 'react';
import api from '../api/axios';
import { Landmark, Upload, CheckCircle2, XCircle } from 'lucide-react';

export default function BankReconciliation() {
  const [movements, setMovements] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [mRes, iRes] = await Promise.all([
        api.get('/bank'),
        api.get('/invoices', { params: { status: 'draft', limit: 500 } }),
      ]);
      setMovements(mRes.data.data || []);
      setInvoices(iRes.data.data || []);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const importCsv = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api.post('/bank/import-csv', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      load();
    } catch (err) { alert(err.response?.data?.message || 'Error'); }
    finally { setImporting(false); }
  };

  const match = async (movId, invoiceId) => {
    if (!invoiceId) return;
    try {
      await api.post(`/bank/${movId}/match`, { invoiceId });
      load();
    } catch (err) { alert(err.response?.data?.message || 'Error'); }
  };

  const unmatch = async (id) => {
    try { await api.post(`/bank/${id}/unmatch`); load(); }
    catch (err) { alert('Error'); }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Conciliación bancaria</h1>
          <p className="text-sm text-slate-500">Importa extractos CSV y concilia con facturas</p>
        </div>
        <label className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm cursor-pointer flex items-center gap-2">
          <Upload className="w-4 h-4" />
          {importing ? 'Importando...' : 'Importar CSV'}
          <input type="file" accept=".csv" onChange={importCsv} className="hidden" disabled={importing} />
        </label>
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 mb-4 text-xs text-blue-900">
        <p className="font-semibold mb-1">Formato CSV esperado</p>
        <code className="text-xs">fecha,descripcion,monto,referencia</code> — monto positivo = crédito, negativo = débito
      </div>

      <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
        {loading ? <p className="p-6 text-center text-slate-500">Cargando...</p> : movements.length === 0 ? (
          <div className="p-12 text-center">
            <Landmark className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <p className="text-slate-500">No hay movimientos importados</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="p-3 text-left">Fecha</th>
                <th className="p-3 text-left">Descripción</th>
                <th className="p-3 text-right">Monto</th>
                <th className="p-3 text-left">Estado</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {movements.map(m => (
                <tr key={m._id} className="border-t hover:bg-slate-50">
                  <td className="p-3">{new Date(m.date).toLocaleDateString('es-EC')}</td>
                  <td className="p-3">{m.description}</td>
                  <td className={`p-3 text-right font-medium ${m.type === 'credit' ? 'text-green-600' : 'text-red-600'}`}>
                    {m.type === 'credit' ? '+' : '-'}${m.amount.toFixed(2)}
                  </td>
                  <td className="p-3">
                    {m.reconciled ? (
                      <span className="text-xs bg-green-100 text-green-700 px-2 py-1 rounded-full flex items-center gap-1 w-fit">
                        <CheckCircle2 className="w-3 h-3" /> Conciliado
                      </span>
                    ) : (
                      <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-1 rounded-full flex items-center gap-1 w-fit">
                        <XCircle className="w-3 h-3" /> Pendiente
                      </span>
                    )}
                  </td>
                  <td className="p-3">
                    {m.reconciled ? (
                      <button onClick={() => unmatch(m._id)} className="text-xs text-red-600 hover:underline">Desmarcar</button>
                    ) : (
                      <select onChange={(e) => match(m._id, e.target.value)} className="text-xs border rounded px-2 py-1">
                        <option value="">Vincular factura...</option>
                        {invoices.map(i => (
                          <option key={i._id} value={i._id}>{i.number} — ${i.total?.toFixed(2)}</option>
                        ))}
                      </select>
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