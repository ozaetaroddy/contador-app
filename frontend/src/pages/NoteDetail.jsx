import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import {
  Ban, Download, Edit3, FileCode2, FileText, Printer, RefreshCw, Send, Trash2,
} from 'lucide-react';
import api, { errorMessage, downloadFile, openFile } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmModal, PageHeader, Spinner,
} from '../components/ui';
import { CreatorFooter, InfoGrid, SriMessages } from '../components/shared';
import {
  CREDIT_NOTE_REASONS, DEBIT_NOTE_REASONS, formatDate, formatDateTime, money,
  number as fmtNumber, plural, sriStatus,
} from '../lib/format';

export default function NoteDetail({ kind = 'credit' }) {
  const isCredit = kind === 'credit';
  const endpoint = isCredit ? '/credit-notes' : '/debit-notes';
  const base = isCredit ? '/notas-credito' : '/notas-debito';
  const label = isCredit ? 'Nota de crédito' : 'Nota de débito';
  const reasons = isCredit ? CREDIT_NOTE_REASONS : DEBIT_NOTE_REASONS;
  const { id } = useParams();
  const navigate = useNavigate();
  const { canWrite, canManage } = useCompany();
  const toast = useToast();

  const [note, setNote] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`${endpoint}/${id}`);
      setNote(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [endpoint, id]);

  useEffect(() => { load(); }, [load]);

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } finally { setBusy(''); }
  };

  const emitToSri = () => run('emit', async () => {
    try {
      const { data } = await api.post(`${endpoint}/${id}/emit`);
      if (data?.estado === 'AUTORIZADO' || data?.sriStatus === 'authorized') {
        toast.success(`${label} autorizada por el SRI.`);
      } else if (['DEVUELTO', 'DEVUELTA'].includes(data?.estado) || data?.sriStatus === 'returned') {
        toast.error('El SRI devolvió el documento. Revisa los mensajes.');
      } else {
        toast.info(`Documento enviado al SRI. Estado: ${sriStatus(data?.sriStatus || 'sent').label}`);
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      await load();
    }
  });

  const checkSri = () => run('check', async () => {
    try {
      const { data } = await api.get(`${endpoint}/${id}/check-sri`);
      if (data?.isAuthorized || data?.sriStatus === 'authorized') {
        toast.success('El SRI confirma que el documento está autorizado.');
      } else if (data?.sriStatus === 'returned') {
        toast.error('El SRI devolvió el documento.');
      } else {
        toast.info(`Estado actual en el SRI: ${sriStatus(data?.sriStatus || 'pending').label}`);
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });

  const downloadRide = () => run('ride', async () => {
    const res = await downloadFile(`${endpoint}/${id}/ride`, { fallbackName: `RIDE-${note?.number || id}.pdf` });
    if (res.error) toast.error(errorMessage(res.error));
    else toast.success('RIDE descargado.');
  });

  const previewRide = () => run('preview', async () => {
    const res = await openFile(`${endpoint}/${id}/ride`, { params: { inline: 'true' }, fallbackName: `RIDE-${note?.number || id}.pdf` });
    if (res.error) toast.error(errorMessage(res.error));
  });

  const downloadXml = () => run('xml', async () => {
    const res = await downloadFile(`${endpoint}/${id}/xml`, { fallbackName: `${note?.number || 'nota'}.xml` });
    if (res.error) toast.error(errorMessage(res.error));
    else toast.success('XML descargado.');
  });

  const doCancel = () => run('cancel', async () => {
    try {
      await api.post(`${endpoint}/${id}/cancel`);
      toast.success(`${label} anulada.`);
      setConfirm(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  const doDelete = () => run('delete', async () => {
    try {
      await api.delete(`${endpoint}/${id}`);
      toast.success(`${label} eliminada.`);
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
        <PageHeader title={label} onBack={() => navigate(base)} backLabel="Volver" />
        <div className="loading-inline"><Spinner /> Cargando documento…</div>
      </>
    );
  }

  if (error || !note) {
    return (
      <>
        <PageHeader title={label} onBack={() => navigate(base)} backLabel="Volver" />
        <Alert tone="danger" title="No se pudo cargar el documento">{error || 'Documento no encontrado.'}</Alert>
      </>
    );
  }

  const sri = sriStatus(note.sriStatus);
  const isCancelled = note.sriStatus === 'cancelled';
  const isAuthorized = note.sriStatus === 'authorized';
  const isSent = note.sriStatus === 'sent';
  const canEmit = canWrite && ['pending', 'error', 'returned'].includes(note.sriStatus) && !isCancelled;
  const canCheck = ['sent', 'authorized', 'returned', 'error'].includes(note.sriStatus);
  const canEdit = !isCredit && canWrite && ['pending', 'error', 'returned'].includes(note.sriStatus);
  const canCancel = canWrite && !isAuthorized && !isSent && !isCancelled;
  const canDelete = canManage && !isAuthorized && !isSent;
  const contact = note.contact || note.buyerSnapshot || {};
  const reasonLabel = reasons.find((r) => r.value === note.reason)?.label || note.motivoSRI || note.reason;

  return (
    <>
      <PageHeader
        title={`${label} ${note.number || ''}`}
        subtitle={`${formatDate(note.date)} · Factura ${note.invoice?.number || note.invoiceNumber || '—'} · ${contact.name || '—'}`}
        onBack={() => navigate(base)}
        backLabel={`Volver a ${isCredit ? 'notas de crédito' : 'notas de débito'}`}
        actions={
          <>
            {canEdit && (
              <Button variant="secondary" icon={Edit3} onClick={() => navigate(`${base}/${id}/editar`)}>
                Editar
              </Button>
            )}
            <Button variant="secondary" icon={Printer} onClick={previewRide} loading={busy === 'preview'}>
              Vista RIDE
            </Button>
            <Button variant="secondary" icon={Download} onClick={downloadRide} loading={busy === 'ride'}>
              PDF
            </Button>
            {(note.xmlFirmado || note.claveAcceso || isAuthorized) && (
              <Button variant="secondary" icon={FileCode2} onClick={downloadXml} loading={busy === 'xml'}>
                XML
              </Button>
            )}
            {canCheck && (
              <Button variant="secondary" icon={RefreshCw} onClick={checkSri} loading={busy === 'check'}>
                Consultar SRI
              </Button>
            )}
            {canEmit && (
              <Button variant="primary" icon={Send} onClick={emitToSri} loading={busy === 'emit'}>
                Emitir al SRI
              </Button>
            )}
          </>
        }
      />

      {isCancelled && (
        <Alert tone="warning" title="Documento anulado" style={{ marginBottom: 14 }}>
          Este documento fue anulado y no puede emitirse al SRI.
        </Alert>
      )}

      <div className="row gap-8 mb-16" style={{ flexWrap: 'wrap' }}>
        <Badge tone={sri.tone}>{`SRI: ${sri.label}`}</Badge>
        {isAuthorized && <Badge tone="success">Autorizado</Badge>}
        {note.accountingEntry && <Badge tone="success">Asiento contable generado</Badge>}
        {note.affectedInvoice && <Badge tone="info">Factura afectada: {note.affectedInvoice?.number || note.invoiceNumber}</Badge>}
      </div>

      <div className="dashboard-grid">
        <div className="col gap-16">
          <Card>
            <CardHeader title="Datos del documento" subtitle="Información fiscal y referencia a la factura original" />
            <CardBody>
              <InfoGrid
                items={[
                  { label: 'Número', value: <span className="mono">{note.number}</span> },
                  { label: 'Fecha de emisión', value: formatDate(note.date) },
                  { label: isCredit ? 'Cliente' : 'Proveedor / Cliente', value: contact.name || '—' },
                  { label: 'Identificación', value: `${contact.taxId || '—'}` },
                  { label: 'Factura original', value: <span className="mono">{note.invoice?.number || note.invoiceNumber || '—'}</span> },
                  { label: 'Fecha factura', value: formatDate(note.invoice?.date || note.invoiceDate) },
                  { label: 'Motivo', value: reasonLabel || '—' },
                  { label: 'Detalle del motivo', value: note.reasonDetail || note.motivoSRI || '—' },
                  { label: 'Creado', value: formatDateTime(note.createdAt) },
                  { label: 'Actualizado', value: formatDateTime(note.updatedAt) },
                ]}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Ítems" subtitle={plural((note.items || []).length, 'línea', 'líneas')} />
            <CardBody flush>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Descripción</th>
                      <th>Cantidad</th>
                      <th className="num">Precio</th>
                      <th className="num">Desc.</th>
                      <th className="num">IVA</th>
                      <th className="num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(note.items || []).map((it, i) => {
                      const baseVal = Math.max(0, Number(it.quantity) * Number(it.unitPrice) - Number(it.discount || 0));
                      const total = baseVal * (1 + Number(it.taxRate || 0) / 100);
                      return (
                        <tr key={i}>
                          <td className="mono small">{it.productCode || '—'}</td>
                          <td>{it.description}</td>
                          <td>{fmtNumber(it.quantity, 4)}</td>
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

          {(note.sriMessages?.length > 0 || note.claveAcceso) && (
            <Card>
              <CardHeader title="Información del SRI" subtitle="Clave de acceso, autorización y mensajes" />
              <CardBody>
                <InfoGrid
                  items={[
                    { label: 'Clave de acceso', value: <span className="mono xsmall" style={{ wordBreak: 'break-all' }}>{note.claveAcceso || '—'}</span> },
                    { label: 'N° de autorización', value: <span className="mono small">{note.numeroAutorizacion || '—'}</span> },
                    { label: 'Enviada al SRI', value: formatDateTime(note.sentToSRIAt) },
                    { label: 'Autorizada el', value: formatDateTime(note.authorizedAt) },
                  ]}
                />
                {note.sriMessages?.length > 0 && (
                  <div className="mt-12">
                    <div className="small strong mb-8">Mensajes del SRI</div>
                    <SriMessages messages={note.sriMessages} />
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          {note.notes && (
            <Card>
              <CardHeader title="Notas" />
              <CardBody>
                <div style={{ whiteSpace: 'pre-wrap' }}>{note.notes}</div>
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
                  <strong>{money(note.subtotal)}</strong>
                </div>
                <div className="summary-row">
                  <span>Descuento</span>
                  <strong>{money(note.discountTotal || 0)}</strong>
                </div>
                <div className="summary-row">
                  <span>IVA</span>
                  <strong>{money(note.taxTotal)}</strong>
                </div>
                <div className="summary-row total">
                  <span>Total {isCredit ? 'acreditado' : 'debitado'}</span>
                  <strong>{money(note.total)}</strong>
                </div>
              </div>
              {isCredit && note.restoreStockRequested && (
                <div className="xsmall muted mt-12">
                  Esta nota solicita restaurar el stock de los productos al ser autorizada por el SRI.
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Documentos relacionados" />
            <CardBody>
              <div className="col gap-8">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => navigate(`${note.invoice?._id ? `/facturas/${note.invoice._id}` : '/facturas'}`)}
                >
                  <FileText size={15} /> Ver factura original
                </button>
              </div>
            </CardBody>
          </Card>

          {(canCancel || canDelete) && (
            <Card>
              <CardHeader title="Acciones administrativas" subtitle="Operaciones irreversibles" />
              <CardBody>
                <div className="col gap-8">
                  {canCancel && (
                    <Button variant="danger-soft" icon={Ban} onClick={() => setConfirm('cancel')}>
                      Anular documento
                    </Button>
                  )}
                  {canDelete && (
                    <Button variant="danger-soft" icon={Trash2} onClick={() => setConfirm('delete')}>
                      Eliminar documento
                    </Button>
                  )}
                </div>
                <div className="xsmall muted mt-8">
                  No se puede anular ni eliminar un documento autorizado o enviado al SRI.
                </div>
              </CardBody>
            </Card>
          )}
        </div>
      </div>

      <CreatorFooter />

      <ConfirmModal
        open={confirm === 'cancel'}
        onClose={() => setConfirm(null)}
        onConfirm={doCancel}
        title={`¿Anular esta ${label.toLowerCase()}?`}
        message="El documento quedará anulado y no podrá emitirse al SRI. Esta acción no se puede deshacer."
        confirmLabel="Sí, anular"
        loading={busy === 'cancel'}
      />
      <ConfirmModal
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={doDelete}
        title={`¿Eliminar esta ${label.toLowerCase()}?`}
        message="El documento se eliminará definitivamente. No se puede eliminar si fue enviada o autorizada por el SRI."
        confirmLabel="Sí, eliminar"
        loading={busy === 'delete'}
      />
    </>
  );
}
