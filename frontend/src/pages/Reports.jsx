import React, { useCallback, useEffect, useMemo, useState } from 'react';
import AppLink from '../components/AppLink';
import {
  AlertTriangle, BarChart3, Building2, CalendarDays, CheckCircle2, Clock,
  Download, FileSpreadsheet, FileText, Layers, Package, PieChart, Printer,
  Receipt, RefreshCw, Scale, TrendingDown, TrendingUp, Wallet,
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import api, { cleanParams, downloadFile, errorMessage } from '../api/client';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, EmptyState, Field, Input, Loading,
  PageHeader, SearchInput, Select, Spinner, StatCard, Tabs,
} from '../components/ui';
import {
  currentMonth, currentYear, dateInput, formatDate, money, number as fmtNumber, plural,
} from '../lib/format';

const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const yearStart = () => `${new Date().getFullYear()}-01-01`;

const normalizeRankingLimit = (value) => {
  const text = String(value ?? '').trim();
  if (text === '') return 20;
  const parsed = Math.trunc(Number(text));
  if (!Number.isFinite(parsed)) return 20;
  return Math.min(100, Math.max(1, parsed));
};

const downloadError = (err) =>
  err?.response?.data?.message || err?.message || 'No se pudo descargar el archivo.';

function useDownloader() {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const run = useCallback(async (key, path, params, fallbackName, successMsg) => {
    setBusy(key);
    try {
      const res = await downloadFile(path, { params, fallbackName });
      if (res.error) {
        toast.error(downloadError(res.error));
        return false;
      }
      toast.success(successMsg || 'Archivo descargado correctamente.');
      return true;
    } finally {
      setBusy('');
    }
  }, [toast]);
  return { busy, run };
}

function YearMonthBar({ year, month, setYear, setMonth, onLoad, loading, children }) {
  return (
    <Card style={{ marginBottom: 14 }}>
      <CardBody>
        <div className="toolbar" style={{ marginBottom: 0, alignItems: 'flex-end' }}>
          <Field
            label="Año"
            hint="Año calendario del período fiscal a consultar (2000–2100)."
          >
            <Input
              type="number"
              min="2000"
              max="2100"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              style={{ width: 110 }}
            />
          </Field>
          <Field
            label="Mes"
            hint="Mes del período fiscal. El reporte incluye todo el mes en horario UTC."
          >
            <Select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: 150 }}>
              {MONTHS.map((name, idx) => (
                <option key={name} value={idx + 1}>{String(idx + 1).padStart(2, '0')} · {name}</option>
              ))}
            </Select>
          </Field>
          <Button variant="primary" icon={RefreshCw} onClick={onLoad} loading={loading}>
            Generar reporte
          </Button>
          {children}
        </div>
      </CardBody>
    </Card>
  );
}

function DateRangeBar({ from, to, setFrom, setTo, onLoad, loading, children, fromHint, toHint }) {
  return (
    <Card style={{ marginBottom: 14 }}>
      <CardBody>
        <div className="toolbar" style={{ marginBottom: 0, alignItems: 'flex-end' }}>
          <Field label="Desde" hint={fromHint || 'Fecha inicial del período (inclusive).'}>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Hasta" hint={toHint || 'Fecha final del período (inclusive).'}>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Button variant="primary" icon={RefreshCw} onClick={onLoad} loading={loading}>
            Generar reporte
          </Button>
          {children}
        </div>
      </CardBody>
    </Card>
  );
}

