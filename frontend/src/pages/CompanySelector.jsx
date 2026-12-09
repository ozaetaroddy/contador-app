import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/axios';
import { Building2, Plus, ArrowRight, Sparkles, X, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useCompany } from '../context/CompanyContext';

export default function CompanySelector() {
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    ruc: '', razonSocial: '', nombreComercial: '', dirMatriz: '',
    establecimiento: '001', puntoEmision: '001', color: '#2563eb',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();
  const { setActiveCompany } = useCompany();

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/companies');
      setCompanies(data);
      // Si no tiene empresas, abrir el form automáticamente
      if (data.length === 0) setShowForm(true);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const select = (c) => {
    setActiveCompany(c);
    navigate('/');
  };

  const create = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const { data } = await api.post('/companies', form);
      setShowForm(false);
      setForm({ ruc: '', razonSocial: '', nombreComercial: '', dirMatriz: '', establecimiento: '001', puntoEmision: '001', color: '#2563eb' });
      await load();
      select(data);
    } catch (err) {
      setError(err.response?.data?.message || 'Error al crear empresa');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-blue-50 flex flex-col">
      <header className="p-6 flex items-center justify-between max-w-6xl mx-auto w-full">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-gradient-to-br from-blue-600 to-emerald-500 rounded-xl flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">ContadorApp</h1>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-start pt-8 px-6 pb-12">
        <div className="max-w-4xl w-full">
          <div className="text-center mb-10">
            <h2 className="text-3xl md:text-4xl font-bold text-slate-900 mb-2">
              {companies.length === 0 ? 'Crea tu primera empresa' : 'Selecciona una empresa'}
            </h2>
            <p className="text-slate-600">
              {companies.length === 0
                ? 'Registra los datos del RUC para empezar a facturar y llevar contabilidad'
                : 'Elige la empresa que quieres administrar ahora'}
            </p>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-32 bg-slate-200 rounded-2xl animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {companies.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                  {companies.map((c) => (
                    <button
                      key={c._id}
                      onClick={() => select(c)}
                      className="group bg-white border border-slate-200 rounded-2xl p-5 text-left hover:border-blue-400 hover:shadow-lg hover:shadow-blue-100 transition-all"
                    >
                      <div className="flex items-start gap-4">
                        <div
                          className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0"
                          style={{ backgroundColor: `${c.color}15`, color: c.color }}
                        >
                          <Building2 className="w-6 h-6" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{c.razonSocial}</p>
                          <p className="text-sm text-slate-500">RUC: {c.ruc}</p>
                          {c.nombreComercial && (
                            <p className="text-xs text-slate-400 mt-1 truncate">{c.nombreComercial}</p>
                          )}
                        </div>
                        <ArrowRight className="w-5 h-5 text-slate-400 group-hover:text-blue-500 group-hover:translate-x-1 transition-all" />
                      </div>
                      <div className="mt-3 flex items-center gap-2">
                        <span className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                          {c.owner === c.owner ? 'Empresa' : 'Miembro'}
                        </span>
                        <span className={`text-xs px-2 py-0.5 rounded-full ${
                          c.ambienteSRI === '2' ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'
                        }`}>
                          {c.ambienteSRI === '2' ? 'Producción' : 'Pruebas'}
                        </span>
                      </div>
                    </button>
                  ))}
                  <button
                    onClick={() => setShowForm(true)}
                    className="border-2 border-dashed border-slate-300 rounded-2xl p-5 flex items-center justify-center gap-3 text-slate-600 hover:border-blue-400 hover:text-blue-600 hover:bg-blue-50/50 transition-all min-h-[140px]"
                  >
                    <Plus className="w-5 h-5" />
                    <span className="font-medium">Añadir otra empresa</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {/* Modal crear empresa */}
      {showForm && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-6 border-b border-slate-200">
              <div>
                <h3 className="text-xl font-bold text-slate-900">Nueva empresa</h3>
                <p className="text-sm text-slate-500">Datos que aparecerán en tus comprobantes electrónicos</p>
              </div>
              <button onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={create} className="p-6 space-y-4">
              {error && (
                <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-xl flex items-start gap-2 text-sm">
                  <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">RUC *</label>
                  <input
                    required maxLength={13} value={form.ruc}
                    onChange={(e) => setForm({ ...form, ruc: e.target.value })}
                    placeholder="13 dígitos"
                    className="w-full border border-slate-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Razón social *</label>
                  <input
                    required value={form.razonSocial}
                    onChange={(e) => setForm({ ...form, razonSocial: e.target.value })}
                    placeholder="Como consta en el SRI"
                    className="w-full border border-slate-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Nombre comercial</label>
                  <input
                    value={form.nombreComercial}
                    onChange={(e) => setForm({ ...form, nombreComercial: e.target.value })}
                    placeholder="Opcional"
                    className="w-full border border-slate-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Dirección matriz *</label>
                  <input
                    required value={form.dirMatriz}
                    onChange={(e) => setForm({ ...form, dirMatriz: e.target.value })}
                    placeholder="Av. Principal y calle, ciudad"
                    className="w-full border border-slate-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Establecimiento</label>
                  <input
                    maxLength={3} value={form.establecimiento}
                    onChange={(e) => setForm({ ...form, establecimiento: e.target.value })}
                    className="w-full border border-slate-300 rounded-xl px-4 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Punto de emisión</label>
                  <input
                    maxLength={3} value={form.puntoEmision}
                    onChange={(e) => setForm({ ...form, puntoEmision: e.target.value })}
                    className="w-full border border-slate-300 rounded-xl px-4 py-2.5 text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Color de acento</label>
                  <div className="flex gap-2">
                    {['#2563eb', '#059669', '#7c3aed', '#dc2626', '#d97706', '#0891b2'].map((c) => (
                      <button
                        key={c} type="button" onClick={() => setForm({ ...form, color: c })}
                        className={`w-9 h-9 rounded-lg transition-all ${form.color === c ? 'ring-2 ring-offset-2 ring-slate-400 scale-110' : 'hover:scale-105'}`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t">
                {companies.length > 0 && (
                  <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-xl hover:bg-slate-50">
                    Cancelar
                  </button>
                )}
                <button
                  type="submit" disabled={saving}
                  className="px-6 py-2 text-sm bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:opacity-50 flex items-center gap-2"
                >
                  {saving ? 'Creando...' : 'Crear empresa'}
                  <CheckCircle2 className="w-4 h-4" />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}