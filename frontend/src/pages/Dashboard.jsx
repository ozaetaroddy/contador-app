import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import {
  TrendingUp, TrendingDown, Wallet, Clock, FileWarning, Package, FileText,
  ArrowRight, RefreshCw, CalendarDays, AlertTriangle, Receipt, CircleDollarSign,
  Activity, Target, ChevronRight, Plus, Landmark, CalendarClock, Building2, Calculator,
} from 'lucide-react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, LineChart, Line,
} from 'recharts';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, EmptyState, PageHeader, ProgressBar,
  Skeleton, StatCard,
} from '../components/ui';
import {
  money, formatDate, dateInput, invoiceStatus, sriStatus, initials, number as fmtNumber, plural,
  taxObligationType,
} from '../lib/format';

const PERIODS = [
  { value: 'month', label: 'Este mes' },
  { value: 'quarter', label: 'Últimos 3 meses' },
  { value: 'year', label: 'Este año' },
  { value: 'all', label: 'Todo el historial' },
];

function periodRange(period) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (period === 'month') {
    return { from: dateInput(new Date(y, m, 1)), to: dateInput(new Date(y, m + 1, 0)) };
  }
  if (period === 'quarter') {
    return { from: dateInput(new Date(y, m - 2, 1)), to: dateInput(new Date(y, m + 1, 0)) };
  }
  if (period === 'year') {
    return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
  return { from: '', to: '' };
}

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <strong>{label}</strong>
      {payload.map((entry) => (
        <div key={entry.dataKey} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
          <span style={{ width: 8, height: 8, borderRadius: 99, background: entry.color }} />
          <span className="muted">{entry.name}:</span>
          <span className="strong">{money(entry.value)}</span>
        </div>
      ))}
    </div>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { activeCompany } = useCompany();
  const toast = useToast();
  const [period, setPeriod] = useState('month');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState({
    kpis: null,
    monthly: [],
    topProducts: [],
    recent: [],
    upcoming: { invoices: [], totals: { pending: 0, count: 0 } },
    alerts: { lowStock: [], overdueInvoices: [], counts: {} },
    activity: [],
    tax: null,
    assetsSummary: null,
    assetsPeriod: '',
  });

  const range = useMemo(() => periodRange(period), [period]);

  const load = useCallback(async (silent = false) => {
    if (!activeCompany?._id) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const params = cleanParams({ from: range.from, to: range.to });
      const results = await Promise.allSettled([
        api.get('/dashboard/kpis', { params }),
        api.get('/dashboard/monthly', { params: { months: 6 } }),
        api.get('/dashboard/top-products', { params: { ...params, limit: 5 } }),
        api.get('/dashboard/recent-invoices', { params: { limit: 6 } }),
        api.get('/dashboard/upcoming-payments', { params: { days: 30, limit: 5 } }),
        api.get('/dashboard/alerts'),
        api.get('/dashboard/activity', { params: { limit: 8 } }),
        api.get('/tax-calendar/summary', { params: { days: 45 } }),
        api.get('/fixed-assets', { params: { limit: 1 } }),
      ]);
      const pick = (i, fallback) => (results[i].status === 'fulfilled' ? results[i].value.data : fallback);
      const kpis = pick(0, null);
      const failed = results
        .slice(0, 7)
        .map((r, i) => (r.status === 'rejected' ? { i, reason: r.reason } : null))
        .filter(Boolean);
      if (failed.length > 0) {
        setError(errorMessage(failed[0].reason));
      }
      const assetsData = pick(8, null);
      setData({
        kpis,
        monthly: pick(1, []) || [],
        topProducts: pick(2, []) || [],
        recent: pick(3, []) || [],
        upcoming: pick(4, { invoices: [], totals: { pending: 0, count: 0 } }) || { invoices: [], totals: { pending: 0, count: 0 } },
        alerts: pick(5, { lowStock: [], overdueInvoices: [], counts: {} }) || { lowStock: [], overdueInvoices: [], counts: {} },
        activity: pick(6, { activity: [] })?.activity || [],
        tax: pick(7, null),
        assetsSummary: assetsData?.summary || null,
        assetsPeriod: assetsData?.currentPeriod || '',
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeCompany?._id, range.from, range.to]);

  useEffect(() => {
    load();
  }, [load]);

  const kpis = data.kpis;
  const sales = kpis?.sales || {};
  const purchases = kpis?.purchases || {};
  const totalUpcoming = data.upcoming?.totals?.pending || 0;
  const alertCount = data.alerts?.counts?.total || 0;
  const assetsSummary = data.assetsSummary;
  const pendingAssets = assetsSummary?.pendingThisPeriod || 0;

  const goInvoice = (type, id) => navigate(`${type === 'purchase' ? '/compras' : '/facturas'}/${id}`);

  if (loading) {
    return (
      <>
        <PageHeader title="Resumen general" subtitle="Cargando indicadores de tu empresa…" />
        <div className="stat-grid" aria-hidden="true">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="stat-card skeleton-card">
              <div className="stat-top">
                <Skeleton width={i === 0 ? 128 : 92} height={11} />
                <Skeleton width={34} height={34} radius={11} />
              </div>
              <Skeleton width={`${58 + (i % 3) * 8}%`} height={26} radius={9} />
              <Skeleton width="80%" height={11} style={{ marginTop: 13 }} />
            </div>
          ))}
        </div>
        <div className="stat-grid" style={{ marginTop: 14 }} aria-hidden="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="stat-card skeleton-card">
              <div className="stat-top">
                <Skeleton width={104} height={11} />
                <Skeleton width={34} height={34} radius={11} />
              </div>
              <Skeleton width={`${48 + (i % 2) * 10}%`} height={26} radius={9} />
              <Skeleton width="74%" height={11} style={{ marginTop: 13 }} />
            </div>
          ))}
        </div>
        <div className="dashboard-grid" aria-hidden="true">
          <Card>
            <CardHeader title="Ventas vs. compras" subtitle="Cargando evolución mensual…" />
            <CardBody><Skeleton height={270} radius={14} /></CardBody>
          </Card>
          <Card>
            <CardHeader title="Cobros y alertas" subtitle="Cargando indicadores…" />
            <CardBody>
              <Skeleton height={96} radius={14} />
              <Skeleton width="68%" height={12} style={{ marginTop: 18 }} />
              <Skeleton height={12} style={{ marginTop: 12 }} />
              <Skeleton width="86%" height={12} style={{ marginTop: 10 }} />
              <Skeleton width="62%" height={12} style={{ marginTop: 10 }} />
            </CardBody>
          </Card>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={`Hola, ${activeCompany?.nombreComercial || activeCompany?.razonSocial || 'bienvenido'}`}
        subtitle="Una vista rápida de las ventas, compras, cobros y obligaciones de tu empresa."
        actions={
          <>
            <select className="select" style={{ width: 'auto' }} value={period} onChange={(e) => setPeriod(e.target.value)}>
              {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
            <Button variant="secondary" icon={RefreshCw} loading={refreshing} onClick={() => load(true)}>
              Actualizar
            </Button>
            <Button variant="primary" icon={Plus} onClick={() => navigate('/facturas/nueva')}>
              Nueva factura
            </Button>
          </>
        }
      />

      {error && (
        <Alert tone="warning" title="No se pudieron cargar todos los indicadores" style={{ marginBottom: 16 }}>
          {error}
        </Alert>
      )}

      {!kpis ? (
        <Card><EmptyState icon={Activity} title="Sin datos disponibles" description="No se pudieron obtener los indicadores. Intenta actualizar." /></Card>
      ) : (
        <>
          <div className="stat-grid">
            <StatCard
              label="Ventas del período"
              value={money(sales.total)}
              icon={TrendingUp}
              tone="blue"
              featured
              meta={<><FileText size={12} /> {plural(sales.count, 'factura', 'facturas')} · ticket promedio {money(sales.avgTicket)}</>}
              onClick={() => navigate('/facturas')}
            />
            <StatCard
              label="Compras del período"
              value={money(purchases.total)}
              icon={TrendingDown}
              tone="orange"
              meta={<><Receipt size={12} /> {plural(purchases.count, 'factura de compra', 'facturas de compra')}</>}
              onClick={() => navigate('/compras')}
            />
            <StatCard
              label="Balance ventas − compras"
              value={money(kpis.balance)}
              icon={CircleDollarSign}
              tone={Number(kpis.balance) >= 0 ? 'blue' : 'red'}
              meta={`Flujo de caja: ${money(kpis.cashFlow)}`}
            />
            <StatCard
              label="Por cobrar (ventas)"
              value={money(sales.pending)}
              icon={Wallet}
              tone="purple"
              meta={`${money(sales.paid)} cobrado de ${money(sales.total)}`}
            />
          </div>

          <div className="stat-grid" style={{ marginTop: 14 }}>
            <StatCard
              label="Cartera vencida"
              value={money(kpis.overdue?.total)}
              icon={Clock}
              tone="red"
              meta={<><AlertTriangle size={12} /> {plural(kpis.overdue?.count, 'factura vencida', 'facturas vencidas')}</>}
              onClick={() => navigate('/reportes')}
            />
            <StatCard
              label="Pendientes de SRI"
              value={kpis.pendingSRI?.count || 0}
              icon={FileWarning}
              tone="orange"
              meta="Facturas en borrador, devueltas o con error"
              onClick={() => navigate('/facturas')}
            />
            <StatCard
              label="Productos con stock bajo"
              value={kpis.lowStock?.count || 0}
              icon={Package}
              tone="teal"
              meta="Revisa el inventario y repón a tiempo"
              onClick={() => navigate('/productos')}
            />
            <StatCard
              label="Próximos vencimientos (30 días)"
              value={money(totalUpcoming)}
              icon={CalendarDays}
              tone="orange"
              meta={plural(data.upcoming?.totals?.count, 'factura por pagar o cobrar', 'facturas por pagar o cobrar')}
            />
          </div>

          <div className="dashboard-grid">
            <Card>
              <CardHeader
                title="Ventas vs. compras"
                subtitle="Evolución de los últimos 6 meses"
                action={<Badge tone="info">Últimos 6 meses</Badge>}
              />
              <CardBody>
                {data.monthly.length === 0 ? (
                  <EmptyState icon={TrendingUp} title="Aún no hay movimientos" description="Cuando registres facturas verás aquí la comparativa mensual." />
                ) : (
                  <div className="chart-wrap">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.monthly} margin={{ top: 8, right: 8, left: -8, bottom: 0 }} barGap={6}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="label" axisLine={false} tickLine={false} />
                        <YAxis axisLine={false} tickLine={false} tickFormatter={(v) => `$${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                        <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--bg-hover)' }} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="sales" name="Ventas" fill="var(--accent)" radius={[6, 6, 0, 0]} maxBarSize={38} />
                        <Bar dataKey="purchases" name="Compras" fill="var(--warning)" radius={[6, 6, 0, 0]} maxBarSize={38} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Cobros y alertas"
                subtitle="Lo que requiere tu atención"
                action={
                  alertCount > 0
                    ? <Badge tone="danger">{plural(alertCount, 'alerta', 'alertas')}</Badge>
                    : <Badge tone="success">Todo al día</Badge>
                }
              />
              <CardBody>
                <div className="summary-box" style={{ marginBottom: 14 }}>
                  <div className="summary-row">
                    <span>Ventas cobradas</span>
                    <strong>{money(sales.paid)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>Saldo por cobrar</span>
                    <strong>{money(sales.pending)}</strong>
                  </div>
                  <div className="summary-row total">
                    <span>Total facturado</span>
                    <strong>{money(sales.total)}</strong>
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <ProgressBar
                      value={sales.total ? (Number(sales.paid) / Number(sales.total)) * 100 : 0}
                      tone="green"
                    />
                  </div>
                </div>

                {data.upcoming?.invoices?.length ? (
                  <>
                    <div className="row between mb-8">
                      <span className="small strong">Próximos vencimientos</span>
                      <span className="xsmall muted">{plural(data.upcoming.totals?.count, 'factura', 'facturas')}</span>
                    </div>
                    <div className="kv-list">
                      {data.upcoming.invoices.map((inv) => (
                        <button
                          key={inv._id}
                          type="button"
                          className="kv-row"
                          onClick={() => goInvoice(inv.type, inv._id)}
                          style={{ border: 0, background: 'transparent', width: '100%', cursor: 'pointer', textAlign: 'left' }}
                        >
                          <span className="label">
                            <span className="strong" style={{ color: 'var(--text)' }}>{inv.contact?.name || 'Sin contacto'}</span>
                            <span className="sub" style={{ display: 'block' }}>
                              {inv.type === 'purchase' ? 'Compra' : 'Venta'} {inv.number} · vence {formatDate(inv.dueDate)}
                            </span>
                          </span>
                          <span className="value" style={{ color: 'var(--warning)' }}>
                            {money(Number(inv.total || 0) - Number(inv.paidAmount || 0))}
                          </span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="small muted center" style={{ padding: '10px 0 2px' }}>
                    No hay vencimientos en los próximos 30 días.
                  </div>
                )}

                {data.alerts?.counts?.overdueInvoices > 0 && (
                  <Alert tone="danger" title={plural(data.alerts.counts.overdueInvoices, 'factura vencida', 'facturas vencidas')} style={{ marginTop: 14 }}>
                    <div className="row between">
                      <span>Revisa la cartera vencida y registra los cobros.</span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/reportes')}>
                        Ver reporte
                      </button>
                    </div>
                  </Alert>
                )}
                {data.alerts?.counts?.lowStock > 0 && (
                  <Alert tone="warning" title={plural(data.alerts.counts.lowStock, 'producto con stock bajo', 'productos con stock bajo')} style={{ marginTop: 10 }}>
                    <div className="row between">
                      <span>Hay existencias por debajo del mínimo configurado.</span>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/productos')}>
                        Ver productos
                      </button>
                    </div>
                  </Alert>
                )}
              </CardBody>
            </Card>
          </div>

          <div className="dashboard-grid equal">
            <Card>
              <CardHeader
                title="Calendario tributario SRI"
                subtitle={data.tax?.ruc?.personalized
                  ? `Próximos vencimientos (${data.tax.days || 45} días) · RUC vence el día ${data.tax.ruc.dueDay}`
                  : 'Próximos vencimientos y obligaciones vencidas'}
                action={
                  <Button variant="ghost" size="sm" onClick={() => navigate('/calendario-tributario')}>
                    Ver calendario <ArrowRight size={14} />
                  </Button>
                }
              />
              <CardBody>
                {!data.tax ? (
                  <div className="small muted center" style={{ padding: '18px 0' }}>
                    No se pudo cargar el calendario tributario en este momento.
                  </div>
                ) : (
                  <>
                    <div className="row wrap gap-8 mb-8">
                      <Badge tone={data.tax.counts?.overdue > 0 ? 'danger' : 'success'}>
                        {plural(data.tax.counts?.overdue || 0, 'vencida', 'vencidas')}
                      </Badge>
                      <Badge tone={data.tax.counts?.upcoming > 0 ? 'warning' : 'neutral'}>
                        {plural(data.tax.counts?.upcoming || 0, 'próxima', 'próximas')} en {data.tax.days || 45} días
                      </Badge>
                    </div>
                    {(() => {
                      const items = [
                        ...(data.tax.overdue || []).slice(0, 2).map((o) => ({ ...o, _overdue: true })),
                        ...(data.tax.upcoming || []).slice(0, 5),
                      ];
                      if (items.length === 0) {
                        return (
                          <div className="small muted center" style={{ padding: '18px 0' }}>
                            Sin obligaciones pendientes próximas. Todo al día.
                          </div>
                        );
                      }
                      return (
                        <div className="col" style={{ gap: 0 }}>
                          {items.map((o, i) => {
                            const type = taxObligationType(o.type);
                            return (
                              <div
                                key={o._id}
                                className="row between"
                                style={{
                                  padding: '9px 0', gap: 10,
                                  borderBottom: i < items.length - 1 ? '1px solid var(--border)' : 'none',
                                }}
                              >
                                <div className="row gap-8" style={{ minWidth: 0 }}>
                                  <span
                                    className="stat-icon"
                                    style={{
                                      width: 28, height: 28, borderRadius: 8, flexShrink: 0,
                                      background: o._overdue ? 'var(--danger-soft)' : 'var(--warning-soft)',
                                      color: o._overdue ? 'var(--danger)' : 'var(--warning)',
                                    }}
                                  >
                                    <CalendarClock size={14} />
                                  </span>
                                  <div style={{ minWidth: 0 }}>
                                    <div className="strong clamp" style={{ fontSize: 12.5 }}>{o.title}</div>
                                    <div className="xsmall muted">
                                      {o._overdue ? 'Vencida' : 'Vence'} {formatDate(o.dueDate)}
                                      {o.period ? ` · ${o.period}` : ''}
                                    </div>
                                  </div>
                                </div>
                                <Badge tone={type.tone}>{type.label}</Badge>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Activos fijos y depreciación"
                subtitle="Valor de tu cartera y cuotas por contabilizar"
                action={
                  <Button variant="ghost" size="sm" onClick={() => navigate('/activos-fijos')}>
                    Ver activos <ArrowRight size={14} />
                  </Button>
                }
              />
              <CardBody>
                {!data.assetsSummary ? (
                  <div className="small muted center" style={{ padding: '18px 0' }}>
                    No se pudo cargar el resumen de activos fijos.
                  </div>
                ) : (
                  <>
                    <div className="summary-box" style={{ marginBottom: 14 }}>
                      <div className="summary-row">
                        <span>Costo de adquisición</span>
                        <strong>{money(assetsSummary.totalCost)}</strong>
                      </div>
                      <div className="summary-row">
                        <span>Depreciación acumulada</span>
                        <strong>{money(assetsSummary.totalAccumulated)}</strong>
                      </div>
                      <div className="summary-row total">
                        <span>Valor en libros</span>
                        <strong>{money(assetsSummary.totalBookValue)}</strong>
                      </div>
                    </div>
                    {assetsSummary.totalAssets === 0 ? (
                      <Alert tone="info" icon={Building2}>
                        <div className="row between wrap" style={{ gap: 8 }}>
                          <span>Aún no has registrado activos fijos.</span>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => navigate('/activos-fijos')}
                          >
                            Registrar activo
                          </button>
                        </div>
                      </Alert>
                    ) : pendingAssets > 0 ? (
                      <Alert
                        tone="warning"
                        icon={Calculator}
                        title={`${plural(pendingAssets, 'activo pendiente', 'activos pendientes')} de depreciar`}
                      >
                        <div className="row between wrap" style={{ gap: 8 }}>
                          <span>
                            Período {data.assetsPeriod || 'actual'} · {money(assetsSummary.pendingThisPeriodAmount)}
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => navigate('/activos-fijos')}
                          >
                            Depreciar período
                          </button>
                        </div>
                      </Alert>
                    ) : (
                      <Alert tone="success" icon={Building2}>
                        {assetsSummary.totalAssets && data.assetsPeriod
                          ? `Sin cuotas pendientes en ${data.assetsPeriod}. Cartera al día.`
                          : 'Cartera de activos al día.'}
                      </Alert>
                    )}
                  </>
                )}
              </CardBody>
            </Card>
          </div>

          <div className="dashboard-grid equal">
            <Card>
              <CardHeader
                title="Facturas recientes"
                subtitle="Últimos comprobantes registrados"
                action={
                  <Button variant="ghost" size="sm" onClick={() => navigate('/facturas')}>
                    Ver todas <ArrowRight size={14} />
                  </Button>
                }
              />
              <CardBody flush>
                {data.recent.length === 0 ? (
                  <EmptyState
                    icon={FileText}
                    title="Aún no hay facturas"
                    description="Crea tu primera factura de venta o registra una compra para empezar."
                    action={<Button variant="primary" size="sm" icon={Plus} onClick={() => navigate('/facturas/nueva')}>Nueva factura</Button>}
                  />
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Comprobante</th>
                          <th>Contacto</th>
                          <th>Estado</th>
                          <th className="num">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recent.map((inv) => {
                          const st = invoiceStatus(inv.status);
                          return (
                            <tr key={inv._id} className="clickable" onClick={() => goInvoice(inv.type, inv._id)}>
                              <td>
                                <span className="strong">{inv.number}</span>
                                <span className="sub">{formatDate(inv.date)} · {inv.type === 'sale' ? 'Venta' : 'Compra'}</span>
                              </td>
                              <td>
                                <span>{inv.contact?.name || '—'}</span>
                                <span className="sub">{inv.contact?.taxId || ''}</span>
                              </td>
                              <td><Badge tone={st.tone}>{st.label}</Badge></td>
                              <td className="num strong">{money(inv.total)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardBody>
            </Card>

            <div className="col gap-16">
              <Card>
                <CardHeader
                  title="Productos más vendidos"
                  subtitle="Por monto facturado en el período"
                  action={
                    <Button variant="ghost" size="sm" onClick={() => navigate('/reportes')}>
                      Reportes <ArrowRight size={14} />
                    </Button>
                  }
                />
                <CardBody>
                  {data.topProducts.length === 0 ? (
                    <div className="small muted center" style={{ padding: '18px 0' }}>Sin ventas de productos en el período.</div>
                  ) : (
                    <div className="kv-list">
                      {data.topProducts.map((p, idx) => (
                        <div className="kv-row" key={`${p.code}-${idx}`}>
                          <div className="row gap-8" style={{ minWidth: 0 }}>
                            <span
                              style={{
                                width: 24, height: 24, borderRadius: 7, background: 'var(--bg-subtle)',
                                display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 700,
                                color: 'var(--text-secondary)', flexShrink: 0,
                              }}
                            >
                              {idx + 1}
                            </span>
                            <div style={{ minWidth: 0 }}>
                              <div className="strong clamp" style={{ fontSize: 12.5 }}>{p.name || p.code}</div>
                              <div className="xsmall muted">{p.code} · {fmtNumber(p.quantity, 2)} unidades</div>
                            </div>
                          </div>
                          <span className="value">{money(p.total)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardBody>
              </Card>

              <Card>
                <CardHeader title="Actividad reciente" subtitle="Movimientos últimos registrados" />
                <CardBody>
                  {data.activity.length === 0 ? (
                    <div className="small muted center" style={{ padding: '18px 0' }}>Sin actividad reciente.</div>
                  ) : (
                    <div className="col" style={{ gap: 0 }}>
                      {data.activity.slice(0, 6).map((a, i) => (
                        <div
                          key={`${a.kind}-${a.entityId || i}`}
                          className="row between"
                          style={{ padding: '9px 0', borderBottom: i < Math.min(data.activity.length, 6) - 1 ? '1px solid var(--border)' : 'none', gap: 10 }}
                        >
                          <div className="row gap-8" style={{ minWidth: 0 }}>
                            <span
                              className="stat-icon"
                              style={{
                                width: 28, height: 28, borderRadius: 8, flexShrink: 0,
                                background: a.kind === 'invoice_sale' ? 'var(--success-soft)' : a.kind === 'invoice_purchase' ? 'var(--warning-soft)' : 'var(--purple-soft)',
                                color: a.kind === 'invoice_sale' ? 'var(--success)' : a.kind === 'invoice_purchase' ? 'var(--warning)' : 'var(--purple)',
                              }}
                            >
                              {a.kind === 'invoice_sale' ? <TrendingUp size={14} /> : a.kind === 'invoice_purchase' ? <TrendingDown size={14} /> : <Receipt size={14} />}
                            </span>
                            <div style={{ minWidth: 0 }}>
                              <div className="strong clamp" style={{ fontSize: 12.5 }}>{a.label}</div>
                              <div className="xsmall muted">{formatDate(a.date)}</div>
                            </div>
                          </div>
                          <span className="strong num" style={{ fontSize: 12.5 }}>{money(a.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardBody>
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}
