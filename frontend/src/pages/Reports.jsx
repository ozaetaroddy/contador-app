import { useState } from 'react';
import api from '../api/axios';
import { ClipboardList, Download } from 'lucide-react';

const TABS = [
  { key: 'ats', label: 'ATS' },
  { key: 'form-104', label: 'Formulario 104 (IVA)' },
  { key: 'form-103', label: 'Formulario 103 (Retenciones)' },
];

export default function Reports() {
  const [tab, setTab] = useState('ats');
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(new Date().getMonth() + 1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true); setData(null);
    try {
      const { data } = await api.get(`/reports/${tab}`, { params: { year, month } });
      setData(data);
    } catch (err) { alert(err.response?.data?.message || 'Error'); }
    finally { setLoading(false); }
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${tab}-${year}-${month}.json`; a.click();
    URL.revokeObjectURL(url);
  };
  const downloadExcel = async (endpoint, filename) => {
  const token = localStorage.getItem('token');
  const baseUrl = import.meta.env.VITE_API_BASE_URL;
  const res = await fetch(`${baseUrl}${endpoint}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Reportes SRI</h1>
      <p className="text-sm text-slate-500 mb-6">Genera ATS y formularios tributarios</p>

      <div className="flex gap-2 mb-4 border-b border-slate-200">
        {TABS.map(t => (
          <button key={t.key} onClick={() => { setTab(t.key); setData(null); }}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition ${tab === t.key ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-3 mb-4 items-end">
        <div>
          <label className="block text-xs text-slate-500 mb-1">Año</label>
          <input type="number" value={year} onChange={e => setYear(e.target.value)} className="border rounded-xl px-3 py-2 text-sm w-24" />
        </div>
        <div>
          <label className="block text-xs text-slate-500 mb-1">Mes</label>
          <select value={month} onChange={e => setMonth(e.target.value)} className="border rounded-xl px-3 py-2 text-sm">
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i + 1} value={i + 1}>{new Date(2000, i).toLocaleString('es-EC', { month: 'long' })}</option>
            ))}
          </select>
        </div>
        <button onClick={load} disabled={loading} className="bg-blue-600 text-white px-4 py-2 rounded-xl text-sm disabled:opacity-50">
          {loading ? 'Calculando...' : 'Generar'}
        </button>
        {data && (
          <button onClick={exportJson} className="border px-4 py-2 rounded-xl text-sm flex items-center gap-2">
            <Download className="w-4 h-4" /> Exportar JSON
          </button>
          
        )}
        <button onClick={() => downloadExcel('/reports/invoices/excel?type=sale', 'ventas.xlsx')}>
  Exportar ventas a Excel
</button>

      </div>

      {!data && !loading && (
        <div className="bg-white border rounded-2xl p-12 text-center">
          <ClipboardList className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <p className="text-slate-500">Elige período y haz clic en "Generar"</p>
        </div>
      )}

      {data && tab === 'ats' && (
        <div className="bg-white border rounded-2xl p-4 shadow-sm">
          <h2 className="font-semibold mb-3">Período: {data.periodo}</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
            <div className="border rounded-xl p-3"><p className="text-xs text-slate-500">Ventas</p><p className="text-xl font-bold">${data.ventas.total.toFixed(2)}</p><p className="text-xs text-slate-400">{data.ventas.count} comprobantes</p></div>
            <div className="border rounded-xl p-3"><p className="text-xs text-slate-500">Compras</p><p className="text-xl font-bold">${data.compras.total.toFixed(2)}</p><p className="text-xs text-slate-400">{data.compras.count} comprobantes</p></div>
            <div className="border rounded-xl p-3"><p className="text-xs text-slate-500">Retenciones</p><p className="text-xl font-bold">${data.retenciones.totalRetenido.toFixed(2)}</p></div>
          </div>
        </div>
      )}

      {data && tab === 'form-104' && (
        <div className="bg-white border rounded-2xl p-6 shadow-sm max-w-2xl">
          <h2 className="font-semibold mb-4">Formulario 104 — IVA {data.periodo}</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt>Ventas (base)</dt><dd>${data.ventasBase}</dd></div>
            <div className="flex justify-between"><dt>IVA generado</dt><dd>${data.ivaGenerado}</dd></div>
            <div className="flex justify-between"><dt>Compras (base)</dt><dd>${data.comprasBase}</dd></div>
            <div className="flex justify-between"><dt>IVA crédito</dt><dd>${data.ivaCredito}</dd></div>
            <div className="flex justify-between border-t pt-2 font-bold"><dt>{data.aPagar > 0 ? 'IVA a pagar' : 'Saldo a favor'}</dt><dd>${data.aPagar || data.aFavor}</dd></div>
          </dl>
        </div>
      )}

      {data && tab === 'form-103' && (
        <div className="bg-white border rounded-2xl p-6 shadow-sm max-w-2xl">
          <h2 className="font-semibold mb-4">Formulario 103 — Retenciones {data.periodo}</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt>N° retenciones</dt><dd>{data.count}</dd></div>
            <div className="flex justify-between"><dt>Total Renta</dt><dd>${data.totalRenta}</dd></div>
            <div className="flex justify-between"><dt>Total IVA</dt><dd>${data.totalIva}</dd></div>
            <div className="flex justify-between border-t pt-2 font-bold"><dt>Total retenido</dt><dd>${data.total}</dd></div>
          </dl>
        </div>
      )}
    </div>
  );
}