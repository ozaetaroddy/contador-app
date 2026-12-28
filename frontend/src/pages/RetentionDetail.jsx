import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import {
  Ban, Download, Edit3, FileCode2, RefreshCw, Send, Trash2,
} from 'lucide-react';
import api, { errorMessage, downloadFile } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmModal, PageHeader, Spinner,
} from '../components/ui';
import { CreatorFooter, InfoGrid, SriMessages } from '../components/shared';
import {
  IVA_RETENTION_OPTIONS, RENT_RETENTION_OPTIONS, SUSTENTO_TYPES, formatDate,
  formatDateTime, money, plural, sriStatus, taxTypeLabel,
} from '../lib/format';

export default function RetentionDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { canWrite, canManage } = useCompany();
  const toast = useToast();

  const [retention, setRetention] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`/retentions/${id}`);
      setRetention(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } finally { setBusy(''); }
  };

  const emitToSri = () => run('emit', async () => {
    try {
      const { data } = await api.post(`/facturas/retencion/${id}`);
      if (data?.estado === 'AUTORIZADO' || data?.sriStatus === 'authorized') {
        toast.success('Retención autorizada por el SRI.');
      } else if (['DEVUELTO', 'DEVUELTA'].includes(data?.estado) || data?.sriStatus === 'returned') {
        toast.error('El SRI devolvió la retención. Revisa los mensajes.');
      } else {
        toast.info(`Retención enviada al SRI. Estado: ${sriStatus(data?.sriStatus || 'sent').label}`);
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      await load();
    }
  });

  const checkSri = () => run('check', async () => {
    try {
      const { data } = await api.get(`/facturas/retencion/${id}/check-sri`);
      if (data?.isAuthorized || data?.sriStatus === 'authorized') {
        toast.success('El SRI confirma que la retención está autorizada.');
      } else if (data?.sriStatus === 'returned') {
        toast.error('El SRI devolvió la retención.');
      } else {
        toast.info(`Estado actual en el SRI: ${sriStatus(data?.sriStatus || 'pending').label}`);
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });

  const downloadXml = () => run('xml', async () => {
    const res = await downloadFile(`/facturas/retencion/${id}/xml`, { fallbackName: `${retention?.number || 'retencion'}.xml` });
    if (res.error) toast.error(errorMessage(res.error));
    else toast.success('XML descargado.');
  });

  const doCancel = () => run('cancel', async () => {
    try {
      await api.post(`/retentions/${id}/cancel`);
      toast.success('Retención anulada.');
      setConfirm(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  const doDelete = () => run('delete', async () => {
    try {
      await api.delete(`/retentions/${id}`);
      toast.success('Retención eliminada.');
      setConfirm(null);
      navigate('/retenciones', { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  if (loading) {
    return (
      <>
        <PageHeader title="Retención" onBack={() => navigate('/retenciones')} backLabel="Volver" />
        <div className="loading-inline"><Spinner /> Cargando retención…</div>
      </>
    );
  }

  if (error || !retention) {
    return (
      <>
        <PageHeader title="Retención" onBack={() => navigate('/retenciones')} backLabel="Volver" />
        <Alert tone="danger" title="No se pudo cargar la retención">{error || 'Retención no encontrada.'}</Alert>
      </>
    );
  }

  const sri = sriStatus(retention.sriStatus);
  const isCancelled = retention.sriStatus === 'cancelled';
  const isAuthorized = retention.sriStatus === 'authorized';
  const isSent = retention.sriStatus === 'sent';
  const canEdit = canWrite && ['pending', 'returned', 'error'].includes(retention.sriStatus);
  const canEmit = canWrite && ['pending', 'returned', 'error'].includes(retention.sriStatus) && !isCancelled;
  const canCheck = ['sent', 'authorized', 'returned', 'error'].includes(retention.sriStatus);
  const canCancel = canWrite && !isAuthorized && !isSent && !isCancelled;
  const canDelete = canManage && !isAuthorized && !isSent;
  const supplier = retention.supplierSnapshot || retention.contact || {};
  const sustento = retention.sustento || {};
  const rent = retention.rentRetentions || [];
  const iva = retention.ivaRetentions || [];
  const totalRent = retention.totalRent ?? rent.reduce((s, r) => s + (Number(r.valor) || 0), 0);
  const totalIva = retention.totalIva ?? iva.reduce((s, r) => s + (Number(r.valor) || 0), 0);
  const sustentoLabel = SUSTENTO_TYPES.find((s) => s.value === sustento.codigo)?.label || sustento.codigo || '—';

  return (
    <>
      <PageHeader
        title={`Retención ${retention.number || ''}`}
        subtitle={`${formatDate(retention.date)} · ${supplier.name || '—'} · Total retenido ${money(retention.totalRetenido)}`}
        onBack={() => navigate('/retenciones')}
        backLabel="Volver a retenciones"
        actions={
          <>
            {canEdit && (
              <Button variant="secondary" icon={Edit3} onClick={() => navigate(`/retenciones/${id}/editar`)}>Editar</Button>
            )}
            {(retention.xmlFirmado || retention.claveAcceso || isAuthorized) && (
              <Button variant="secondary" icon={FileCode2} onClick={downloadXml} loading={busy === 'xml'}>XML</Button>
            )}
            {canCheck && (
              <Button variant="secondary" icon={RefreshCw} onClick={checkSri} loading={busy === 'check'}>Consultar SRI</Button>
            )}
            {canEmit && (
              <Button variant="primary" icon={Send} onClick={emitToSri} loading={busy === 'emit'}>Emitir al SRI</Button>
            )}
          </>
        }
      />

      {isCancelled && (
        <Alert tone="warning" title="Retención anulada" style={{ marginBottom: 14 }}>
          Esta retención fue anulada y no puede emitirse al SRI.
        </Alert>
      )}

      <div className="row gap-8 mb-16" style={{ flexWrap: 'wrap' }}>
        <Badge tone={sri.tone}>{`SRI: ${sri.label}`}</Badge>
        {isAuthorized && <Badge tone="success">Autorizada</Badge>}
        {retention.invoice?.number && <Badge tone="info">Factura vinculada {retention.invoice.number}</Badge>}
      </div>

      <div className="dashboard-grid">
        <div className="col gap-16">
          <Card>
            <CardHeader title="Datos del comprobante" subtitle="Proveedor y documento de sustento" />
            <CardBody>
              <InfoGrid
                items={[
                  { label: 'Número', value: <span className="mono">{retention.number}</span> },
                  { label: 'Fecha de emisión', value: formatDate(retention.date) },
                  { label: 'Proveedor', value: supplier.name || '—' },
                  { label: 'Identificación', value: `${supplier.taxId || '—'}${supplier.taxType ? ` (${taxTypeLabel(supplier.taxType)})` : ''}` },
                  { label: 'Tipo de sustento', value: sustentoLabel },
                  { label: 'Número del sustento', value: <span className="mono">{sustento.numero || '—'}</span> },
                  { label: 'Fecha del sustento', value: formatDate(sustento.fechaEmision) },
                  { label: 'Importe del sustento', value: money(sustento.importeTotal || 0) },
                  { label: 'N° autorización del sustento', value: sustento.numeroAutorizacion || '—' },
                  { label: 'Factura vinculada', value: retention.invoice?.number || '—' },
                  { label: 'Creada', value: formatDateTime(retention.createdAt) },
                  { label: 'Actualizada', value: formatDateTime(retention.updatedAt) },
                ]}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Retenciones de renta" subtitle={plural(rent.length, 'línea', 'líneas')} />
            <CardBody flush>
              {rent.length === 0 ? (
                <div className="small muted" style={{ padding: 16 }}>Sin retención de renta.</div>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Código</th>
                        <th className="num">Base imponible</th>
                        <th className="num">%</th>
                        <th className="num">Valor retenido</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rent.map((r, i) => (
                        <tr key={i}>
                          <td>{RENT_RETENTION_OPTIONS.find((o) => o.value === r.codigo)?.label || r.codigo}</td>
                          <td className="num">{money(r.baseImponible)}</td>
                          <td className="num">{r.porcentaje}%</td>
                          <td className="num strong">{money(r.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Retenciones de IVA" subtitle={plural(iva.length, 'línea', 'líneas')} />
            <CardBody flush>
              {iva.length === 0 ? (
                <div className="small muted" style={{ padding: 16 }}>Sin retención de IVA.</div>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Tipo</th>
                        <th className="num">IVA del comprobante</th>
                        <th className="num">% IVA</th>
                        <th className="num">Valor retenido</th>
                      </tr>
                    </thead>
                    <tbody>
                      {iva.map((r, i) => (
                        <tr key={i}>
                          <td>{IVA_RETENTION_OPTIONS.find((o) => o.value === String(r.codigo))?.label || r.codigo}</td>
                          <td className="num">{money(r.baseImponible)}</td>
                          <td className="num">{r.porcentaje}%</td>
                          <td className="num strong">{money(r.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>

          {(retention.sriMessages?.length > 0 || retention.claveAcceso) && (
            <Card>
              <CardHeader title="Información del SRI" subtitle="Clave de acceso, autorización y mensajes" />
              <CardBody>
                <InfoGrid
                  items={[
                    { label: 'Clave de acceso', value: <span className="mono xsmall" style={{ wordBreak: 'break-all' }}>{retention.claveAcceso || '—'}</span> },
                    { label: 'N° de autorización', value: <span className="mono small">{retention.numeroAutorizacion || '—'}</span> },
                    { label: 'Enviada al SRI', value: formatDateTime(retention.sentToSRIAt) },
                    { label: 'Autorizada el', value: formatDateTime(retention.authorizedAt) },
                  ]}
                />
                {retention.sriMessages?.length > 0 && (
                  <div className="mt-12">
                    <div className="small strong mb-8">Mensajes del SRI</div>
                    <SriMessages messages={retention.sriMessages} />
                  </div>
                )}
              </CardBody>
            </Card>
          )}
        </div>

        <div className="col gap-16">
          <Card>
            <CardHeader title="Resumen de retención" />
            <CardBody>
              <div className="summary-box">
                <div className="summary-row">
                  <span>Retención de renta</span>
                  <strong>{money(totalRent)}</strong>
                </div>
                <div className="summary-row">
                  <span>Retención de IVA</span>
                  <strong>{money(totalIva)}</strong>
                </div>
                <div className="summary-row total">
                  <span>Total retenido</span>
                  <strong>{money(retention.totalRetenido)}</strong>
                </div>
              </div>
            </CardBody>
          </Card>

          {(retention.notes || retention.internalNotes) && (
            <Card>
              <CardHeader title="Notas" />
              <CardBody>
                {retention.notes && (
                  <div className="mb-12">
                    <div className="xsmall strong muted mb-4">Notas</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{retention.notes}</div>
                  </div>
                )}
                {retention.internalNotes && (
                  <div>
                    <div className="xsmall strong muted mb-4">Notas internas</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{retention.internalNotes}</div>
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          {(canCancel || canDelete) && (
            <Card>
              <CardHeader title="Acciones administrativas" subtitle="Operaciones irreversibles" />
              <CardBody>
                <div className="col gap-8">
                  {canCancel && (
                    <Button variant="danger-soft" icon={Ban} onClick={() => setConfirm('cancel')}>Anular retención</Button>
                  )}
                  {canDelete && (
                    <Button variant="danger-soft" icon={Trash2} onClick={() => setConfirm('delete')}>Eliminar retención</Button>
                  )}
                </div>
                <div className="xsmall muted mt-8">
                  No se puede anular ni eliminar una retención autorizada o enviada al SRI.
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
        title="¿Anular esta retención?"
        message="La retención quedará anulada y no podrá emitirse al SRI."
        confirmLabel="Sí, anular"
        loading={busy === 'cancel'}
      />
      <ConfirmModal
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={doDelete}
        title="¿Eliminar esta retención?"
        message="La retención se eliminará definitivamente. No se puede eliminar si fue enviada o autorizada por el SRI."
        confirmLabel="Sí, eliminar"
        loading={busy === 'delete'}
      />
    </>
  );
}
