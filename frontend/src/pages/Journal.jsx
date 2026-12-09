import { useEffect, useState } from 'react';
import api from '../api/axios';
import { Calculator, Plus, Trash2, AlertCircle } from 'lucide-react';

export default function Journal() {
  const [entries, setEntries] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    date: new Date().toISOString().split('T')[0],
    description: '', reference: '',
    lines: [
      { account: '', debit: 0, credit: 0 },
      { account: '', debit: 0, credit: 0 },
    ],
  });

  const load = async () => {
    try {
      const [eRes, aRes] = await Promise.all([
        api.get('/journal'),
        api.get('/accounts'),
      ]);
      setEntries(eRes.data.data || []);
      setAccounts(aRes.data || []);
    } catch (e) { console.error(e); }
  };

  useEffect(() => { load(); }, []);

  const updateLine = (i, field, value) => {
    const lines = [...form.lines];
    lines[i][field] = field === 'account' ? value : Number(value);
    setForm({ ...form, lines });
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/journal', form);
      setShowForm(false);
      setForm({ date: new Date().toISOString().split('T')[0], description: '', reference: '', lines: [{ account: '', debit: 0, credit: 0 }, { account: '', debit: 0, credit: 0 }] });
      load();
    } catch (err) { setError(err.response?.data?.message || 'Error'); }
  };

  const totalDebit = form.lines.reduce((s, l) => s + (l.debit || 0), 0);
  const totalCredit = form.lines.reduce((s, l) => s + (l.credit || 0), 0);

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Libro diario</h1>
          <p className="text-sm text-slate-500">Asientos contables</p>
        </div>
        <button onClick={() => setShowForm(true)} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm flex items-center gap-2">
          <Plus className="w-4 h-4" /> Nuevo asiento
        </button>
      </div>

      {showForm && (
        <form onSubmit={submit} className="bg-white border rounded-2xl p-4 mb-4 shadow-sm">
          {error && <div className="bg-red-50 text-red-700 p-3 rounded-xl mb-3 text-sm flex gap-2"><AlertCircle className="w-4 h-4 mt-0.5" />{error}</div>}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
            <input type="date" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className="border rounded-xl px-3 py-2 text-sm" />
            <input required placeholder="Descripción" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className="border rounded-xl px-3 py-2 text-sm md:col-span-2" />
          </div>

          <div className="space-y-2 mb-3">
            {form.lines.map((l, i) => (
              <div key={i} className="grid grid-cols-12 gap-2">
                <select required value={l.account} onChange={e => updateLine(i, 'account', e.target.value)} className="col-span-6 border rounded-lg px-2 py-1 text-sm">
                  <option value="">Cuenta...</option>
                  {accounts.map(a => <option key={a._id} value={a._id}>{a.code} — {a.name}</option>)}
                </select>
                <input type="number" placeholder="Débito" step="0.01" value={l.debit || ''} onChange={e => updateLine(i, 'debit', e.target.value)} className="col-span-2 border rounded-lg px-2 py-1 text-sm" />
                <input type="number" placeholder="Crédito" step="0.01" value={l.credit || ''} onChange={e => updateLine(i, 'credit', e.target.value)} className="col-span-2 border rounded-lg px-2 py-1 text-sm" />
                <button type="button" onClick={() => setForm({ ...form, lines: form.lines.filter((_, idx) => idx !== i) })} className="col-span-2 text-red-600 text-sm">Eliminar</button>
              </div>
            ))}
            <button type="button" onClick={() => setForm({ ...form, lines: [...form.lines, { account: '', debit: 0, credit: 0 }] })} className="text-blue-600 text-sm">+ Línea</button>
          </div>

          <div className="flex justify-between items-center border-t pt-3">
            <p className="text-sm">Débito: <strong>${totalDebit.toFixed(2)}</strong> · Crédito: <strong>${totalCredit.toFixed(2)}</strong> {Math.abs(totalDebit - totalCredit) > 0.01 && <span className="text-red-600">(desbalanceado)</span>}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-sm border rounded-xl">Cancelar</button>
              <button type="submit" className="px-6 py-2 text-sm bg-blue-600 text-white rounded-xl">Guardar</button>
            </div>
          </div>
        </form>
      )}

      <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
        {entries.length === 0 ? (
          <div className="p-12 text-center">
            <Calculator className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <p className="text-slate-500">No hay asientos registrados</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="p-3 text-left">N°</th>
                <th className="p-3 text-left">Fecha</th>
                <th className="p-3 text-left">Descripción</th>
                <th className="p-3 text-right">Débito</th>
                <th className="p-3 text-right">Crédito</th>
              </tr>
            </thead>
            <tbody>
              {entries.map(e => (
                <tr key={e._id} className="border-t hover:bg-slate-50">
                  <td className="p-3 font-mono">{e.number}</td>
                  <td className="p-3">{new Date(e.date).toLocaleDateString('es-EC')}</td>
                  <td className="p-3">{e.description}</td>
                  <td className="p-3 text-right">${e.totalDebit.toFixed(2)}</td>
                  <td className="p-3 text-right">${e.totalCredit.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}