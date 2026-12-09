import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';

export default function Dashboard() {
  const [stats, setStats] = useState({ totalPurchases: 0, totalSales: 0, balance: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/dashboard/stats')
      .then(({ data }) => setStats(data))
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const chartData = [
    { name: 'Compras', total: Number(stats.totalPurchases) || 0 },
    { name: 'Ventas', total: Number(stats.totalSales) || 0 },
  ];

  const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
        <p className="text-sm text-slate-500">Resumen contable del período</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <Card title="Compras" value={loading ? '...' : money(stats.totalPurchases)} color="red" icon="↓" />
        <Card title="Ventas" value={loading ? '...' : money(stats.totalSales)} color="green" icon="↑" />
        <Card title="Balance" value={loading ? '...' : money(stats.balance)} color="blue" icon="=" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4">
          <h2 className="font-semibold text-slate-800 mb-4">Compras vs Ventas</h2>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="name" />
              <YAxis />
              <Tooltip formatter={(v) => `$${Number(v).toFixed(2)}`} />
              <Bar dataKey="total" fill="#3b82f6" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4">
          <h2 className="font-semibold text-slate-800 mb-4">Accesos rápidos</h2>
          <div className="space-y-2">
            <QuickLink to="/facturas" icon="🧾" label="Gestionar facturas" />
            <QuickLink to="/contactos" icon="👥" label="Clientes y proveedores" />
            <QuickLink to="/emitir" icon="📤" label="Emitir factura al SRI" />
            <QuickLink to="/certificado" icon="🔐" label="Configurar certificado" />
          </div>
        </div>
      </div>
    </div>
  );
}

function Card({ title, value, color, icon }) {
  const colors = {
    red: 'bg-red-50 text-red-700 border-red-200',
    green: 'bg-green-50 text-green-700 border-green-200',
    blue: 'bg-blue-50 text-blue-700 border-blue-200',
  };
  return (
    <div className={`rounded-xl border p-4 ${colors[color]}`}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium opacity-80">{title}</p>
        <span className="text-xl">{icon}</span>
      </div>
      <p className="text-2xl font-bold mt-2">{value}</p>
    </div>
  );
}

function QuickLink({ to, icon, label }) {
  return (
    <Link
      to={to}
      className="flex items-center gap-3 p-3 rounded-lg border border-slate-200 hover:border-blue-400 hover:bg-blue-50 transition"
    >
      <span className="text-xl">{icon}</span>
      <span className="text-sm font-medium text-slate-700">{label}</span>
    </Link>
  );
}