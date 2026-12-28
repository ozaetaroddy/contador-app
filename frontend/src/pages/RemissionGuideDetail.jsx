import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import {
  Ban, Download, Edit3, FileCode2, Printer, RefreshCw, Send, Trash2,
} from 'lucide-react';
import api, { errorMessage, downloadFile, openFile } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmModal, PageHeader, Spinner,
} from '../components/ui';
import { CreatorFooter, InfoGrid, SriMessages } from '../components/shared';
import {
  MOTIVOS_TRASLADO, formatDate, formatDateTime, money, number as fmtNumber, plural, sriStatus,
  taxTypeLabel,
} from '../lib/format';

export default function RemissionGuideDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { canWrite, canManage } = useCompany();
  const toast = useToast();

  const [guide, setGuide] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`/remission-guides/${id}`);
      setGuide(data);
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
      const { data } = await api.post(`/remission-guides/${id}/emit`);
      if (data?.estado === 'AUTORIZADO' || data?.sriStatus === 'authorized') {
        toast.success('Guía de remisión autorizada por el SRI.');
      } else if (['DEVUELTO', 'DEVUELTA'].includes(data?.estado) || data?.sriStatus === 'returned') {
        toast.error('El SRI devolvió la guía. Revisa los mensajes.');
      } else {
        toast.info(`Guía enviada al SRI. Estado: ${sriStatus(data?.sriStatus || 'sent').label}`);
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      await load();
    }
  });

  const checkSri = () => run('check', async () => {
    try {
      const { data } = await api.get(`/remission-guides/${id}/check-sri`);
      if (data?.isAuthorized || data?.sriStatus === 'authorized') {
        toast.success('El SRI confirma que la guía está autorizada.');
      } else if (data?.sriStatus === 'returned') {
        toast.error('El SRI devolvió la guía.');
      } else {
        toast.info(`Estado actual en el SRI: ${sriStatus(data?.sriStatus || 'pending').label}`);
      }
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  });

  const downloadRide = () => run('ride', async () => {
    const res = await downloadFile(`/remission-guides/${id}/ride`, { fallbackName: `RIDE-${guide?.number || id}.pdf` });
    if (res.error) toast.error(errorMessage(res.error));
    else toast.success('RIDE descargado.');
  });

  const previewRide = () => run('preview', async () => {
    const res = await openFile(`/remission-guides/${id}/ride`, { params: { inline: 'true' }, fallbackName: `RIDE-${guide?.number || id}.pdf` });
    if (res.error) toast.error(errorMessage(res.error));
  });

  const downloadXml = () => run('xml', async () => {
    const res = await downloadFile(`/remission-guides/${id}/xml`, { fallbackName: `${guide?.number || 'guia'}.xml` });
    if (res.error) toast.error(errorMessage(res.error));
    else toast.success('XML descargado.');
  });

  const doCancel = () => run('cancel', async () => {
    try {
      await api.post(`/remission-guides/${id}/cancel`);
      toast.success('Guía de remisión anulada.');
      setConfirm(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  const doDelete = () => run('delete', async () => {
    try {
      await api.delete(`/remission-guides/${id}`);
      toast.success('Guía de remisión eliminada.');
      setConfirm(null);
      navigate('/guias-remision', { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    }
  });

  if (loading) {
    return (
      <>
        <PageHeader title="Guía de remisión" onBack={() => navigate('/guias-remision')} backLabel="Volver" />
        <div className="loading-inline"><Spinner /> Cargando guía…</div>
      </>
    );
  }

  if (error || !guide) {
    return (
      <>
        <PageHeader title="Guía de remisión" onBack={() => navigate('/guias-remision')} backLabel="Volver" />
        <Alert tone="danger" title="No se pudo cargar la guía">{error || 'Guía no encontrada.'}</Alert>
      </>
    );
  }

  const sri = sriStatus(guide.sriStatus);
  const isCancelled = guide.sriStatus === 'cancelled';
  const isAuthorized = guide.sriStatus === 'authorized';
  const isSent = guide.sriStatus === 'sent';
  const canEdit = canWrite && ['pending', 'error', 'returned'].includes(guide.sriStatus);
  const canEmit = canWrite && ['pending', 'error', 'returned'].includes(guide.sriStatus);
  const canCheck = ['sent', 'authorized', 'returned', 'error'].includes(guide.sriStatus);
  const canCancel = canWrite && !isAuthorized && !isSent && !isCancelled;
  const canDelete = canManage && !isAuthorized && !isSent;
  const contact = guide.contact || guide.buyerSnapshot || {};
  const motivoLabel = MOTIVOS_TRASLADO.find((m) => m.value === guide.motivoTraslado)?.label || guide.motivoTraslado;
  const t = guide.transportista || {};
  const v = guide.vehiculo || {};
  const r = guide.ruta || {};
  const ref = guide.invoiceRef || {};

  return (
    <>
      <PageHeader
        title={`Guía de remisión ${guide.number || ''}`}
        subtitle={`${formatDate(guide.date)} · ${contact.name || '—'} · ${motivoLabel}`}
        onBack={() => navigate('/guias-remision')}
        backLabel="Volver a guías de remisión"
        actions={
          <>
            {canEdit && (
              <Button variant="secondary" icon={Edit3} onClick={() => navigate(`/guias-remision/${id}/editar`)}>
                Editar
              </Button>
            )}
            <Button variant="secondary" icon={Printer} onClick={previewRide} loading={busy === 'preview'}>Vista RIDE</Button>
            <Button variant="secondary" icon={Download} onClick={downloadRide} loading={busy === 'ride'}>PDF</Button>
            {(guide.xmlFirmado || guide.claveAcceso || isAuthorized) && (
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
        <Alert tone="warning" title="Guía anulada" style={{ marginBottom: 14 }}>
          Esta guía fue anulada y no puede emitirse al SRI.
        </Alert>
      )}

      <div className="row gap-8 mb-16" style={{ flexWrap: 'wrap' }}>
        <Badge tone={sri.tone}>{`SRI: ${sri.label}`}</Badge>
        {isAuthorized && <Badge tone="success">Autorizada</Badge>}
        {guide.invoiceRef?.number && <Badge tone="info">Sustenta factura {guide.invoiceRef.number}</Badge>}
      </div>

      <div className="dashboard-grid">
        <div className="col gap-16">
          <Card>
            <CardHeader title="Datos de la guía" subtitle="Destinatario, motivo y fechas del traslado" />
            <CardBody>
              <InfoGrid
                items={[
                  { label: 'Número', value: <span className="mono">{guide.number}</span> },
                  { label: 'Fecha de emisión', value: formatDate(guide.date) },
                  { label: 'Destinatario', value: contact.name || '—' },
                  { label: 'Identificación', value: `${contact.taxId || '—'}${contact.taxType ? ` (${taxTypeLabel(contact.taxType)})` : ''}` },
                  { label: 'Motivo de traslado', value: motivoLabel },
                  { label: 'Descripción del motivo', value: guide.motivoTrasladoDescripcion || '—' },
                  { label: 'Inicio del traslado', value: formatDateTime(guide.fechaInicioTransporte) },
                  { label: 'Fin del traslado', value: formatDateTime(guide.fechaFinTransporte) },
                  { label: 'Factura vinculada', value: <span className="mono">{ref.number || '—'}</span> },
                  { label: 'Fecha factura', value: formatDate(ref.date) },
                  { label: 'Autorización factura', value: ref.numeroAutorizacion || '—' },
                  { label: 'Creada', value: formatDateTime(guide.createdAt) },
                ]}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Transportista y vehículo" subtitle={guide.transportistaPropio ? 'Transporte propio de la empresa' : 'Transportista externo'} />
            <CardBody>
              <InfoGrid
                items={[
                  { label: 'Tipo de transporte', value: guide.transportistaPropio ? 'Propio' : 'Externo' },
                  { label: 'Razón social', value: t.razonSocial || (guide.transportistaPropio ? 'Empresa emisora' : '—') },
                  { label: 'Identificación', value: t.ruc || (guide.transportistaPropio ? 'RUC de la empresa' : '—') },
                  { label: 'Tipo identificación', value: t.tipoIdentificacion ? taxTypeLabel(t.tipoIdentificacion) : '—' },
                  { label: 'Placa', value: v.placa || t.placa || '—' },
                  { label: 'Vehículo', value: [v.marca, v.modelo, v.anio].filter(Boolean).join(' ') || '—' },
                  { label: 'Color', value: v.color || '—' },
                  { label: 'Tipo de vehículo', value: v.tipo || '—' },
                ]}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Ruta" subtitle="Puntos de partida y llegada" />
            <CardBody>
              <div className="info-grid">
                <div className="info-item">
                  <span>Punto de partida</span>
                  <strong>{r.puntoPartida?.direccion || '—'}</strong>
                  <div className="xsmall muted">
                    {[r.puntoPartida?.establecimiento, r.puntoPartida?.canton, r.puntoPartida?.provincia].filter(Boolean).join(' · ') || '—'}
                  </div>
                </div>
                <div className="info-item">
                  <span>Punto de llegada</span>
                  <strong>{r.puntoLlegada?.direccion || '—'}</strong>
                  <div className="xsmall muted">
                    {[r.puntoLlegada?.establecimiento, r.puntoLlegada?.canton, r.puntoLlegada?.provincia].filter(Boolean).join(' · ') || '—'}
                  </div>
                  {(r.puntoLlegada?.contacto || r.puntoLlegada?.telefono) && (
                    <div className="xsmall muted">
                      {[r.puntoLlegada?.contacto, r.puntoLlegada?.telefono].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
              </div>
              {guide.documentoAduanero?.numero && (
                <div className="mt-12">
                  <InfoGrid
                    items={[
                      { label: 'Documento aduanero', value: `${guide.documentoAduanero.tipo || ''} ${guide.documentoAduanero.numero}`.trim() },
                      { label: 'Fecha documento aduanero', value: formatDate(guide.documentoAduanero.fecha) },
                      { label: 'Régimen aduanero', value: guide.documentoAduanero.regimen || '—' },
                    ]}
                  />
                </div>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Ítems transportados" subtitle={plural((guide.items || []).length, 'línea', 'líneas')} />
            <CardBody flush>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Código</th>
                      <th>Descripción</th>
                      <th>Cantidad</th>
                      <th>Unidad</th>
                      <th className="num">Peso (kg)</th>
                      <th>Lote</th>
                      <th className="num">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(guide.items || []).map((it, i) => (
                      <tr key={i}>
                        <td className="mono small">{it.productCode || '—'}</td>
                        <td>{it.description}</td>
                        <td>{fmtNumber(it.quantity, 4)}</td>
                        <td>{it.unit || 'Unidad'}</td>
                        <td className="num">{fmtNumber(it.weight || 0, 2)}</td>
                        <td>
                          {it.lotNumber || '—'}
                          {it.expiryDate && <span className="sub">{formatDate(it.expiryDate)}</span>}
                        </td>
                        <td className="num strong">{money(it.total || Number(it.quantity) * Number(it.unitPrice || 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardBody>
          </Card>

          {(guide.sriMessages?.length > 0 || guide.claveAcceso) && (
            <Card>
              <CardHeader title="Información del SRI" subtitle="Clave de acceso, autorización y mensajes" />
              <CardBody>
                <InfoGrid
                  items={[
                    { label: 'Clave de acceso', value: <span className="mono xsmall" style={{ wordBreak: 'break-all' }}>{guide.claveAcceso || '—'}</span> },
                    { label: 'N° de autorización', value: <span className="mono small">{guide.numeroAutorizacion || '—'}</span> },
                    { label: 'Enviada al SRI', value: formatDateTime(guide.sentToSRIAt) },
                    { label: 'Autorizada el', value: formatDateTime(guide.authorizedAt) },
                  ]}
                />
                {guide.sriMessages?.length > 0 && (
                  <div className="mt-12">
                    <div className="small strong mb-8">Mensajes del SRI</div>
                    <SriMessages messages={guide.sriMessages} />
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          {(guide.notes || guide.internalNotes) && (
            <Card>
              <CardHeader title="Notas" />
              <CardBody>
                {guide.notes && (
                  <div className="mb-12">
                    <div className="xsmall strong muted mb-4">Notas para el destinatario</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{guide.notes}</div>
                  </div>
                )}
                {guide.internalNotes && (
                  <div>
                    <div className="xsmall strong muted mb-4">Notas internas</div>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{guide.internalNotes}</div>
                  </div>
                )}
              </CardBody>
            </Card>
          )}
        </div>

        <div className="col gap-16">
          <Card>
            <CardHeader title="Resumen" />
            <CardBody>
              <div className="summary-box">
                <div className="summary-row">
                  <span>Ítems</span>
                  <strong>{(guide.items || []).length}</strong>
                </div>
                <div className="summary-row">
                  <span>Peso total</span>
                  <strong>{fmtNumber(guide.totalWeight ?? (guide.items || []).reduce((s, it) => s + (Number(it.weight) || 0) * (Number(it.quantity) || 0), 0), 2)} kg</strong>
                </div>
                <div className="summary-row total">
                  <span>Valor transportado</span>
                  <strong>{money(guide.totalValue ?? (guide.items || []).reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), 0))}</strong>
                </div>
              </div>
              {guide.invoiceRef?.invoice && (
                <Button
                  variant="secondary"
                  style={{ width: '100%', marginTop: 14 }}
                  onClick={() => navigate(`/facturas/${guide.invoiceRef.invoice}`)}
                >
                  Ver factura vinculada
                </Button>
              )}
            </CardBody>
          </Card>

          {(canCancel || canDelete) && (
            <Card>
              <CardHeader title="Acciones administrativas" subtitle="Operaciones irreversibles" />
              <CardBody>
                <div className="col gap-8">
                  {canCancel && (
                    <Button variant="danger-soft" icon={Ban} onClick={() => setConfirm('cancel')}>Anular guía</Button>
                  )}
                  {canDelete && (
                    <Button variant="danger-soft" icon={Trash2} onClick={() => setConfirm('delete')}>Eliminar guía</Button>
                  )}
                </div>
                <div className="xsmall muted mt-8">
                  No se puede anular ni eliminar una guía autorizada o enviada al SRI.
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
        title="¿Anular esta guía de remisión?"
        message="La guía quedará anulada y no podrá emitirse al SRI."
        confirmLabel="Sí, anular"
        loading={busy === 'cancel'}
      />
      <ConfirmModal
        open={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        onConfirm={doDelete}
        title="¿Eliminar esta guía de remisión?"
        message="La guía se eliminará definitivamente. No se puede eliminar si fue enviada o autorizada por el SRI."
        confirmLabel="Sí, eliminar"
        loading={busy === 'delete'}
      />
    </>
  );
}
