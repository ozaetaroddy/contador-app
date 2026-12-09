import { useState } from 'react';
import { Briefcase } from 'lucide-react';

export default function Payroll() {
  const [form, setForm] = useState({ sueldo: 460, horasExtras: 0, fondosReserva: false });
  const sueldoBase = Number(form.sueldo) || 0;
  const aporteIESS = sueldoBase * 0.0945;
  const decimoTercero = sueldoBase / 12;
  const decimoCuarto = 460 / 12;
  const vacaciones = sueldoBase / 24;
  const fondosReservaCalc = form.fondosReserva ? sueldoBase / 12 : 0;
  const neto = sueldoBase - aporteIESS + Number(form.horasExtras || 0);

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Nómina</h1>
      <p className="text-sm text-slate-500 mb-6">Calculadora de roles de pago (IESS Ecuador)</p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border rounded-2xl p-5 shadow-sm">
          <h2 className="font-semibold mb-3">Datos del empleado</h2>
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">Sueldo base mensual</label>
              <input type="number" value={form.sueldo} onChange={e => setForm({ ...form, sueldo: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Horas extras ($)</label>
              <input type="number" value={form.horasExtras} onChange={e => setForm({ ...form, horasExtras: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.fondosReserva} onChange={e => setForm({ ...form, fondosReserva: e.target.checked })} />
              Acumula fondos de reserva (después de 1 año)
            </label>
          </div>
        </div>

        <div className="bg-white border rounded-2xl p-5 shadow-sm">
          <h2 className="font-semibold mb-3">Rol de pago</h2>
          <dl className="space-y-1.5 text-sm">
            <Row label="Sueldo base" value={sueldoBase} />
            <Row label="Horas extras" value={Number(form.horasExtras || 0)} />
            <Row label="(-) Aporte IESS 9.45%" value={-aporteIESS} color="red" />
            {form.fondosReserva && <Row label="(+) Fondos de reserva" value={fondosReservaCalc} color="green" />}
            <div className="border-t pt-2 mt-2 flex justify-between font-bold text-base"><span>Neto a recibir</span><span className="text-blue-600">${neto.toFixed(2)}</span></div>
          </dl>

          <h3 className="font-semibold text-sm mt-4 mb-2">Provisiones mensuales</h3>
          <dl className="space-y-1 text-sm text-slate-600">
            <Row label="Décimo tercero (1/12)" value={decimoTercero} />
            <Row label="Décimo cuarto (1/12)" value={decimoCuarto} />
            <Row label="Vacaciones (1/24)" value={vacaciones} />
            <Row label="Aporte patronal 11.15%" value={sueldoBase * 0.1115} />
          </dl>
        </div>
      </div>

      <div className="mt-4 bg-blue-50 border border-blue-200 rounded-2xl p-4 text-xs text-blue-900">
        <p className="font-semibold mb-1">ℹ️ Cálculo referencial</p>
        <p>Los porcentajes están actualizados (IESS 2026). Ajusta según el contrato específico (CT, tiempo parcial, etc.). Este módulo es informativo — no genera roles oficiales del IESS.</p>
      </div>
    </div>
  );
}

function Row({ label, value, color }) {
  const colorClass = color === 'red' ? 'text-red-600' : color === 'green' ? 'text-green-600' : 'text-slate-900';
  return (
    <div className="flex justify-between">
      <dt className="text-slate-600">{label}</dt>
      <dd className={`font-medium ${colorClass}`}>${Number(value).toFixed(2)}</dd>
    </div>
  );
}