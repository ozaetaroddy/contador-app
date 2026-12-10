import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import api from '../api/axios';
import {
  ArrowLeft, Mail, Phone, MapPin, Building, FileText, TrendingUp,
  TrendingDown, Wallet, Printer,
} from 'lucide-react';

export default function ContactProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [contact, setContact] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [summary, setSummary] = useState({ salesCount: 0, salesTotal: 0, purchasesCount: 0, purchasesTotal: 0 });
  const [statement, setStatement] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get(`/contacts/${id}`),
      api.get(`/contacts/${id}/invoices`),
      api.get(`/contacts/${id}/statement`),
    ])
      .then(([c, i, s]) => {
        setContact(c.data);
        setInvoices(i.data.invoices);
        setSummary(i.data.summary);
        setStatement(s.data);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [id]);

  if (loading) return <div className="p-8 text-center text-slate-500">Cargando perfil...</div>;
  if (!contact) return <div className="p-8 text-center text-slate-500">Contacto no encontrado</div>;

  const money = (n) => `$${Number(n || 0).toFixed(2)}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <button onClick={() => navigate('/contactos')} className="flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="w-4 h-4" /> Volver a contactos
      </button>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
        <div className="flex flex-wrap gap-6 items-start">
          <div className="w-16 h-16 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-2xl flex items-center justify-center text-white text-2xl font-bold flex-shrink-0">
            {contact.name.charAt(0).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-bold text-slate-900">{contact.name}</h1>
              <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                contact.type === 'client' ? 'bg-emerald-100 text-emerald-700' : 'bg-orange-100 text-orange-700'
              }`}>
                {contact.type === 'client' ? 'Cliente' : 'Proveedor'}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-1">
              {contact.taxId ? `RUC/Cédula: ${contact.taxId}` : 'Sin identificación fiscal'}
            </p>
            <div className="flex flex-wrap gap-4 mt-3 text-sm text-slate-600">
              {contact.email && (
                <span className="flex items-center gap-1"><Mail className="w-4 h-4" /> {contact.email}</span>
              )}
              {contact.phone && (
                <span className="flex items-center gap-1"><Phone className="w-4 h-4" /> {contact.phone}</span>
              )}
              {contact.address && (
                <span className="flex items-center gap-1"><MapPin className="w-4 h-4" /> {contact.address}</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          icon={TrendingUp} color="emerald"
          label="Ventas" count={summary.salesCount} value={money(summary.salesTotal)}
        />
        <StatCard
          icon={TrendingDown} color="red"
          label="Compras" count={summary.purchasesCount} value={money(summary.purchasesTotal)}
        />
        <StatCard
          icon={Wallet} color={statement?.net >= 0 ? 'blue' : 'orange'}
          label="Saldo pendiente"
          count={statement?.invoices?.length || 0}
          value={money(statement?.net || 0)}
        />
      </div>

      {/* Historial */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="font-semibold text-slate-900">Historial de facturas</h2>
          <p className="text-xs text-slate-500">Todos los comprobantes asociados</p>
        </div>
        {invoices.length === 0 ? (
          <div className="p-8 text-center">
            <FileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-500">Sin facturas registradas para este contacto.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="p-3 text-left">Comprobante</th>
                <th className="p-3 text-left">Tipo</th>
                <th className="p-3 text-left">Fecha</th>
                <th className="p-3 text-right">Monto</th>
                <th className="p-3 text-center">Imprimir</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv._id} className="border-t hover:bg-slate-50">
                  <td className="p-3 font-mono text-xs">{inv.number}</td>
                  <td className="p-3">
                    <span className={`px-2 py-0.5 rounded text-xs ${
                      inv.type === 'sale' ? 'bg-emerald-100 text-emerald-700' : 'bg-orange-100 text-orange-700'
                    }`}>
                      {inv.type === 'sale' ? 'Venta' : 'Compra'}
                    </span>
                  </td>
                  <td className="p-3 text-slate-600">{new Date(inv.date).toLocaleDateString('es-EC')}</td>
                  <td className="p-3 text-right font-medium">{money(inv.total)}</td>
                  <td className="p-3 text-center">
                    <Link to={`/facturas/${inv._id}/imprimir`} className="text-blue-600 hover:bg-blue-50 p-1.5 rounded inline-block">
                      <Printer className="w-4 h-4" />
                    </Link>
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

function StatCard({ icon: Icon, color, label, count, value }) {
  const colors = {
    emerald: 'bg-emerald-100 text-emerald-600',
    red: 'bg-red-100 text-red-600',
    blue: 'bg-blue-100 text-blue-600',
    orange: 'bg-orange-100 text-orange-600',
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
      <p className="text-xs text-slate-500 mt-0.5">{count} comprobante{count !== 1 ? 's' : ''}</p>
    </div>
  );
}