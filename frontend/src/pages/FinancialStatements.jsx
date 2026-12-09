import { useState } from 'react';
import api from '../api/axios';
import { PieChart } from 'lucide-react';

export default function FinancialStatements() {
  const [from, setFrom] = useState(new Date(new Date().getFullYear(), 0, 1).toISOString().split('T')[0]);
  const [to, setTo] = useState(new Date().toISOString().split('T')[0]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/reports/financial-statements', { params: { from, to } });
      setData(data);
    } catch (err) { alert('Error'); }
    finally { setLoading(false); }
  };

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Estados financieros</h1>
      <p className="text-sm text-slate-500 mb-6">Situación financiera y resultados</p>

      <div className="flex flex-wrap gap-3 mb-4 items-end">
        <div>
          <label className="block text-xs text-slate-500 mb-1">Desde</label>
          <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="border rounded-xl px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Hasta</label>
          <input type="date" value={to} onChange={e => setTo(e.target.value)} className="border rounded-xl px-3 py-2 text-sm" />
        </div>
        <button onClick={load} disabled={loading} className="bg-blue-600 text-white px-4 py-2 rounded-xl text-sm disabled:opacity-50">
          {loading ? 'Calculando...' : 'Generar'}
        </button>
      </div>

      {!data && !loading && (
        <div className="bg-white border rounded-2xl p-12 text-center">
          <PieChart className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500">Elige período y genera los estados</p>
        </div>
      )}

      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border rounded-2xl p-5 shadow-sm">
            <h2 className="font-semibold mb-3">Estado de Situación Financiera</h2>
            <div className="space-y-3 text-sm">
              <Section title="ACTIVO" items={data.estadoSituacion.activo.detalle} total={data.estadoSituacion.activo.total} color="blue" />
              <Section title="PASIVO" items={data.estadoSituacion.pasivo.detalle} total={data.estadoSituacion.pasivo.total} color="red" />
              <Section title="PATRIMONIO" items={data.estadoSituacion.patrimonio.detalle} total={data.estadoSituacion.patrimonio.total} color="green" />
            </div>
          </div>

          <div className="bg-white border rounded-2xl p-5 shadow-sm">
            <h2 className="font-semibold mb-3">Estado de Resultados</h2>
            <div className="space-y-3 text-sm">
              <Section title="INGRESOS" items={data.estadoResultados.ingresos.detalle} total={data.estadoResultados.ingresos.total} color="green" />
              <Section title="COSTOS" items={data.estadoResultados.costos.detalle} total={data.estadoResultados.costos.total} color="orange" />
              <Section title="GASTOS" items={data.estadoResultados.gastos.detalle} total={data.estadoResultados.gastos.total} color="red" />
              <div className="flex justify-between border-t-2 border-slate-800 pt-2 font-bold text-base">
                <span>UTILIDAD NETA</span>
                <span className={data.estadoResultados.utilidad >= 0 ? 'text-green-600' : 'text-red-600'}>
                  ${data.estadoResultados.utilidad.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ title, items, total, color }) {
  return (
    <div>
      <div className="flex justify-between font-semibold text-slate-700 mb-1"><span>{title}</span><span>${total.toFixed(2)}</span></div>
      {items.length > 0 ? items.map((it, i) => (
        <div key={i} className="flex justify-between pl-4 text-xs text-slate-600"><span>{it.code} {it.name}</span><span>${it.balance.toFixed(2)}</span></div>
      )) : <p className="pl-4 text-xs text-slate-400 italic">Sin movimientos</p>}
    </div>
  );
}