/* ───────────────────────── ATS ───────────────────────── */
function AtsTab() {
  const toast = useToast();
  const { busy, run } = useDownloader();
  const [year, setYear] = useState(String(currentYear()));
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (y = year, m = month) => {
    const yNum = Number(y);
    if (!Number.isInteger(yNum) || yNum < 2000 || yNum > 2100) {
      setError('El año debe estar entre 2000 y 2100.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/reports/ats', {
        params: { year: yNum, month: Number(m) },
      });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const params = { year: Number(year), month: Number(month) };
  const ventas = data?.detalle?.ventas || [];
  const compras = data?.detalle?.compras || [];
  const retenciones = data?.detalle?.retenciones || [];

  return (
    <>
      <YearMonthBar
        year={year}
        month={month}
        setYear={setYear}
        setMonth={setMonth}
        onLoad={() => load()}
        loading={loading}
      >
        <Button
          variant="secondary"
          icon={FileText}
          loading={busy === 'xml'}
          onClick={() => run('xml', '/reports/ats/xml', params, `ATS-${year}-${String(month).padStart(2, '0')}.xml`, 'XML del ATS descargado.')}
        >
          Descargar XML ATS
        </Button>
        <Button
          variant="secondary"
          icon={Download}
          loading={busy === 'pdf'}
          onClick={() => run('pdf', '/reports/ats/pdf', params, `ats-${year}-${String(month).padStart(2, '0')}.pdf`, 'PDF del ATS descargado.')}
        >
          Descargar PDF
        </Button>
      </YearMonthBar>

      <Alert tone="info" title="¿Qué es el ATS?" style={{ marginBottom: 14 }}>
        El Anexo Transaccional Simplificado (ATS) resume las ventas, compras y retenciones del mes para informar al SRI.
        Este reporte es una herramienta de control y preparación: verifica la información con tu contador y el portal del SRI antes de presentarlo.
        El XML generado sigue la estructura del ATS y puede usarse como base para el envío.
      </Alert>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {loading ? (
        <div className="loading-inline"><Spinner /> Generando ATS…</div>
      ) : data && (
        <>
          <div className="stat-grid" style={{ marginBottom: 16 }}>
            <StatCard
              label="Ventas del período"
              value={money(data.ventas?.total || 0)}
              icon={TrendingUp}
              tone="green"
              meta={`${plural(data.ventas?.count, 'comprobante', 'comprobantes')} · Base ${money(data.ventas?.baseImponible || 0)} · IVA ${money(data.ventas?.iva || 0)}`}
            />
            <StatCard
              label="Compras del período"
              value={money(data.compras?.total || 0)}
              icon={TrendingDown}
              tone="orange"
              meta={`${plural(data.compras?.count, 'comprobante', 'comprobantes')} · Base ${money(data.compras?.baseImponible || 0)} · IVA ${money(data.compras?.iva || 0)}`}
            />
            <StatCard
              label="Retenciones emitidas"
              value={money(data.retenciones?.totalRetenido || 0)}
              icon={Receipt}
              tone="purple"
              meta={`${plural(data.retenciones?.count, 'comprobante', 'comprobantes')} · Renta ${money(data.retenciones?.totalRenta || 0)} · IVA ${money(data.retenciones?.totalIva || 0)}`}
            />
            <StatCard
              label="Período"
              value={data.periodo || `${year}-${String(month).padStart(2, '0')}`}
              icon={CalendarDays}
              tone="blue"
              meta="Información del mes seleccionado"
            />
          </div>

          <Card style={{ marginBottom: 14 }}>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Detalle de ventas</h2>
                <p className="card-subtitle">Facturas de venta no anuladas ni eliminadas del período. Se excluyen canceladas.</p>
              </div>
              <Badge tone="success">{plural(ventas.length, 'registro', 'registros')}</Badge>
            </div>
            {ventas.length === 0 ? (
              <EmptyState icon={FileText} title="Sin ventas en el período" description="No se encontraron facturas de venta para el mes seleccionado." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Comprobante</th>
                      <th>Identificación</th>
                      <th>Razón social</th>
                      <th className="num">Base imponible</th>
                      <th className="num">IVA</th>
                      <th className="num">Total</th>
                      <th>Autorización</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ventas.map((v, idx) => (
                      <tr key={`${v.comprobante || 'v'}-${idx}`}>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(v.fecha)}</td>
                        <td className="mono strong">{v.comprobante || '—'}</td>
                        <td className="mono">{v.identificacion || '—'}</td>
                        <td>{v.razonSocial || '—'}</td>
                        <td className="num">{money(v.baseImponible ?? v.base ?? 0)}</td>
                        <td className="num">{money(v.iva || 0)}</td>
                        <td className="num strong">{money(v.total || 0)}</td>
                        <td className="mono xsmall">{v.autorizacion || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={4} className="strong">Totales</td>
                      <td className="num strong">{money(data.ventas?.baseImponible || 0)}</td>
                      <td className="num strong">{money(data.ventas?.iva || 0)}</td>
                      <td className="num strong">{money(data.ventas?.total || 0)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>

          <Card style={{ marginBottom: 14 }}>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Detalle de compras</h2>
                <p className="card-subtitle">Facturas de compra registradas en el período, con su sustento tributario.</p>
              </div>
              <Badge tone="warning">{plural(compras.length, 'registro', 'registros')}</Badge>
            </div>
            {compras.length === 0 ? (
              <EmptyState icon={FileText} title="Sin compras en el período" description="No se encontraron facturas de compra para el mes seleccionado." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Comprobante</th>
                      <th>Identificación</th>
                      <th>Proveedor</th>
                      <th className="num">Base imponible</th>
                      <th className="num">IVA</th>
                      <th className="num">Total</th>
                      <th>Autorización</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compras.map((c, idx) => (
                      <tr key={`${c.comprobante || 'c'}-${idx}`}>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(c.fecha)}</td>
                        <td className="mono strong">{c.comprobante || '—'}</td>
                        <td className="mono">{c.identificacion || '—'}</td>
                        <td>{c.razonSocial || '—'}</td>
                        <td className="num">{money(c.baseImponible ?? c.base ?? 0)}</td>
                        <td className="num">{money(c.iva || 0)}</td>
                        <td className="num strong">{money(c.total || 0)}</td>
                        <td className="mono xsmall">{c.autorizacion || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={4} className="strong">Totales</td>
                      <td className="num strong">{money(data.compras?.baseImponible || 0)}</td>
                      <td className="num strong">{money(data.compras?.iva || 0)}</td>
                      <td className="num strong">{money(data.compras?.total || 0)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Detalle de retenciones emitidas</h2>
                <p className="card-subtitle">Comprobantes de retención emitidos en el período (no anulados).</p>
              </div>
              <Badge tone="purple">{plural(retenciones.length, 'registro', 'registros')}</Badge>
            </div>
            {retenciones.length === 0 ? (
              <EmptyState icon={Receipt} title="Sin retenciones en el período" description="No se encontraron comprobantes de retención para el mes seleccionado." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Comprobante</th>
                      <th>Identificación</th>
                      <th>Sujeto retenido</th>
                      <th>Sustento</th>
                      <th className="num">Renta</th>
                      <th className="num">IVA</th>
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {retenciones.map((r, idx) => (
                      <tr key={`${r.comprobante || 'r'}-${idx}`}>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(r.fecha)}</td>
                        <td className="mono strong">{r.comprobante || '—'}</td>
                        <td className="mono">{r.identificacion || '—'}</td>
                        <td>{r.razonSocial || '—'}</td>
                        <td className="mono small">{r.sustento || '—'}</td>
                        <td className="num">{money(r.renta || 0)}</td>
                        <td className="num">{money(r.iva || 0)}</td>
                        <td className="num strong">{money(r.total || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={5} className="strong">Totales</td>
                      <td className="num strong">{money(data.retenciones?.totalRenta || 0)}</td>
                      <td className="num strong">{money(data.retenciones?.totalIva || 0)}</td>
                      <td className="num strong">{money(data.retenciones?.totalRetenido || 0)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}

/* ───────────────────────── Formulario 104 ───────────────────────── */
function Form104Tab() {
  const { busy, run } = useDownloader();
  const [year, setYear] = useState(String(currentYear()));
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (y = year, m = month) => {
    const yNum = Number(y);
    if (!Number.isInteger(yNum) || yNum < 2000 || yNum > 2100) {
      setError('El año debe estar entre 2000 y 2100.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/reports/form-104', {
        params: { year: yNum, month: Number(m) },
      });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const params = { year: Number(year), month: Number(month) };

  return (
    <>
      <YearMonthBar
        year={year}
        month={month}
        setYear={setYear}
        setMonth={setMonth}
        onLoad={() => load()}
        loading={loading}
      >
        <Button
          variant="secondary"
          icon={Download}
          loading={busy === 'pdf'}
          onClick={() => run('pdf', '/reports/form-104/pdf', params, `form-104-${year}-${String(month).padStart(2, '0')}.pdf`, 'PDF del formulario 104 descargado.')}
        >
          Descargar PDF
        </Button>
      </YearMonthBar>

      <Alert tone="info" title="Formulario 104 — Declaración mensual de IVA" style={{ marginBottom: 14 }}>
        Resume el IVA generado en ventas y el IVA crédito tributario de compras del mes.
        Si el IVA generado supera al crédito, existe un valor a pagar; si ocurre lo contrario, queda un saldo a favor para el siguiente período.
        Este reporte es de apoyo: confirma los casilleros con tu contador antes de presentar la declaración en el SRI.
      </Alert>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {loading ? (
        <div className="loading-inline"><Spinner /> Calculando formulario 104…</div>
      ) : data && (
        <>
          <div className="stat-grid" style={{ marginBottom: 16 }}>
            <StatCard
              label="Ventas (base imponible)"
              value={money(data.ventas?.base ?? data.ventasBase ?? 0)}
              icon={TrendingUp}
              tone="green"
              meta={`${plural(data.ventas?.count, 'factura de venta', 'facturas de venta')} · Total ${money(data.ventas?.total || 0)}`}
            />
            <StatCard
              label="IVA generado"
              value={money(data.ivaGenerado ?? data.ventas?.iva ?? 0)}
              icon={Receipt}
              tone="blue"
              meta="IVA de ventas del período"
            />
            <StatCard
              label="IVA crédito tributario"
              value={money(data.ivaCredito ?? data.compras?.iva ?? 0)}
              icon={Wallet}
              tone="teal"
              meta={`Compras · Base ${money(data.compras?.base ?? data.comprasBase ?? 0)}`}
            />
            <StatCard
              label={Number(data.diferencia || 0) >= 0 ? 'IVA a pagar' : 'IVA a favor'}
              value={money(Number(data.diferencia || 0) >= 0 ? (data.aPagar || 0) : (data.aFavor || 0))}
              icon={Scale}
              tone={Number(data.diferencia || 0) >= 0 ? 'orange' : 'green'}
              meta={`Diferencia: ${money(data.diferencia || 0)}`}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
            <Card>
              <div className="card-header bordered">
                <div>
                  <h2 className="card-title">Ventas e IVA generado</h2>
                  <p className="card-subtitle">Facturas de venta no anuladas ni eliminadas del período.</p>
                </div>
              </div>
              <CardBody>
                <div className="summary-box">
                  <div className="summary-row">
                    <span>Número de comprobantes</span>
                    <strong>{fmtNumber(data.ventas?.count || 0, 0)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Base imponible (subtotal)</span>
                    <strong>{money(data.ventas?.base ?? data.ventasBase ?? 0)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>IVA generado</span>
                    <strong>{money(data.ivaGenerado ?? data.ventas?.iva ?? 0)}</strong>
                  </div>
                  <div className="summary-row total">
                    <span>Total facturado</span>
                    <strong>{money(data.ventas?.total || 0)}</strong>
                  </div>
                </div>
              </CardBody>
            </Card>

            <Card>
              <div className="card-header bordered">
                <div>
                  <h2 className="card-title">Compras e IVA crédito</h2>
                  <p className="card-subtitle">Facturas de compra no anuladas ni eliminadas del período.</p>
                </div>
              </div>
              <CardBody>
                <div className="summary-box">
                  <div className="summary-row">
                    <span>Número de comprobantes</span>
                    <strong>{fmtNumber(data.compras?.count || 0, 0)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Base imponible (subtotal)</span>
                    <strong>{money(data.compras?.base ?? data.comprasBase ?? 0)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>IVA crédito tributario</span>
                    <strong>{money(data.ivaCredito ?? data.compras?.iva ?? 0)}</strong>
                  </div>
                  <div className="summary-row total">
                    <span>Total compras</span>
                    <strong>{money(data.compras?.total || 0)}</strong>
                  </div>
                </div>
              </CardBody>
            </Card>
          </div>

          <Card style={{ marginTop: 16 }}>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Liquidación del IVA del período</h2>
                <p className="card-subtitle">Diferencia entre el IVA generado en ventas y el crédito tributario de compras.</p>
              </div>
              <Badge tone={Number(data.diferencia || 0) >= 0 ? 'warning' : 'success'}>
                {Number(data.diferencia || 0) >= 0 ? 'A pagar' : 'A favor'}
              </Badge>
            </div>
            <CardBody>
              <div className="summary-box" style={{ maxWidth: 520, marginLeft: 'auto' }}>
                <div className="summary-row">
                  <span>IVA generado (ventas)</span>
                  <strong>{money(data.ivaGenerado ?? data.ventas?.iva ?? 0)}</strong>
                </div>
                <div className="summary-row">
                  <span>(−) IVA crédito (compras)</span>
                  <strong>{money(data.ivaCredito ?? data.compras?.iva ?? 0)}</strong>
                </div>
                <div className="summary-row total">
                  <span>{Number(data.diferencia || 0) >= 0 ? 'IVA a pagar' : 'IVA a favor'}</span>
                  <strong style={{ color: Number(data.diferencia || 0) >= 0 ? 'var(--warning)' : 'var(--success)' }}>
                    {money(Math.abs(Number(data.diferencia || 0)))}
                  </strong>
                </div>
              </div>
            </CardBody>
          </Card>
        </>
      )}
    </>
  );
}

/* ───────────────────────── Formulario 103 ───────────────────────── */
function Form103Tab() {
  const toast = useToast();
  const { busy, run } = useDownloader();
  const [year, setYear] = useState(String(currentYear()));
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (y = year, m = month) => {
    const yNum = Number(y);
    if (!Number.isInteger(yNum) || yNum < 2000 || yNum > 2100) {
      setError('El año debe estar entre 2000 y 2100.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/reports/form-103', {
        params: { year: yNum, month: Number(m) },
      });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const params = { year: Number(year), month: Number(month) };
  const detalle = data?.detalle || [];

  return (
    <>
      <YearMonthBar
        year={year}
        month={month}
        setYear={setYear}
        setMonth={setMonth}
        onLoad={() => load()}
        loading={loading}
      >
        <Button
          variant="secondary"
          icon={FileSpreadsheet}
          loading={busy === 'xls'}
          onClick={() => run('xls', '/reports/retentions/excel', params, `retenciones-${year}-${String(month).padStart(2, '0')}.xlsx`, 'Excel de retenciones descargado.')}
        >
          Descargar Excel
        </Button>
        <Button
          variant="secondary"
          icon={Download}
          loading={busy === 'pdf'}
          onClick={() => run('pdf', '/reports/form-103/pdf', params, `form-103-${year}-${String(month).padStart(2, '0')}.pdf`, 'PDF del formulario 103 descargado.')}
        >
          Descargar PDF
        </Button>
      </YearMonthBar>

      <Alert tone="info" title="Formulario 103 — Retenciones en la fuente" style={{ marginBottom: 14 }}>
        Resume las retenciones de renta e IVA que la empresa practicó a sus proveedores durante el mes.
        Los valores se calculan a partir de los comprobantes de retención emitidos (no anulados ni eliminados).
        Verifica los códigos de retención y casilleros con tu contador antes de declarar.
      </Alert>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {loading ? (
        <div className="loading-inline"><Spinner /> Calculando formulario 103…</div>
      ) : data && (
        <>
          <div className="stat-grid" style={{ marginBottom: 16 }}>
            <StatCard
              label="Retenciones emitidas"
              value={fmtNumber(data.count || 0, 0)}
              icon={Receipt}
              tone="blue"
              meta={`Período ${data.periodo || ''}`}
            />
            <StatCard label="Total renta retenida" value={money(data.totalRenta || 0)} icon={TrendingDown} tone="orange" meta="Retención de renta (códigos 303–342)" />
            <StatCard label="Total IVA retenido" value={money(data.totalIva || 0)} icon={Wallet} tone="teal" meta="Retención de IVA (30%, 70% o 100%)" />
            <StatCard label="Total retenido" value={money(data.total || 0)} icon={FileText} tone="purple" meta="Renta + IVA del período" />
          </div>

          <Card>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Detalle de retenciones</h2>
                <p className="card-subtitle">Un registro por cada comprobante de retención emitido en el mes.</p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                icon={FileSpreadsheet}
                onClick={() => {
                  if (!detalle.length) toast.info('No hay retenciones en el período.');
                }}
              >
                {plural(detalle.length, 'registro', 'registros')}
              </Button>
            </div>
            {detalle.length === 0 ? (
              <EmptyState icon={Receipt} title="Sin retenciones en el período" description="No se emitieron comprobantes de retención en el mes seleccionado." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Comprobante</th>
                      <th>Sujeto retenido</th>
                      <th>RUC / Cédula</th>
                      <th>Sustento</th>
                      <th className="num">Renta</th>
                      <th className="num">IVA</th>
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detalle.map((r, idx) => (
                      <tr key={`${r.comprobante || 'r'}-${idx}`}>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatDate(r.fecha)}</td>
                        <td className="mono strong">{r.comprobante || '—'}</td>
                        <td>{r.sujeto || '—'}</td>
                        <td className="mono">{r.ruc || '—'}</td>
                        <td className="mono small">{r.sustento || '—'}</td>
                        <td className="num">{money(r.renta || 0)}</td>
                        <td className="num">{money(r.iva || 0)}</td>
                        <td className="num strong">{money(r.total || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={5} className="strong">Totales</td>
                      <td className="num strong">{money(data.totalRenta || 0)}</td>
                      <td className="num strong">{money(data.totalIva || 0)}</td>
                      <td className="num strong">{money(data.total || 0)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}

/* ───────────────────────── Estados financieros ───────────────────────── */
function StatementSection({ title, rows, total, totalLabel = 'Total', emptyText }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div className="row between" style={{ marginBottom: 6 }}>
        <div className="strong" style={{ fontSize: 13 }}>{title}</div>
        <div className="strong" style={{ fontVariantNumeric: 'tabular-nums' }}>{money(total || 0)}</div>
      </div>
      {(!rows || rows.length === 0) ? (
        <div className="small muted" style={{ padding: '6px 0' }}>{emptyText || 'Sin movimientos en el período.'}</div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 90 }}>Código</th>
                <th>Cuenta</th>
                <th className="num">Saldo</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.code}-${r.name}`}>
                  <td className="mono">{r.code}</td>
                  <td>
                    {r.name}
                    {r.isContraAccount && <Badge tone="purple" style={{ marginLeft: 6 }}>Contra</Badge>}
                  </td>
                  <td className="num strong">{money(r.balance || 0)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2} className="strong">{totalLabel}</td>
                <td className="num strong">{money(total || 0)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

function FinancialTab() {
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(dateInput(new Date()));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (f = from, t = to) => {
    if (f && t && f > t) {
      setError('La fecha "desde" debe ser anterior o igual a la fecha "hasta".');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/reports/financial-statements', {
        params: cleanParams({ from: f, to: t }),
      });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const esf = data?.estadoSituacion;
  const er = data?.estadoResultados;

  return (
    <>
      <DateRangeBar
        from={from}
        to={to}
        setFrom={setFrom}
        setTo={setTo}
        onLoad={() => load()}
        loading={loading}
        fromHint="Inicio del período contable a evaluar (por defecto, 1 de enero del año actual)."
        toHint="Fin del período contable a evaluar (por defecto, hoy)."
      >
        <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
          Imprimir
        </Button>
      </DateRangeBar>

      <Alert tone="info" title="Estados financieros" style={{ marginBottom: 14 }}>
        Se calculan únicamente con asientos contables <strong>contabilizados</strong> (no borradores ni anulados) del rango de fechas.
        El Estado de Situación Financiera muestra saldos por naturaleza y cuentas contra-naturaleza; el Estado de Resultados compara ingresos contra costos y gastos.
        La ecuación contable verifica que Activo = Pasivo + Patrimonio + Resultado del período.
      </Alert>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {loading ? (
        <div className="loading-inline"><Spinner /> Generando estados financieros…</div>
      ) : data && (
        <>
          <div className="stat-grid" style={{ marginBottom: 16 }}>
            <StatCard label="Total activo" value={money(esf?.activo?.total || 0)} icon={Building2} tone="blue" meta="Bienes y derechos de la empresa" />
            <StatCard label="Total pasivo" value={money(esf?.pasivo?.total || 0)} icon={Wallet} tone="orange" meta="Obligaciones con terceros" />
            <StatCard label="Patrimonio + resultado" value={money(esf?.patrimonioMasResultado || 0)} icon={Layers} tone="purple" meta={`Patrimonio ${money(esf?.patrimonio?.total || 0)} + resultado`} />
            <StatCard
              label="Utilidad del período"
              value={money(er?.utilidad || 0)}
              icon={er && Number(er.utilidad) < 0 ? TrendingDown : TrendingUp}
              tone={er && Number(er.utilidad) < 0 ? 'red' : 'green'}
              meta="Ingresos − costos − gastos"
            />
          </div>

          <Card style={{ marginBottom: 16 }}>
            <CardBody>
              <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div className="strong" style={{ fontSize: 13 }}>Ecuación contable</div>
                  <div className="small muted" style={{ marginTop: 2 }}>
                    Activo = Pasivo + Patrimonio + Resultado · {money(esf?.activo?.total || 0)} vs {money((esf?.pasivo?.total || 0) + (esf?.patrimonioMasResultado || 0))}
                  </div>
                </div>
                <Badge tone={esf?.ecuacionContable ? 'success' : 'danger'}>
                  {esf?.ecuacionContable ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                  {esf?.ecuacionContable ? 'Ecuación cuadrada' : 'Ecuación descuadrada'}
                </Badge>
              </div>
              {!esf?.ecuacionContable && (
                <Alert tone="warning" style={{ marginTop: 10 }}>
                  La ecuación no cuadra. Revisa que todos los asientos estén balanceados y que las cuentas tengan el tipo y naturaleza correctos en el Plan de cuentas.
                </Alert>
              )}
            </CardBody>
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
            <Card>
              <div className="card-header bordered">
                <div>
                  <h2 className="card-title">Estado de Situación Financiera</h2>
                  <p className="card-subtitle">Saldos al {formatDate(to)} · Período {formatDate(from)} – {formatDate(to)}</p>
                </div>
                <Badge tone="info"><Scale size={11} /> Balance</Badge>
              </div>
              <CardBody>
                <StatementSection title="Activo" rows={esf?.activo?.detalle} total={esf?.activo?.total} />
                <StatementSection title="Pasivo" rows={esf?.pasivo?.detalle} total={esf?.pasivo?.total} />
                <StatementSection title="Patrimonio" rows={esf?.patrimonio?.detalle} total={esf?.patrimonio?.total} />
                <div className="summary-box">
                  <div className="summary-row">
                    <span>Total pasivo + patrimonio</span>
                    <strong>{money((esf?.pasivo?.total || 0) + (esf?.patrimonio?.total || 0))}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Resultado del período</span>
                    <strong>{money(er?.utilidad || 0)}</strong>
                  </div>
                  <div className="summary-row total">
                    <span>Pasivo + Patrimonio + Resultado</span>
                    <strong>{money((esf?.pasivo?.total || 0) + (esf?.patrimonioMasResultado || 0))}</strong>
                  </div>
                </div>
              </CardBody>
            </Card>

            <Card>
              <div className="card-header bordered">
                <div>
                  <h2 className="card-title">Estado de Resultados</h2>
                  <p className="card-subtitle">Período {formatDate(from)} – {formatDate(to)}</p>
                </div>
                <Badge tone={Number(er?.utilidad || 0) >= 0 ? 'success' : 'danger'}>
                  {Number(er?.utilidad || 0) >= 0 ? 'Utilidad' : 'Pérdida'}
                </Badge>
              </div>
              <CardBody>
                <StatementSection title="Ingresos" rows={er?.ingresos?.detalle} total={er?.ingresos?.total} />
                <StatementSection title="Costos" rows={er?.costos?.detalle} total={er?.costos?.total} />
                <StatementSection title="Gastos" rows={er?.gastos?.detalle} total={er?.gastos?.total} />
                <div className="summary-box">
                  <div className="summary-row">
                    <span>Total ingresos</span>
                    <strong>{money(er?.ingresos?.total || 0)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>(−) Total costos</span>
                    <strong>{money(er?.costos?.total || 0)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>(−) Total gastos</span>
                    <strong>{money(er?.gastos?.total || 0)}</strong>
                  </div>
                  <div className="summary-row total">
                    <span>{Number(er?.utilidad || 0) >= 0 ? 'Utilidad del período' : 'Pérdida del período'}</span>
                    <strong style={{ color: Number(er?.utilidad || 0) >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                      {money(er?.utilidad || 0)}
                    </strong>
                  </div>
                </div>
              </CardBody>
            </Card>
          </div>
        </>
      )}
    </>
  );
}

/* ───────────────────────── Inventario ───────────────────────── */
function InventoryTab() {
  const { busy, run } = useDownloader();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/reports/inventory');
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const products = useMemo(() => {
    const list = data?.products || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((p) =>
      `${p.code || ''} ${p.name || ''} ${p.category || ''}`.toLowerCase().includes(q)
    );
  }, [data, search]);

  const summary = data?.summary;

  return (
    <>
      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar" style={{ marginBottom: 0, alignItems: 'center' }}>
            <div style={{ minWidth: 240, flex: 1 }}>
              <SearchInput
                value={search}
                onChange={setSearch}
                onClear={() => setSearch('')}
                placeholder="Filtrar por código, nombre o categoría…"
              />
            </div>
            <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>Actualizar</Button>
            <Button
              variant="secondary"
              icon={FileSpreadsheet}
              loading={busy === 'xls'}
              onClick={() => run('xls', '/reports/inventory/excel', {}, 'inventario.xlsx', 'Excel de inventario descargado.')}
            >
              Descargar Excel
            </Button>
          </div>
        </CardBody>
      </Card>

      <Alert tone="info" title="Valorización de inventario" style={{ marginBottom: 14 }}>
        Incluye productos físicos activos con control de stock. El valor del inventario se calcula al <strong>costo promedio</strong> (stock × costo promedio).
        El valor de venta potencial usa el precio de lista. Los productos en o bajo su stock mínimo se marcan como alerta de reposición.
      </Alert>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {loading ? (
        <div className="loading-inline"><Spinner /> Calculando inventario…</div>
      ) : data && (
        <>
          <div className="stat-grid" style={{ marginBottom: 16 }}>
            <StatCard label="Productos en inventario" value={fmtNumber(summary?.totalProducts || 0, 0)} icon={Package} tone="blue" meta="Productos físicos activos con stock" />
            <StatCard label="Unidades totales" value={fmtNumber(summary?.totalUnits || 0, 2)} icon={Layers} tone="teal" meta="Suma de existencias" />
            <StatCard label="Valor al costo" value={money(summary?.totalValue || 0)} icon={Wallet} tone="green" meta="Inversión en inventario (costo promedio)" />
            <StatCard label="Valor de venta" value={money(summary?.totalRetailValue || 0)} icon={TrendingUp} tone="purple" meta={plural(summary?.lowStockCount, 'producto en stock bajo', 'productos en stock bajo')} />
          </div>

          <Card>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Detalle por producto</h2>
                <p className="card-subtitle">Existencias, costo promedio, precio y valorización por ítem.</p>
              </div>
              <Badge tone={(summary?.lowStockCount || 0) > 0 ? 'warning' : 'success'}>
                {plural(products.length, 'producto', 'productos')}
              </Badge>
            </div>
            {products.length === 0 ? (
              <EmptyState
                icon={Package}
                title={search ? 'Sin resultados' : 'Sin productos en inventario'}
                description={search ? 'Ningún producto coincide con la búsqueda.' : 'Registra productos físicos con control de stock para ver su valorización.'}
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Producto</th>
                      <th>Categoría</th>
                      <th className="num">Stock</th>
                      <th className="num">Mínimo</th>
                      <th className="num">Costo promedio</th>
                      <th className="num">Precio venta</th>
                      <th className="num">Valor inventario</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((p) => (
                      <tr key={p._id || p.code}>
                        <td className="mono strong">{p.code}</td>
                        <td>{p.name}</td>
                        <td className="small muted">{p.category || '—'}</td>
                        <td className="num strong">
                          {fmtNumber(p.stock || 0, 2)} <span className="xsmall muted">{p.unit || ''}</span>
                        </td>
                        <td className="num">{fmtNumber(p.minStock || 0, 2)}</td>
                        <td className="num">{money(p.avgCost || 0)}</td>
                        <td className="num">{money(p.price || 0)}</td>
                        <td className="num strong">{money(p.totalValue || 0)}</td>
                        <td>
                          <Badge tone={p.lowStock ? 'warning' : 'success'}>
                            {p.lowStock ? 'Stock bajo' : 'Normal'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}

/* ───────────────────────── Ventas / compras por período ───────────────────────── */
function SalesTab() {
  const { busy, run } = useDownloader();
  const [type, setType] = useState('sale');
  const [groupBy, setGroupBy] = useState('month');
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(dateInput(new Date()));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (t = type, g = groupBy, f = from, tt = to) => {
    if (f && tt && f > tt) {
      setError('La fecha "desde" debe ser anterior o igual a la fecha "hasta".');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/reports/sales-by-period', {
        params: cleanParams({ type: t, groupBy: g, from: f, to: tt }),
      });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [type, groupBy, from, to]);

  useEffect(() => {
    // recargar automáticamente al cambiar el agrupador o tipo para agilizar el análisis
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, groupBy]);

  const periods = data?.periods || [];
  const totals = data?.totals || {};

  return (
    <>
      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar" style={{ marginBottom: 0, alignItems: 'flex-end' }}>
            <Field label="Tipo" hint="Analiza facturas de venta (ingresos) o de compra (egresos).">
              <Select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="sale">Ventas</option>
                <option value="purchase">Compras</option>
              </Select>
            </Field>
            <Field label="Agrupar por" hint="Nivel de detalle temporal del gráfico y la tabla: día, mes o año.">
              <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
                <option value="day">Día</option>
                <option value="month">Mes</option>
                <option value="year">Año</option>
              </Select>
            </Field>
            <Field label="Desde" hint="Fecha inicial del análisis.">
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="Hasta" hint="Fecha final del análisis.">
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <Button variant="primary" icon={RefreshCw} onClick={() => load()} loading={loading}>
              Generar
            </Button>
            <Button
              variant="secondary"
              icon={FileSpreadsheet}
              loading={busy === 'xls'}
              onClick={() => run('xls', '/reports/invoices/excel', { type, from, to }, `${type === 'sale' ? 'facturas-sale' : 'facturas-purchase'}.xlsx`, 'Excel de facturas descargado.')}
            >
              Descargar Excel
            </Button>
          </div>
        </CardBody>
      </Card>

      <Alert tone="info" style={{ marginBottom: 14 }}>
        Incluye facturas de {type === 'sale' ? 'venta' : 'compra'} no anuladas ni eliminadas. Los valores se agrupan por la fecha de emisión del comprobante y se calculan sobre subtotal, IVA y total.
      </Alert>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {loading ? (
        <div className="loading-inline"><Spinner /> Generando análisis por período…</div>
      ) : data && (
        <>
          <div className="stat-grid" style={{ marginBottom: 16 }}>
            <StatCard label="Comprobantes" value={fmtNumber(totals.count || 0, 0)} icon={FileText} tone="blue" meta={`${type === 'sale' ? 'Ventas' : 'Compras'} del período`} />
            <StatCard label="Subtotal" value={money(totals.subtotal || 0)} icon={Wallet} tone="teal" meta="Base imponible acumulada" />
            <StatCard label="IVA" value={money(totals.tax || 0)} icon={Receipt} tone="orange" meta="Impuesto al valor agregado" />
            <StatCard label="Total" value={money(totals.total || 0)} icon={type === 'sale' ? TrendingUp : TrendingDown} tone={type === 'sale' ? 'green' : 'purple'} meta="Total facturado con impuestos" />
          </div>

          {periods.length === 0 ? (
            <Card>
              <EmptyState
                icon={BarChart3}
                title="Sin información en el período"
                description="No hay comprobantes del tipo seleccionado dentro del rango de fechas. Ajusta las fechas o el tipo."
              />
            </Card>
          ) : (
            <>
              <Card style={{ marginBottom: 16 }}>
                <div className="card-header bordered">
                  <div>
                    <h2 className="card-title">Evolución {type === 'sale' ? 'de ventas' : 'de compras'}</h2>
                    <p className="card-subtitle">Totales agrupados por {groupBy === 'day' ? 'día' : groupBy === 'month' ? 'mes' : 'año'}.</p>
                  </div>
                </div>
                <CardBody>
                  <div className="chart-wrap">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={periods} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="date" tickLine={false} axisLine={false} />
                        <YAxis tickLine={false} axisLine={false} tickFormatter={(v) => `$${v}`} width={70} />
                        <Tooltip
                          formatter={(value, name) => [money(value), name]}
                          labelFormatter={(label) => `Período: ${label}`}
                          contentStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12 }}
                        />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="subtotal" name="Subtotal" fill="var(--accent)" radius={[5, 5, 0, 0]} />
                        <Bar dataKey="tax" name="IVA" fill="var(--warning)" radius={[5, 5, 0, 0]} />
                        <Bar dataKey="total" name="Total" fill="var(--success)" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </CardBody>
              </Card>

              <Card>
                <div className="card-header bordered">
                  <div>
                    <h2 className="card-title">Detalle por período</h2>
                    <p className="card-subtitle">Base, IVA y total de cada período agrupado.</p>
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Período</th>
                        <th className="num">Comprobantes</th>
                        <th className="num">Subtotal</th>
                        <th className="num">IVA</th>
                        <th className="num">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {periods.map((p) => (
                        <tr key={p.date}>
                          <td className="mono strong">{p.date}</td>
                          <td className="num">{fmtNumber(p.count || 0, 0)}</td>
                          <td className="num">{money(p.subtotal || 0)}</td>
                          <td className="num">{money(p.tax || 0)}</td>
                          <td className="num strong">{money(p.total || 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td className="strong">Totales</td>
                        <td className="num strong">{fmtNumber(totals.count || 0, 0)}</td>
                        <td className="num strong">{money(totals.subtotal || 0)}</td>
                        <td className="num strong">{money(totals.tax || 0)}</td>
                        <td className="num strong">{money(totals.total || 0)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </Card>
            </>
          )}
        </>
      )}
    </>
  );
}

/* ───────────────────────── Ranking de productos ───────────────────────── */
function RankingTab() {
  const [type, setType] = useState('sale');
  const [limit, setLimit] = useState('20');
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(dateInput(new Date()));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (t = type, l = limit, f = from, tt = to) => {
    if (f && tt && f > tt) {
      setError('La fecha "desde" debe ser anterior o igual a la fecha "hasta".');
      return;
    }
    const safeLimit = normalizeRankingLimit(l);
    if (String(safeLimit) !== String(l)) setLimit(String(safeLimit));
    setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/reports/product-ranking', {
        params: cleanParams({ type: t, limit: safeLimit, from: f, to: tt }),
      });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [type, limit, from, to]);

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [type]);

  const ranking = data?.ranking || [];
  const chartData = ranking.slice(0, 10).map((r) => ({
    name: (r.code || r.description || '').toString().slice(0, 18),
    total: Number(r.total || 0),
  }));

  return (
    <>
      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar" style={{ marginBottom: 0, alignItems: 'flex-end' }}>
            <Field label="Tipo" hint="Ranking de productos/servicios vendidos o comprados.">
              <Select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="sale">Ventas</option>
                <option value="purchase">Compras</option>
              </Select>
            </Field>
            <Field label="Cantidad máxima" hint="Número de productos a mostrar en el ranking (1–100).">
              <Input
                type="number"
                min="1"
                max="100"
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
                onBlur={() => setLimit(String(normalizeRankingLimit(limit)))}
                style={{ width: 100 }}
              />
            </Field>
            <Field label="Desde" hint="Fecha inicial del análisis de productos.">
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="Hasta" hint="Fecha final del análisis de productos.">
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <Button variant="primary" icon={RefreshCw} onClick={() => load()} loading={loading}>
              Generar
            </Button>
          </div>
        </CardBody>
      </Card>

      <Alert tone="info" style={{ marginBottom: 14 }}>
        Los productos se ordenan por el valor total facturado (cantidad × precio unitario − descuento) en facturas no anuladas ni eliminadas.
        Útil para identificar tus ítems más rentables y planificar compras.
      </Alert>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {loading ? (
        <div className="loading-inline"><Spinner /> Calculando ranking de productos…</div>
      ) : !ranking.length ? (
        <Card>
          <EmptyState
            icon={Package}
            title="Sin productos en el período"
            description="No hay líneas de facturas del tipo seleccionado dentro del rango de fechas."
          />
        </Card>
      ) : (
        <>
          <Card style={{ marginBottom: 16 }}>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Top 10 productos por valor</h2>
                <p className="card-subtitle">Los diez primeros del ranking según el filtro aplicado.</p>
              </div>
            </div>
            <CardBody>
              <div className="chart-wrap">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 12 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tickLine={false} axisLine={false} angle={-18} textAnchor="end" height={50} interval={0} />
                    <YAxis tickLine={false} axisLine={false} tickFormatter={(v) => `$${v}`} width={70} />
                    <Tooltip
                      formatter={(value) => [money(value), 'Total']}
                      contentStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12 }}
                    />
                    <Bar dataKey="total" name="Total" fill="var(--accent)" radius={[5, 5, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardBody>
          </Card>

          <Card>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Ranking detallado</h2>
                <p className="card-subtitle">Cantidad vendida/comprada, veces facturado y monto total.</p>
              </div>
              <Badge tone="info">{plural(ranking.length, 'producto', 'productos')}</Badge>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 60 }}>#</th>
                    <th>Código</th>
                    <th>Descripción</th>
                    <th className="num">Cantidad</th>
                    <th className="num">Facturado en</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {ranking.map((r, idx) => (
                    <tr key={`${r.code || r.description}-${idx}`}>
                      <td className="strong">{idx + 1}</td>
                      <td className="mono">{r.code || '—'}</td>
                      <td>{r.description || '—'}</td>
                      <td className="num">{fmtNumber(r.quantity || 0, 2)}</td>
                      <td className="num">{fmtNumber(r.invoiceCount || 0, 0)}</td>
                      <td className="num strong">{money(r.total || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}

/* ───────────────────────── Antigüedad de saldos ───────────────────────── */
const AGING_BUCKETS = [
  { key: 'current', label: 'Al día / no vencidas', tone: 'success' },
  { key: 'd1_30', label: 'Vencidas 1 a 30 días', tone: 'info' },
  { key: 'd31_60', label: 'Vencidas 31 a 60 días', tone: 'warning' },
  { key: 'd61_90', label: 'Vencidas 61 a 90 días', tone: 'warning' },
  { key: 'd90plus', label: 'Vencidas más de 90 días', tone: 'danger' },
];

function AgingTab() {
  const [type, setType] = useState('sale');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (t = type) => {
    setLoading(true);
    setError('');
    try {
      const { data: res } = await api.get('/reports/aging-report', { params: { type: t } });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [type]);

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [type]);

  const summary = data?.summary;
  const buckets = data?.buckets || {};
  const isSale = type === 'sale';

  return (
    <>
      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar" style={{ marginBottom: 0, alignItems: 'flex-end' }}>
            <Field
              label="Tipo de cartera"
              hint="«Por cobrar» analiza facturas de venta pendientes de pago de clientes. «Por pagar» analiza facturas de compra pendientes de pago a proveedores."
            >
              <Select value={type} onChange={(e) => setType(e.target.value)}>
                <option value="sale">Cuentas por cobrar (ventas)</option>
                <option value="purchase">Cuentas por pagar (compras)</option>
              </Select>
            </Field>
            <Button variant="primary" icon={RefreshCw} onClick={() => load()} loading={loading}>
              Actualizar
            </Button>
          </div>
        </CardBody>
      </Card>

      <Alert tone="info" title="Reporte de antigüedad de saldos" style={{ marginBottom: 14 }}>
        Considera facturas de {isSale ? 'venta' : 'compra'} no pagadas, no anuladas y no eliminadas.
        La antigüedad se calcula desde la fecha de vencimiento (o la fecha de emisión si no tiene vencimiento) hasta hoy.
        Los montos corresponden al saldo pendiente (total − pagado).
      </Alert>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {loading ? (
        <div className="loading-inline"><Spinner /> Calculando antigüedad de saldos…</div>
      ) : data && (
        <>
          <div className="stat-grid" style={{ marginBottom: 16 }}>
            <StatCard
              label={isSale ? 'Total por cobrar' : 'Total por pagar'}
              value={money(summary?.total?.amount || 0)}
              icon={Wallet}
              tone="blue"
              meta={`${plural(summary?.total?.count, 'factura con saldo pendiente', 'facturas con saldo pendiente')} · Al ${formatDate(data.asOf)}`}
            />
            {AGING_BUCKETS.map((b) => (
              <StatCard
                key={b.key}
                label={b.label}
                value={money(summary?.[b.key]?.amount || 0)}
                icon={b.key === 'current' ? CheckCircle2 : Clock}
                tone={b.key === 'current' ? 'green' : b.key === 'd90plus' ? 'red' : b.key === 'd1_30' ? 'teal' : 'orange'}
                meta={plural(summary?.[b.key]?.count, 'factura', 'facturas')}
              />
            ))}
          </div>

          {AGING_BUCKETS.map((b) => {
            const list = buckets[b.key] || [];
            return (
              <Card key={b.key} style={{ marginBottom: 14 }}>
                <div className="card-header bordered">
                  <div>
                    <h2 className="card-title">{b.label}</h2>
                    <p className="card-subtitle">
                      Saldo pendiente: {money(summary?.[b.key]?.amount || 0)} · {plural(summary?.[b.key]?.count, 'factura', 'facturas')}
                    </p>
                  </div>
                  <Badge tone={b.tone}>{plural(list.length, 'registro', 'registros')}</Badge>
                </div>
                {list.length === 0 ? (
                  <div className="small muted" style={{ padding: '14px 16px' }}>
                    No hay facturas en este tramo de antigüedad.
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Factura</th>
                          <th>{isSale ? 'Cliente' : 'Proveedor'}</th>
                          <th>RUC / Cédula</th>
                          <th>Emisión</th>
                          <th>Vencimiento</th>
                          <th className="num">Días vencidos</th>
                          <th className="num">Total</th>
                          <th className="num">Pagado</th>
                          <th className="num">Pendiente</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((inv) => (
                          <tr key={inv._id}>
                            <td>
                              <AppLink
                                to={`${isSale ? '/facturas' : '/compras'}/${inv._id}`}
                                className="mono strong"
                                style={{ color: 'var(--accent)' }}
                              >
                                {inv.number}
                              </AppLink>
                            </td>
                            <td>{inv.contact || '—'}</td>
                            <td className="mono">{inv.taxId || '—'}</td>
                            <td>{formatDate(inv.date)}</td>
                            <td>{formatDate(inv.dueDate || inv.date)}</td>
                            <td className="num">
                              {inv.daysOverdue > 0 ? (
                                <Badge tone={b.tone}>{plural(inv.daysOverdue, 'día', 'días')}</Badge>
                              ) : (
                                <span className="muted">Al día</span>
                              )}
                            </td>
                            <td className="num">{money(inv.total || 0)}</td>
                            <td className="num">{money(inv.paidAmount || 0)}</td>
                            <td className="num strong">{money(inv.pendingAmount || 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            );
          })}
        </>
      )}
    </>
  );
}

/* ───────────────────────── Página ───────────────────────── */
export default function Reports() {
  const [tab, setTab] = useState('ats');

  return (
    <>
      <PageHeader
        title="Reportes e informes"
        subtitle="Reportes tributarios para el SRI, estados financieros, inventario, análisis de ventas, ranking de productos y antigüedad de cartera. Descarga en PDF, Excel o XML."
      />

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'ats', label: 'ATS', icon: FileText },
          { value: '104', label: 'Formulario 104', icon: Receipt },
          { value: '103', label: 'Formulario 103', icon: Layers },
          { value: 'financial', label: 'Estados financieros', icon: Scale },
          { value: 'inventory', label: 'Inventario', icon: Package },
          { value: 'sales', label: 'Ventas / compras', icon: BarChart3 },
          { value: 'ranking', label: 'Ranking productos', icon: PieChart },
          { value: 'aging', label: 'Antigüedad de saldos', icon: Clock },
        ]}
      />

      {tab === 'ats' && <AtsTab />}
      {tab === '104' && <Form104Tab />}
      {tab === '103' && <Form103Tab />}
      {tab === 'financial' && <FinancialTab />}
      {tab === 'inventory' && <InventoryTab />}
      {tab === 'sales' && <SalesTab />}
      {tab === 'ranking' && <RankingTab />}
      {tab === 'aging' && <AgingTab />}
    </>
  );
}
