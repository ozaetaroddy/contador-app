import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import {
  ArrowLeft, Ban, CheckCircle2, Download, Edit3, FileCode2, FileText, Printer,
  RefreshCw, Send, Trash2, Wallet, X, AlertTriangle, Link2,
} from 'lucide-react';
import api, { errorMessage, downloadFile, openFile } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmModal, EmptyState, Field,
  Input, Modal, PageHeader, Select, Spinner, Textarea,
} from '../components/ui';
import {
  CreatorFooter, InfoGrid, SriMessages,
} from '../components/shared';
import {
  PAYMENT_METHODS, formatDate, formatDateTime, invoiceStatus, money,
  paymentMethodLabel, plural, sriStatus, number as fmtNumber, taxTypeLabel,
} from '../lib/format';

export default function InvoiceDetail({ type = 'sale' }) {
  const isPurchase = type === 'purchase';
  const { id } = useParams();
  const navigate = useNavigate();
  const { activeCompany, canWrite, canManage } = useCompany();
  const toast = useToast();

  const [invoice, setInvoice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentForm, setPaymentForm] = useState({ amount: '', method: 'transfer', reference: '', notes: '' });
  const [paymentError, setPaymentError] = useState('');
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`/invoices/${id}`);
      setInvoice(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const pending = useMemo(
    () => Math.max(0, Number(invoice?.total || 0) - Number(invoice?.paidAmount || 0)),
    [invoice]
  );
  const base = isPurchase ? '/compras' : '/facturas';
  const canEdit = !isPurchase
    ? ['draft', 'returned'].includes(invoice?.status) && !['authorized', 'sent'].includes(invoice?.sriStatus)
    : ['draft', 'returned'].includes(invoice?.status) && !['authorized', 'sent'].includes(invoice?.sriStatus);
  const isCancelled = invoice?.status === 'cancelled' || invoice?.sriStatus === 'cancelled';
  const isAuthorized = invoice?.sriStatus === 'authorized';
  const isSent = invoice?.sriStatus === 'sent';
  const canEmit = !isPurchase && ['pending', 'error', 'returned'].includes(invoice?.sriStatus) && !isCancelled;
  const canCheckSRI = !isPurchase && ['sent', 'authorized', 'returned', 'error'].includes(invoice?.sriStatus);
  const canCancel = canManage && !isCancelled && !isAuthorized && !isSent;
  const canDelete = canManage && !isCancelled && !isAuthorized && !isSent;

  const runAction = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy('');
    }
  };

  const emitToSri = () => runAction('emit', async () => {
    try {
      const { data } = await api.post(`/facturas/${id}/emit`);
      if (data?.estado === 'AUTORIZADO' || data?.sriStatus === 'authorized') {
        toast.success(`Factura autorizada por el SRI. Autorización: ${data.numeroAutorizacion || '—'}`);
      } else if (['DEVUELTO', 'DEVUELTA'].includes(data?.estado) || data?.sriStatus === 'returned') {
        toast.error('El SRI devolvió la factura. Revisa los mensajes de error.');
      } else {
        toast.info(`Factura enviada al SRI. Estado: ${sriStatus(data?.sriStatus || 'sent').label}`);
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      await load();
    }
  });

  const checkSri = () => runAction('check', async () => {
    try {
      const { data } = await api.get(`/facturas/${id}/check-sri`);
      if (data?.isAuthorized || data?.sriStatus === 'authorized') {
        toast.success('El SRI confirma que la factura está autorizada.');
      } else if (data?.sriStatus === 'returned') {
        toast.error('El SRI devolvió la factura. Revisa los mensajes.');
      } else {
        toast.info(`Estado actual en el SRI: ${sriStatus(data?.sriStatus || 'pending').label}`);
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });

  const downloadRide = () => runAction('ride', async () => {
    const res = await downloadFile(`/invoices/${id}/ride`, { fallbackName: `RIDE-${invoice?.number || id}.pdf` });
    if (res.error) toast.error(errorMessage(res.error));
    else toast.success('RIDE descargado.');
  });

  const previewRide = () => runAction('preview', async () => {
    const res = await openFile(`/invoices/${id}/ride`, { params: { inline: 'true' }, fallbackName: `RIDE-${invoice?.number || id}.pdf` });
    if (res.error) toast.error(errorMessage(res.error));
  });

  const downloadXml = () => runAction('xml', async () => {
    const res = await downloadFile(`/facturas/${id}/xml`, { fallbackName: `${invoice?.number || 'factura'}.xml` });
    if (res.error) toast.error(errorMessage(res.error));
    else toast.success('XML descargado.');
  });

  const openPayment = () => {
    setPaymentForm({ amount: pending > 0 ? pending.toFixed(2) : '', method: 'transfer', reference: '', notes: '' });
    setPaymentError('');
    setPaymentOpen(true);
  };

  const submitPayment = async (e) => {
    e.preventDefault();
    setPaymentError('');
    const amount = Number(paymentForm.amount);
    if (!amount || amount <= 0) {
      setPaymentError('Ingresa un monto mayor a cero.');
      return;
    }
    if (amount > pending + 0.01) {
      setPaymentError(`El monto no puede exceder el saldo pendiente (${money(pending)}).`);
      return;
    }
    setBusy('payment');
    try {
      await api.post(`/invoices/${id}/payments`, {
        amount,
        method: paymentForm.method,
        reference: paymentForm.reference.trim() || undefined,
        notes: paymentForm.notes.trim() || undefined,
      });
      toast.success('Pago registrado correctamente.');
      setPaymentOpen(false);
      await load();
    } catch (err) {
      setPaymentError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const doCancel = () => runAction('cancel', async () => {
    try {
      await api.post(`/invoices/${id}/cancel`);
      toast.success('Factura cancelada. Se revirtieron stock y asiento contable.');
      setConfirm(null);
      navigate(base, { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  const doDelete = () => runAction('delete', async () => {
    try {
      await api.delete(`/invoices/${id}`);
      toast.success('Factura eliminada correctamente.');
      setConfirm(null);
      navigate(base, { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  if (loading) {
    return (
      <>
        <PageHeader title="Detalle de factura" onBack={() => navigate(base)} backLabel="Volver" />
        <div className="loading-inline"><Spinner /> Cargando comprobante…</div>
      </>
    );
  }

  if (error || !invoice) {
    return (
      <>
        <PageHeader title="Detalle de factura" onBack={() => navigate(base)} backLabel="Volver" />
        <Alert tone="danger" title="No se pudo cargar la factura">{error || 'Comprobante no encontrado.'}</Alert>
      </>
    );
  }

  const st = invoiceStatus(invoice.status);
  const sri = sriStatus(invoice.sriStatus);
  const buyer = invoice.buyerSnapshot || {};
  const emitDate = invoice.date;

  return (
    <>
      <PageHeader
        title={`Factura ${invoice.number || ''}`}
        subtitle={`${isPurchase ? 'Factura de compra' : 'Factura de venta'} · ${formatDate(emitDate)} · ${invoice.contact?.name || buyer.name || 'Sin contacto'}`}
        onBack={() => navigate(base)}
        backLabel={isPurchase ? 'Volver a compras' : 'Volver a facturas'}
        actions={
          <>
            {canWrite && canEdit && (
              <Button variant="secondary" icon={Edit3} onClick={() => navigate(`${base}/${id}/editar`)}>
                Editar
              </Button>
            )}
            {!isPurchase && (
              <>
                <Button variant="secondary" icon={Printer} onClick={previewRide} loading={busy === 'preview'}>
                  Vista RIDE
                </Button>
                <Button variant="secondary" icon={Download} onClick={downloadRide} loading={busy === 'ride'}>
                  PDF
                </Button>
                {(invoice.numeroAutorizacion || isAuthorized || isSent || invoice.claveAcceso) && (
                  <Button variant="secondary" icon={FileCode2} onClick={downloadXml} loading={busy === 'xml'}>
                    XML
                  </Button>
                )}
                {canCheckSRI && (
                  <Button variant="secondary" icon={RefreshCw} onClick={checkSri} loading={busy === 'check'}>
                    Consultar SRI
                  </Button>
                )}
                {canWrite && canEmit && (
                  <Button variant="primary" icon={Send} onClick={emitToSri} loading={busy === 'emit'}>
                    Emitir al SRI
                  </Button>
                )}
              </>
            )}
            {canWrite && pending > 0.01 && !isCancelled && (
              <Button variant="success" icon={Wallet} onClick={openPayment}>
                Registrar pago
              </Button>
            )}
          </>
        }
      />

      {isCancelled && (
        <Alert tone="warning" title="Comprobante anulado" style={{ marginBottom: 14 }}>
          Esta factura fue cancelada. No se puede emitir, modificar ni registrar pagos.
        </Alert>
      )}

      <div className="row gap-8 mb-16" style={{ flexWrap: 'wrap' }}>
        <Badge tone={st.tone}>{st.label}</Badge>
        {!isPurchase && <Badge tone={sri.tone}>{`SRI: ${sri.label}`}</Badge>}
        {pending > 0.01 && !isCancelled && <Badge tone="warning">{`Saldo pendiente: ${money(pending)}`}</Badge>}
        {invoice.rentRetention > 0 && <Badge tone="info">{`Retención renta: ${money(invoice.rentRetention)}`}</Badge>}
        {invoice.ivaRetention > 0 && <Badge tone="info">{`Retención IVA: ${money(invoice.ivaRetention)}`}</Badge>}
        {invoice.accountingEntry && <Badge tone="success">Asiento contable generado</Badge>}
        {!isPurchase && (invoice.contact?.email || buyer.email) ? (
          invoice.emailSentAt
            ? <Badge tone="success">{`Correo de agradecimiento enviado: ${formatDateTime(invoice.emailSentAt)}`}</Badge>
            : <Badge tone="neutral">Correo de agradecimiento pendiente de envío</Badge>
        ) : null}
      </div>

      <div className="dashboard-grid">
        <div className="col gap-16">
          <Card>
            <CardHeader title="Datos del comprobante" subtitle="Información fiscal y del tercero" />
            <CardBody>
              <InfoGrid
                items={[
                  { label: 'Número', value: <span className="mono">{invoice.number}</span> },
                  ...(isPurchase
                    ? [
                        {
                          label: 'N° factura manual',
                          value: invoice.manualInvoiceNumber
                            ? <span className="mono">{invoice.manualInvoiceNumber}</span>
                            : '—',
                        },
                        {
                          label: 'N° de autorización',
                          value: (invoice.numeroAutorizacion || invoice.claveAcceso)
                            ? (
                              <span className="mono xsmall" style={{ wordBreak: 'break-all' }}>
                                {invoice.numeroAutorizacion || invoice.claveAcceso}
                              </span>
                            )
                            : '—',
                        },
                      ]
                    : []),
                  { label: 'Fecha de emisión', value: formatDate(invoice.date) },
                  { label: 'Vencimiento', value: formatDate(invoice.dueDate) },
                  { label: 'Forma de pago', value: paymentMethodLabel(invoice.paymentMethod) },
                  { label: 'Días de crédito', value: plural(invoice.paymentTerms, 'día', 'días') },
                  { label: 'Moneda', value: invoice.currency || 'USD' },
                  {
                    label: isPurchase ? 'Proveedor' : 'Cliente',
                    value: invoice.contact?.name || buyer.name || '—',
                  },
                  {
                    label: 'Identificación',
                    value: `${buyer.taxId || invoice.contact?.taxId || '—'} ${buyer.taxType || invoice.contact?.taxType ? `(${taxTypeLabel(buyer.taxType || invoice.contact?.taxType)})` : ''}`,
                  },
                  { label: 'Correo', value: buyer.email || invoice.contact?.email || '—' },
                  { label: 'Dirección', value: buyer.address || invoice.contact?.address || '—' },
                  { label: 'Fecha de entrega', value: formatDate(invoice.deliveryDate) },
                  { label: 'Dirección de envío', value: invoice.shippingAddress || '—' },
                  { label: 'Cod. sustento ATS', value: invoice.codSustento || '01' },
                  { label: 'Tipo comprobante ATS', value: invoice.tipoComprobante || '01' },
                  { label: 'Creado', value: formatDateTime(invoice.createdAt) },
                  { label: 'Actualizado', value: formatDateTime(invoice.updatedAt) },
                ]}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Detalle de ítems" subtitle={`${plural((invoice.items || []).length, 'línea', 'líneas')} del comprobante`} />
            <CardBody flush>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Descripción</th>
                      <th>Cantidad</th>
                      <th>Unidad</th>
                      <th className="num">Precio</th>
                      <th className="num">Desc.</th>
                      <th className="num">IVA</th>
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(invoice.items || []).map((it, i) => {
                      const base = Math.max(0, Number(it.quantity) * Number(it.unitPrice) - Number(it.discount || 0));
                      const total = base * (1 + Number(it.taxRate || 0) / 100);
                      return (
                        <tr key={i}>
                          <td className="mono small">{it.productCode || '—'}</td>
                          <td>{it.description}</td>
                          <td>{fmtNumber(it.quantity, 4)}</td>
                          <td>{it.unit || 'Unidad'}</td>
                          <td className="num">{money(it.unitPrice)}</td>
                          <td className="num">{money(it.discount || 0)}</td>
                          <td className="num">{fmtNumber(it.taxRate || 0, 0)}%</td>
                          <td className="num strong">{money(total)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>

          {!isPurchase && (invoice.sriMessages?.length > 0 || invoice.claveAcceso) && (
            <Card>
              <CardHeader title="Información del SRI" subtitle="Clave de acceso, autorización y mensajes recibidos" />
              <CardBody>
                <InfoGrid
                  items={[
                    { label: 'Clave de acceso', value: <span className="mono xsmall" style={{ wordBreak: 'break-all' }}>{invoice.claveAcceso || '—'}</span> },
                    { label: 'N° de autorización', value: <span className="mono small">{invoice.numeroAutorizacion || '—'}</span> },
                    { label: 'Enviada al SRI', value: formatDateTime(invoice.sentToSRIAt) },
                    { label: 'Autorizada el', value: formatDateTime(invoice.authorizedAt) },
                    { label: 'Última consulta', value: formatDateTime(invoice.sriLastCheckedAt) },
                    { label: 'Correo de agradecimiento', value: invoice.emailSentAt ? formatDateTime(invoice.emailSentAt) : 'No enviado' },
                  ]}
                />
                {invoice.sriMessages?.length > 0 && (
                  <div className="mt-12">
                    <div className="small strong mb-8">Mensajes del SRI</div>
                    <SriMessages messages={invoice.sriMessages} />
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          {(invoice.notes || invoice.internalNotes) && (
            <Card>
              <CardHeader title="Notas" />
              <CardBody>
                {invoice.notes && (
                  <div className="mb-12">
                    <div className="xsmall strong muted mb-4">Notas para el cliente</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{invoice.notes}</div>
                  </div>
                )}
                {invoice.internalNotes && (
                  <div>
                    <div className="xsmall strong muted mb-4">Notas internas</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{invoice.internalNotes}</div>
                  </div>
                )}
              </CardBody>
            </Card>
          )}
        </div>

        <div className="col gap-16">
          <Card>
            <CardHeader title="Resumen de valores" />
            <CardBody>
              <div className="summary-box">
                <div className="summary-row">
                  <span>Subtotal</span>
                  <strong>{money(invoice.subtotal)}</strong>
                </div>
                <div className="summary-row">
                  <span>Descuento</span>
                  <strong>{money(invoice.discountTotal || 0)}</strong>
                </div>
                <div className="summary-row">
                  <span>IVA</span>
                  <strong>{money(invoice.taxTotal)}</strong>
                </div>
                <div className="summary-row total">
                  <span>Total</span>
                  <strong>{money(invoice.total)}</strong>
                </div>
                <div className="summary-row">
                  <span>Pagado</span>
                  <strong style={{ color: 'var(--success)' }}>{money(invoice.paidAmount || 0)}</strong>
                </div>
                <div className="summary-row">
                  <span>Saldo pendiente</span>
                  <strong style={{ color: pending > 0.01 ? 'var(--warning)' : 'var(--success)' }}>{money(pending)}</strong>
                </div>
              </div>
              {canWrite && pending > 0.01 && !isCancelled && (
                <Button variant="primary" icon={Wallet} onClick={openPayment} style={{ width: '100%', marginTop: 14 }}>
                  Registrar pago
                </Button>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Historial de pagos" subtitle={plural((invoice.paymentHistory || []).length, 'pago registrado', 'pagos registrados')} />
            <CardBody>
              {!invoice.paymentHistory?.length ? (
                <div className="small muted center" style={{ padding: '12px 0' }}>
                  Sin pagos registrados todavía.
                </div>
              ) : (
                <div className="kv-list">
                  {invoice.paymentHistory.map((p, i) => (
                    <div className="kv-row" key={p._id || i}>
                      <span className="label">
                        <span className="strong" style={{ color: 'var(--text)' }}>{money(p.amount)}</span>
                        <span className="sub" style={{ display: 'block' }}>
                          {formatDate(p.date)} · {paymentMethodLabel(p.method)}
                          {p.reference ? ` · Ref. ${p.reference}` : ''}
                        </span>
                        {p.notes && <span className="sub" style={{ display: 'block' }}>{p.notes}</span>}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Documentos relacionados" />
            <CardBody>
              <div className="col gap-8">
                <button type="button" className="btn btn-secondary" onClick={() => navigate(`/notas-credito/nueva?factura=${invoice._id}`)} disabled={isCancelled || isPurchase}>
                  <FileText size={15} /> Crear nota de crédito
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => navigate(`/notas-debito/nueva?factura=${invoice._id}`)} disabled={isCancelled || isPurchase}>
                  <FileText size={15} /> Crear nota de débito
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => navigate(`/guias-remision/nueva?factura=${invoice._id}`)} disabled={isCancelled}>
                  <Link2 size={15} /> Crear guía de remisión
                </button>
                {isPurchase && (
                  <button type="button" className="btn btn-secondary" onClick={() => navigate(`/retenciones/nueva?factura=${invoice._id}`)}>
                    <FileText size={15} /> Registrar retención
                  </button>
                )}
              </div>
              {invoice.creditNotes?.length > 0 && (
                <div className="small muted mt-12">Notas de crédito vinculadas: {invoice.creditNotes.length}</div>
              )}
              {invoice.debitNotes?.length > 0 && (
                <div className="small muted mt-4">Notas de débito vinculadas: {invoice.debitNotes.length}</div>
              )}
              {invoice.remissionGuides?.length > 0 && (
                <div className="small muted mt-4">Guías de remisión vinculadas: {invoice.remissionGuides.length}</div>
              )}
            </CardBody>
          </Card>

          {(canCancel || canDelete) && (
            <Card>
              <CardHeader title="Acciones administrativas" subtitle="Operaciones irreversibles" />
              <CardBody>
                <div className="col gap-8">
                  {canCancel && (
                    <Button variant="danger-soft" icon={Ban} onClick={() => setConfirm('cancel')}>
                      Cancelar factura
                    </Button>
                  )}
                  {canDelete && (
                    <Button variant="danger-soft" icon={Trash2} onClick={() => setConfirm('delete')}>
                      Eliminar factura
                    </Button>
                  )}
                </div>
                <div className="xsmall muted mt-8">
                  Cancelar revierte stock y asiento contable. Eliminar quita el comprobante de la lista.
                </div>
              </CardBody>
            </Card>
          )}
        </div>
      </div>

      <CreatorFooter />

      <Modal
        open={paymentOpen}
        onClose={busy === 'payment' ? undefined : () => setPaymentOpen(false)}
        title="Registrar pago"
        subtitle={`Factura ${invoice.number} · Saldo pendiente ${money(pending)}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPaymentOpen(false)} disabled={busy === 'payment'}>Cancelar</Button>
            <Button variant="success" type="submit" form="payment-form" loading={busy === 'payment'}>Registrar pago</Button>
          </>
        }
      >
        <form id="payment-form" onSubmit={submitPayment} noValidate>
          {paymentError && <Alert tone="danger" style={{ marginBottom: 12 }}>{paymentError}</Alert>}
          <Field label="Monto" required hint="Cantidad pagada. Puede ser parcial; no puede superar el saldo pendiente.">
            <Input
              type="number"
              min="0.01"
              step="0.01"
              value={paymentForm.amount}
              onChange={(e) => setPaymentForm((p) => ({ ...p, amount: e.target.value }))}
            />
          </Field>
          <Field label="Método de pago" hint="Medio por el cual ingresó el dinero.">
            <Select value={paymentForm.method} onChange={(e) => setPaymentForm((p) => ({ ...p, method: e.target.value }))}>
              {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </Field>
          <Field label="Referencia" optional hint="N° de transferencia, cheque, comprobante bancario o recibo.">
            <Input value={paymentForm.reference} onChange={(e) => setPaymentForm((p) => ({ ...p, reference: e.target.value }))} maxLength={100} />
          </Field>
          <Field label="Notas" optional hint="Observación interna sobre este pago.">
            <Textarea value={paymentForm.notes} onChange={(e) => setPaymentForm((p) => ({ ...p, notes: e.target.value }))} rows={2} maxLength={500} />
          </Field>
        </form>
      </Modal>

      <ConfirmModal
        open={confirm === 'cancel'}
        onClose={() => setConfirm(null)}
        onConfirm={doCancel}
        title="¿Cancelar esta factura?"
        message="Se marcará como anulada, se revertirá el stock y se reversará el asiento contable. Esta acción no se puede deshacer."
        confirmLabel="Sí, cancelar factura"
        loading={busy === 'cancel'}
      />
      <ConfirmModal
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={doDelete}
        title="¿Eliminar esta factura?"
        message="La factura se eliminará y se revertirán stock y asiento contable. No se puede eliminar si fue enviada o autorizada por el SRI."
        confirmLabel="Sí, eliminar"
        loading={busy === 'delete'}
      />
    </>
  );
}
