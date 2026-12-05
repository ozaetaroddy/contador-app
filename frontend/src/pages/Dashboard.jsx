import { useEffect, useState } from 'react';
import api from '../api/axios';
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';

export default function Dashboard() {
  const [stats, setStats] = useState({ totalPurchases: 0, totalSales: 0, balance: 0 });

  useEffect(() => {
    api.get('/dashboard/stats').then(({ data }) => setStats(data)).catch(console.error);
  }, []);

  const chartData = [
    { name: 'Compras', total: stats.totalPurchases },
    { name: 'Ventas', total: stats.totalSales },
  ];

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">Dashboard</h1>
      <div className="grid grid-cols-3 gap-4 mb-6">
        <div className="bg-red-100 p-4 rounded">Compras: ${stats.totalPurchases.toFixed(2)}</div>
        <div className="bg-green-100 p-4 rounded">Ventas: ${stats.totalSales.toFixed(2)}</div>
        <div className="bg-blue-100 p-4 rounded">Balance: ${stats.balance.toFixed(2)}</div>
      </div>
      <BarChart width={500} height={300} data={chartData}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="name" />
        <YAxis />
        <Tooltip />
        <Bar dataKey="total" fill="#3b82f6" />
      </BarChart>
    </div>
  );
}