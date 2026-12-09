import { useEffect, useState } from 'react';
import api from '../api/axios';
import { BookOpen, Plus, Wand2, Trash2 } from 'lucide-react';

export default function ChartOfAccounts() {
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', type: 'activo', level: 3 });

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/accounts');
      setAccounts(data);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, []);

  const seed = async () => {
    if (!confirm('¿Crear plan de cuentas NIIF PYMES por defecto?')) return;
    try {
      await api.post('/accounts/seed');
      load();
    } catch (err) { alert(err.response?.data?.message || 'Error'); }
  };

  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/accounts', form);
      setShowForm(false);
      setForm({ code: '', name: '', type: 'activo', level: 3 });
      load();
    } catch (err) { alert(err.response?.data?.message || 'Error'); }
  };

  const remove = async (id) => {
    if (!confirm('¿Eliminar cuenta?')) return;
    try { await api.delete(`/accounts/${id}`); load(); } catch (err) { alert(err.response?.data?.message || 'Error'); }
  };

  const grouped = accounts.reduce((acc, a) => {
    if (!acc[a.type]) acc[a.type] = [];
    acc[a.type].push(a);
    return acc;
  }, {});

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Plan de cuentas</h1>
          <p className="text-sm text-slate-500">NIIF para PYMES</p>
        </div>
        <div className="flex gap-2">
          {accounts.length === 0 && (
            <button onClick={seed} className="bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-sm flex items-center gap-2">
              <Wand2 className="w-4 h-4" /> Cargar plan NIIF
            </button>
          )}
          <button onClick={() => setShowForm(true)} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm flex items-center gap-2">
            <Plus className="w-4 h-4" /> Nueva cuenta
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={submit} className="bg-white border rounded-2xl p-4 mb-4 grid grid-cols-1 md:grid-cols-5 gap-2">
          <input required placeholder="Código (1.1.01)" value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} className="border rounded-xl px-3 py-2 text-sm" />
          <input required placeholder="Nombre" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="border rounded-xl px-3 py-2 text-sm md:col-span-2" />
          <select value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} className="border rounded-xl px-3 py-2 text-sm">
            <option value="activo">Activo</option>
            <option value="pasivo">Pasivo</option>
            <option value="patrimonio">Patrimonio</option>
            <option value="ingreso">Ingreso</option>
            <option value="costo">Costo</option>
            <option value="gasto">Gasto</option>
          </select>
          <div className="flex gap-2">
            <button type="submit" className="bg-blue-600 text-white px-4 rounded-xl text-sm">Guardar</button>
            <button type="button" onClick={() => setShowForm(false)} className="px-4 border rounded-xl text-sm">×</button>
          </div>
        </form>
      )}

      {loading ? <p className="p-6 text-center text-slate-500">Cargando...</p> : accounts.length === 0 ? (
        <div className="bg-white border rounded-2xl p-12 text-center">
          <BookOpen className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500">Plan de cuentas vacío. Usa "Cargar plan NIIF" para empezar.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {Object.entries(grouped).map(([type, list]) => (
            <div key={type} className="bg-white rounded-2xl border shadow-sm overflow-hidden">
              <div className="bg-slate-50 px-4 py-2 font-semibold text-sm uppercase text-slate-600">{type}</div>
              <table className="w-full text-sm">
                <tbody>
                  {list.map(a => (
                    <tr key={a._id} className="border-t hover:bg-slate-50">
                      <td className="p-2 font-mono text-slate-600 w-24">{a.code}</td>
                      <td className="p-2">{a.name}</td>
                      <td className="p-2 text-right w-20">
                        <button onClick={() => remove(a._id)} className="text-red-500 hover:text-red-700"><Trash2 className="w-4 h-4" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}