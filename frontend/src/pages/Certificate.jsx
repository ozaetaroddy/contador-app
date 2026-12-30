import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Calendar, CheckCircle2, Clock, Download, FileText, Info,
  Lock, RefreshCw, ShieldCheck, Trash2, Upload,
} from 'lucide-react';
import api, { errorMessage, fetchFile, saveBlob } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, ConfirmModal, Field, Input, Loading,
  PageHeader, ProgressBar, StatCard,
} from '../components/ui';
import { CreatorFooter, InfoGrid } from '../components/shared';
import { formatDateTime, formatDate, plural } from '../lib/format';

const downloadError = (err) =>
  err?.response?.data?.message || err?.message || 'No se pudo descargar el certificado.';

export default function Certificate() {
  const { activeCompany, canManage } = useCompany();
  const toast = useToast();

  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [downloading, setDownloading] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    if (!activeCompany?._id) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/certificates/status');
      setStatus(data);
    } catch (err) {
      setError(errorMessage(err));
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [activeCompany?._id]);

  useEffect(() => { load(); }, [load]);

  const resetUploadForm = () => {
    setFile(null);
    setPassword('');
    setUploadError('');
  };

  const upload = async (e) => {
    e.preventDefault();
    setUploadError('');
    if (!file) {
      setUploadError('Selecciona un archivo .p12 o .pfx.');
      return;
    }
    if (!/\.(p12|pfx)$/i.test(file.name)) {
      setUploadError('El archivo debe tener extensión .p12 o .pfx.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError('El archivo no puede superar 5 MB.');
      return;
    }
    if (!password || password.length < 4) {
      setUploadError('Ingresa la contraseña del certificado (mínimo 4 caracteres).');
      return;
    }
    if (password.length > 200) {
      setUploadError('La contraseña no puede superar 200 caracteres.');
      return;
    }
    const formData = new FormData();
    formData.append('p12', file);
    formData.append('p12Password', password);
    setUploading(true);
    try {
      const { data } = await api.post('/certificates/upload', formData);
      toast.success(data?.message || 'Certificado subido correctamente.');
      resetUploadForm();
      setShowForm(false);
      await load();
    } catch (err) {
      setUploadError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const download = async () => {
    setDownloading(true);
    try {
      const { blob, filename, error: err } = await fetchFile('/certificates/download', {
        fallbackName: `certificado-${activeCompany?.ruc || 'empresa'}.p12`,
      });
      if (err) {
        toast.error(downloadError(err));
        return;
      }
      saveBlob(blob, filename || `certificado-${activeCompany?.ruc || 'empresa'}.p12`);
      toast.success('Certificado descargado.');
    } finally {
      setDownloading(false);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await api.delete('/certificates');
      toast.success('Certificado eliminado correctamente.');
      setConfirmDelete(false);
      setShowForm(false);
      resetUploadForm();
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const days = status?.daysRemaining;
  const isValid = status?.hasCertificate && !status?.isExpired;
  const tone = status?.isExpired ? 'danger' : status?.isExpiringSoon ? 'warning' : 'success';
  const pctValidity = days === null || days === undefined ? 0 : Math.max(0, Math.min(100, (days / 365) * 100));

  return (
    <>
      <PageHeader
        title="Certificado digital"
        subtitle="Configura el certificado de firma electrónica (.p12 / .pfx) que la empresa utiliza para firmar y enviar comprobantes electrónicos al SRI."
        actions={
          <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>
            Actualizar
          </Button>
        }
      />

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {!canManage && (
        <Alert tone="warning" title="Permisos de administración" style={{ marginBottom: 14 }}>
          Solo el propietario o un administrador de la empresa puede subir, descargar, reemplazar o eliminar el certificado digital.
          Puedes consultar aquí su estado y vigencia.
        </Alert>
      )}

      {loading ? (
        <div className="loading-inline"><Loading label="Consultando certificado…" /></div>
      ) : (
        <>
          {status?.hasCertificate ? (
            <>
              <div className="stat-grid" style={{ marginBottom: 16 }}>
                <StatCard
                  label="Estado del certificado"
                  value={status.isExpired ? 'Vencido' : status.isExpiringSoon ? 'Por vencer' : 'Vigente'}
                  icon={status.isExpired ? AlertTriangle : CheckCircle2}
                  tone={status.isExpired ? 'red' : status.isExpiringSoon ? 'orange' : 'green'}
                  meta={status.isExpired ? 'Renueva tu certificado para poder firmar' : 'Listo para firmar comprobantes electrónicos'}
                />
                <StatCard
                  label="Días restantes"
                  value={days === null || days === undefined ? '—' : plural(days, 'día', 'días')}
                  icon={Clock}
                  tone={days !== null && days <= 30 ? 'orange' : 'teal'}
                  meta={status.expiresAt ? `Vence el ${formatDate(status.expiresAt)}` : 'Sin fecha de vencimiento'}
                />
                <StatCard
                  label="Titular / sujeto"
                  value={status.subject || '—'}
                  icon={ShieldCheck}
                  tone="blue"
                  meta="Nombre registrado en el certificado"
                  className="is-long"
                />
                <StatCard
                  label="Fecha de carga"
                  value={formatDate(status.uploadedAt)}
                  icon={Calendar}
                  tone="purple"
                  meta={formatDateTime(status.uploadedAt)}
                />
              </div>

              {status.isExpired && (
                <Alert tone="danger" title="El certificado está vencido" style={{ marginBottom: 14 }}>
                  La fecha de vigencia ya pasó. Sube un certificado nuevo para reanudar la firma y el envío de comprobantes al SRI.
                  Mientras esté vencido, la emisión electrónica puede fallar.
                </Alert>
              )}
              {!status.isExpired && status.isExpiringSoon && (
                <Alert tone="warning" title="El certificado está por vencer" style={{ marginBottom: 14 }}>
                  {days === 1 ? 'Queda 1 día de vigencia.' : `Quedan ${days} días de vigencia.`} Solicita un certificado renovado a tu proveedor de firma electrónica y reemplázalo a tiempo para evitar interrupciones en la facturación.
                </Alert>
              )}

              <Card style={{ marginBottom: 16 }}>
                <div className="card-header bordered">
                  <div>
                    <h2 className="card-title">Detalle del certificado activo</h2>
                    <p className="card-subtitle">El archivo y su contraseña se almacenan cifrados en el servidor y se asocian a esta empresa.</p>
                  </div>
                  <Badge tone={tone}>
                    {status.isExpired ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                    {status.isExpired ? 'Vencido' : status.isExpiringSoon ? 'Por vencer' : 'Vigente'}
                  </Badge>
                </div>
                <CardBody>
                  <InfoGrid
                    items={[
                      { label: 'Titular / sujeto', value: status.subject || '—' },
                      { label: 'Fecha de carga', value: formatDateTime(status.uploadedAt) },
                      { label: 'Fecha de vencimiento', value: status.expiresAt ? formatDateTime(status.expiresAt) : '—' },
                      { label: 'Días restantes', value: days === null || days === undefined ? '—' : plural(days, 'día', 'días') },
                    ]}
                  />
                  {status.expiresAt && (
                    <div style={{ marginTop: 16 }}>
                      <div className="row between" style={{ marginBottom: 6 }}>
                        <span className="small muted">Vigencia estimada (referencia de 365 días)</span>
                        <span className="small strong">{days !== null && days !== undefined ? plural(Math.max(0, days), 'día restante', 'días restantes') : '—'}</span>
                      </div>
                      <ProgressBar value={pctValidity} tone={status.isExpired ? 'red' : status.isExpiringSoon ? 'orange' : 'green'} />
                    </div>
                  )}

                  {canManage && (
                    <div className="row gap-8 mt-16" style={{ flexWrap: 'wrap', marginTop: 16 }}>
                      <Button variant="secondary" icon={Download} loading={downloading} onClick={download}>
                        Descargar .p12
                      </Button>
                      <Button variant="secondary" icon={Upload} onClick={() => { setShowForm((v) => !v); resetUploadForm(); }}>
                        {showForm ? 'Ocultar reemplazo' : 'Reemplazar certificado'}
                      </Button>
                      <Button variant="danger-soft" icon={Trash2} onClick={() => setConfirmDelete(true)}>
                        Eliminar certificado
                      </Button>
                    </div>
                  )}

                  {!canManage && (
                    <Alert tone="info" style={{ marginTop: 14 }}>
                      Para reemplazar o eliminar el certificado solicítalo a un propietario o administrador de la empresa.
                    </Alert>
                  )}
                </CardBody>
              </Card>
            </>
          ) : (
            <Card style={{ marginBottom: 16 }}>
              <CardBody>
                <div className="row gap-12" style={{ alignItems: 'flex-start', gap: 14 }}>
                  <div
                    style={{
                      width: 46,
                      height: 46,
                      borderRadius: 14,
                      background: 'var(--warning-soft)',
                      color: 'var(--warning)',
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <AlertTriangle size={22} />
                  </div>
                  <div className="grow">
                    <div className="strong" style={{ fontSize: 15 }}>Aún no hay un certificado configurado</div>
                    <p className="small muted" style={{ margin: '4px 0 0', lineHeight: 1.55 }}>
                      Sin certificado digital la empresa no puede firmar ni enviar comprobantes electrónicos al SRI.
                      Sube el archivo <span className="mono">.p12</span> o <span className="mono">.pfx</span> y su contraseña para habilitar la emisión electrónica.
                    </p>
                  </div>
                </div>
              </CardBody>
            </Card>
          )}

          {(showForm || !status?.hasCertificate) && canManage && (
            <Card style={{ marginBottom: 16 }}>
              <div className="card-header bordered">
                <div>
                  <h2 className="card-title">{status?.hasCertificate ? 'Reemplazar certificado digital' : 'Subir certificado digital'}</h2>
                  <p className="card-subtitle">Sube el archivo .p12/.pfx y su contraseña. El sistema validará que el certificado se abra correctamente y no esté vencido.</p>
                </div>
                {status?.hasCertificate && (
                  <Button variant="ghost" size="sm" onClick={() => { setShowForm(false); resetUploadForm(); }}>
                    Cancelar
                  </Button>
                )}
              </div>
              <CardBody>
                {uploadError && <Alert tone="danger" style={{ marginBottom: 14 }}>{uploadError}</Alert>}
                <form onSubmit={upload} noValidate>
                  <div className="form-grid">
                    <Field
                      label="Archivo del certificado"
                      required
                      hint="Archivo .p12 o .pfx emitido por una entidad de certificación autorizada (Banco Central, Security Data, ANF, etc.). Tamaño máximo 5 MB."
                    >
                      <Input
                        type="file"
                        accept=".p12,.pfx,application/x-pkcs12"
                        onChange={(e) => setFile(e.target.files?.[0] || null)}
                        disabled={uploading}
                      />
                    </Field>
                    <Field
                      label="Contraseña del certificado"
                      required
                      hint="Clave que protege el archivo .p12/.pfx. Debe tener entre 4 y 200 caracteres. Se guarda cifrada de forma segura."
                    >
                      <Input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Contraseña del archivo .p12"
                        autoComplete="new-password"
                        maxLength={200}
                        disabled={uploading}
                      />
                    </Field>
                  </div>
                  <Alert tone="info" style={{ marginTop: 14 }}>
                    <strong>Seguridad:</strong> la contraseña y el archivo se cifran en el backend. Solo el propietario o administrador puede descargar el archivo. Si el certificado está vencido será rechazado; si está por vencer se te mostrará una alerta.
                  </Alert>
                  <div className="row gap-8" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
                    <Button variant="secondary" onClick={() => { setShowForm(false); resetUploadForm(); }} disabled={uploading}>
                      Cancelar
                    </Button>
                    <Button variant="primary" type="submit" icon={Upload} loading={uploading}>
                      Subir y validar certificado
                    </Button>
                  </div>
                </form>
              </CardBody>
            </Card>
          )}

          <Card>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">¿Cómo funciona y cómo obtenerlo?</h2>
                <p className="card-subtitle">Requisitos y recomendaciones para la firma electrónica en Ecuador.</p>
              </div>
              <Badge tone="info"><Lock size={11} /> Almacenamiento cifrado</Badge>
            </div>
            <CardBody>
              <ol className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.75, color: 'var(--text-secondary)' }}>
                <li>Solicita un certificado de firma electrónica a una entidad autorizada (por ejemplo, Banco Central del Ecuador, Security Data, ANF o BCE). Puede ser un token criptográfico o un archivo descargable <span className="mono">.p12/.pfx</span>.</li>
                <li>Instala o descarga el archivo del certificado y guarda la contraseña que definiste al generarlo o recibirlo.</li>
                <li>Sube aquí el archivo y su contraseña. El sistema verifica que el archivo sea PKCS#12, que la contraseña sea correcta y que el certificado no esté vencido.</li>
                <li>Al emitir y firmar facturas, notas, guías, retenciones y comprobantes relacionados, el backend usará este certificado de la empresa activa para la firma XAdES y el envío al SRI.</li>
                <li>Antes de que venza (aviso a 30 días), reemplázalo por uno renovado para no interrumpir la facturación electrónica.</li>
              </ol>
              <div className="divider" />
              <div className="row gap-12" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div className="chip"><Info size={12} /> Formato admitido: .p12 / .pfx</div>
                <div className="chip"><FileText size={12} /> Tamaño máximo: 5 MB</div>
                <div className="chip"><ShieldCheck size={12} /> Roles: propietario / administrador</div>
                <div className="chip"><Calendar size={12} /> Aviso de vencimiento: 30 días</div>
              </div>
            </CardBody>
          </Card>
        </>
      )}

      <ConfirmModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        title="¿Eliminar el certificado digital?"
        message="Se borrarán el archivo cifrado y su contraseña de esta empresa. No podrás firmar ni enviar comprobantes electrónicos al SRI hasta que subas un certificado nuevo. Esta acción no se puede deshacer."
        confirmLabel="Sí, eliminar certificado"
        loading={deleting}
      />

      <CreatorFooter />
    </>
  );
}
