import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer,
  PieChart, Pie, Cell, Legend, LineChart, Line,
} from 'recharts';
import {
  TrendingUp, TrendingDown, Wallet, AlertTriangle, Package, FileText,
  Users, ArrowRight, Sparkles, Clock,
} from 'lucide-react';

const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];

export default function Dashboard() {
  const [stats, setStats] = useState({ totalPurchases: 0, totalSales: 0, balance: 0 });
  const [monthly, setMonthly] = useState([]);
  const [topProducts, setTopProducts] = useState([]);
  const [alerts, setAlerts] = useState({ lowStock: [], overdueInvoices: [], incompleteContacts: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get('/dashboard/stats'),
      api.get('/dashboard/monthly'),
      api.get('/dashboard/top-products'),
      api.get('/dashboard/alerts'),
    ])
      .then(([s, m, t, a]) => {
        setStats(s.data);
        setMonthly(m.data);
        setTopProducts(t.data);
        setAlerts(a.data);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const money = (n) => `$${Number(n || 0).toFixed(2)}`;

  const totalAlerts = alerts.lowStock.length + alerts.overdueInvoices.length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
        <p className="text-sm text-slate-500">Resumen ejecutivo de tu contabilidad</p>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <KPICard
          icon={TrendingUp} color="emerald"
          label="Ventas totales" value={loading ? '...' : money(stats.totalSales)}
          subtitle="Facturas emitidas"
        />
        <KPICard
          icon={TrendingDown} color="red"
          label="Compras totales" value={loading ? '...' : money(stats.totalPurchases)}
          subtitle="Facturas recibidas"
        />
        <KPICard
          icon={Wallet} color={stats.balance >= 0 ? 'blue' : 'orange'}
          label="Balance" value={loading ? '...' : money(stats.balance)}
          subtitle={stats.balance >= 0 ? 'Superávit' : 'Déficit'}
        />
      </div>

      {/* Gráfico ventas vs compras */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-semibold text-slate-900">Ventas vs Compras</h2>
            <p className="text-xs text-slate-500">Últimos 6 meses</p>
          </div>
        </div>
        {monthly.length > 0 ? (
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={monthly}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v) => money(v)} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="sales" name="Ventas" fill="#10b981" radius={[6, 6, 0, 0]} />
              <Bar dataKey="purchases" name="Compras" fill="#ef4444" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <EmptyChart text="Sin datos. Crea facturas para ver el gráfico." />
        )}
      </div>

      {/* Grid: Top productos + Alertas */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top productos */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-semibold text-slate-900">Top productos</h2>
              <p className="text-xs text-slate-500">Los más vendidos por monto</p>
            </div>
            <Link to="/productos" className="text-xs text-blue-600 hover:underline flex items-center gap-1">
              Ver todos <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          {topProducts.length > 0 ? (
            <div className="space-y-2">
              {topProducts.map((p, i) => (
                <div key={i} className="flex items-center gap-3 p-2 rounded-lg hover:bg-slate-50">
                  <div className="w-6 h-6 bg-blue-100 text-blue-700 rounded-md flex items-center justify-center text-xs font-bold">
                    {i + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-800 truncate">{p.name}</p>
                    <p className="text-xs text-slate-500">{p.quantity} vendidos · {p.code}</p>
                  </div>
                  <span className="text-sm font-semibold text-emerald-600">{money(p.total)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500 text-center py-8">Sin ventas registradas aún.</p>
          )}
        </div>

        {/* Alertas */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-semibold text-slate-900 flex items-center gap-2">
                Alertas
                {totalAlerts > 0 && (
                  <span className="bg-red-500 text-white text-xs rounded-full px-2 py-0.5">{totalAlerts}</span>
                )}
              </h2>
              <p className="text-xs text-slate-500">Situaciones que requieren atención</p>
            </div>
          </div>
          <div className="space-y-3">
            {alerts.lowStock.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-slate-600 uppercase mb-1 flex items-center gap-1">
                  <Package className="w-3 h-3" /> Stock bajo
                </p>
                <div className="space-y-1">
                  {alerts.lowStock.slice(0, 3).map((p) => (
                    <div key={p._id} className="flex justify-between text-xs bg-red-50 text-red-700 px-2 py-1 rounded">
                      <span className="truncate">{p.name}</span>
                      <span className="font-semibold ml-2">{p.stock}/{p.minStock}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {alerts.overdueInvoices.length > 0 && (
              <div>
                <p className="text-xs font-semibold text-slate-600 uppercase mb-1 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Facturas vencidas
                </p>
                <div className="space-y-1">
                  {alerts.overdueInvoices.slice(0, 3).map((i) => (
                    <div key={i._id} className="flex justify-between text-xs bg-orange-50 text-orange-700 px-2 py-1 rounded">
                      <span className="truncate">{i.number} · {i.contact}</span>
                      <span className="font-semibold ml-2">{money(i.total)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {alerts.lowStock.length === 0 && alerts.overdueInvoices.length === 0 && (
              <div className="text-center py-8">
                <div className="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-2">
                  <Sparkles className="w-6 h-6" />
                </div>
                <p className="text-sm text-slate-600">Todo en orden</p>
                <p className="text-xs text-slate-400">No hay alertas pendientes.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Accesos rápidos */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <h2 className="font-semibold text-slate-900 mb-3">Accesos rápidos</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <QuickLink to="/facturas" icon={FileText} label="Facturas" />
          <QuickLink to="/productos" icon={Package} label="Productos" />
          <QuickLink to="/contactos" icon={Users} label="Contactos" />
          <QuickLink to="/reportes" icon={TrendingUp} label="Reportes" />
        </div>
      </div>
    </div>
  );
}

function KPICard({ icon: Icon, color, label, value, subtitle }) {
  const colors = {
    emerald: 'bg-emerald-50 text-emerald-600 border-emerald-200',
    red: 'bg-red-50 text-red-600 border-red-200',
    blue: 'bg-blue-50 text-blue-600 border-blue-200',
    orange: 'bg-orange-50 text-orange-600 border-orange-200',
  };
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm text-slate-600">{label}</p>
        <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${colors[color]}`}>
          <Icon className="w-4 h-4" />
        </div>
      </div>
      <p className="text-2xl font-bold text-slate-900">{value}</p>
      <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
    </div>
  );
}

function QuickLink({ to, icon: Icon, label }) {
  return (
    <Link
      to={to}
      className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50 transition group"
    >
      <Icon className="w-4 h-4 text-slate-500 group-hover:text-blue-600" />
      <span className="text-sm font-medium text-slate-700 group-hover:text-blue-700">{label}</span>
    </Link>
  );
}

function EmptyChart({ text }) {
  return (
    <div className="h-[280px] flex flex-col items-center justify-center text-slate-400">
      <TrendingUp className="w-12 h-12 mb-2" />
      <p className="text-sm">{text}</p>
    </div>
  );
}