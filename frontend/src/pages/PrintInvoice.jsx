import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../api/axios';
import { Printer, ArrowLeft } from 'lucide-react';
import { useCompany } from '../context/CompanyContext';

export default function PrintInvoice() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { activeCompany } = useCompany();
  const [invoice, setInvoice] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/invoices/${id}`).then(({ data }) => setInvoice(data)).finally(() => setLoading(false));
  }, [id]);

  if (loading) return <div className="p-8 text-center">Cargando...</div>;
  if (!invoice) return <div className="p-8 text-center">Factura no encontrada</div>;

  const fmt = (n) => `$${Number(n || 0).toFixed(2)}`;
  const date = (d) => d ? new Date(d).toLocaleDateString('es-EC') : '—';

  return (
    <div className="min-h-screen bg-slate-100 p-4 print:p-0 print:bg-white">
      <div className="max-w-4xl mx-auto mb-4 flex justify-between print:hidden">
        <button onClick={() => navigate(-1)} className="flex items-center gap-2 text-slate-600 hover:text-slate-900">
          <ArrowLeft className="w-4 h-4" /> Volver
        </button>
        <button onClick={() => window.print()} className="bg-blue-600 text-white px-4 py-2 rounded-xl text-sm flex items-center gap-2">
          <Printer className="w-4 h-4" /> Imprimir / PDF
        </button>
      </div>

      <div className="max-w-4xl mx-auto bg-white shadow-lg print:shadow-none p-8 print:p-0">
        {/* Header empresa */}
        <div className="flex justify-between items-start border-b-2 border-slate-800 pb-4 mb-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{activeCompany?.razonSocial}</h1>
            {activeCompany?.nombreComercial && <p className="text-sm text-slate-600">{activeCompany.nombreComercial}</p>}
            <p className="text-xs text-slate-600 mt-1">RUC: {activeCompany?.ruc}</p>
            <p className="text-xs text-slate-600">Dir: {activeCompany?.dirMatriz}</p>
            {activeCompany?.obligadoContabilidad && <p className="text-xs text-slate-600">Obligado a llevar contabilidad: SÍ</p>}
          </div>
          <div className="text-right">
            <p className="text-sm font-bold text-slate-900">{invoice.type === 'sale' ? 'FACTURA' : 'COMPRA'}</p>
            <p className="text-lg font-mono font-bold text-blue-600">{invoice.number}</p>
            <p className="text-xs text-slate-600 mt-1">Fecha: {date(invoice.date)}</p>
            {invoice.dueDate && <p className="text-xs text-slate-600">Vence: {date(invoice.dueDate)}</p>}
            {invoice.numeroAutorizacion && <p className="text-[10px] text-slate-500 mt-1 break-all max-w-xs">Aut: {invoice.numeroAutorizacion}</p>}
          </div>
        </div>

        {/* Cliente */}
        <div className="mb-4 bg-slate-50 p-3 rounded">
          <p className="text-xs font-bold text-slate-700 mb-1">DATOS DEL {invoice.type === 'sale' ? 'CLIENTE' : 'PROVEEDOR'}</p>
          <p className="text-sm"><strong>{invoice.contact?.name}</strong></p>
          <p className="text-xs text-slate-600">RUC/Cédula: {invoice.contact?.taxId || '—'}</p>
          {invoice.contact?.address && <p className="text-xs text-slate-600">Dir: {invoice.contact.address}</p>}
          {invoice.contact?.email && <p className="text-xs text-slate-600">Email: {invoice.contact.email}</p>}
        </div>

        {/* Tabla items */}
        <table className="w-full text-sm mb-4">
          <thead className="bg-slate-800 text-white">
            <tr>
              <th className="p-2 text-left text-xs">Código</th>
              <th className="p-2 text-left text-xs">Descripción</th>
              <th className="p-2 text-center text-xs">Cant.</th>
              <th className="p-2 text-right text-xs">P.Unit</th>
              <th className="p-2 text-right text-xs">Desc.</th>
              <th className="p-2 text-right text-xs">IVA</th>
              <th className="p-2 text-right text-xs">Total</th>
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((it, i) => (
              <tr key={i} className="border-b">
                <td className="p-2 text-xs font-mono">{it.productCode || '—'}</td>
                <td className="p-2 text-xs">{it.description}</td>
                <td className="p-2 text-center text-xs">{it.quantity}</td>
                <td className="p-2 text-right text-xs">{fmt(it.unitPrice)}</td>
                <td className="p-2 text-right text-xs">{fmt(it.discount)}</td>
                <td className="p-2 text-right text-xs">{it.taxRate}%</td>
                <td className="p-2 text-right text-xs font-medium">{fmt((it.quantity * it.unitPrice) - (it.discount || 0))}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totales */}
        <div className="flex justify-end mb-4">
          <div className="w-64 text-sm space-y-1">
            <div className="flex justify-between"><span className="text-slate-600">Subtotal:</span><span>{fmt(invoice.subtotal)}</span></div>
            {invoice.discountTotal > 0 && <div className="flex justify-between"><span className="text-slate-600">Descuento:</span><span className="text-orange-600">-{fmt(invoice.discountTotal)}</span></div>}
            <div className="flex justify-between"><span className="text-slate-600">IVA:</span><span>{fmt(invoice.taxTotal)}</span></div>
            <div className="flex justify-between border-t-2 border-slate-800 pt-1 font-bold text-base">
              <span>TOTAL:</span><span className="text-blue-600">{fmt(invoice.total)}</span>
            </div>
          </div>
        </div>

        {/* Pie */}
        <div className="border-t pt-3 text-xs text-slate-600">
          {invoice.claveAcceso && (
            <p className="break-all mb-2">
              <strong>Clave de acceso SRI:</strong> <span className="font-mono">{invoice.claveAcceso}</span>
            </p>
          )}
          {invoice.notes && <p className="mb-2"><strong>Observaciones:</strong> {invoice.notes}</p>}
          <p className="text-center text-slate-400 mt-4">
            Generado por ContadorApp · Desarrollado por Roddy Ismael Ozaeta Cedeño · RUC: 1314899178001
          </p>
        </div>
      </div>

      <style>{`
        @media print {
          @page { size: A4; margin: 15mm; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>
    </div>
  );
}