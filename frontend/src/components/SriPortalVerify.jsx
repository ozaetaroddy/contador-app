import React, { useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowRight, Building2, CheckCircle2, Clock, Eye, EyeOff,
  Key, RefreshCw, ShieldCheck,
} from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, ConfirmModal, Field, Input,
} from './ui';
import { formatDate, formatDateTime, onlyDigits } from '../lib/format';

const SRI_STATUS = {
  match: { label: 'Coincide', tone: 'success' },
  similar: { label: 'Parcial', tone: 'warning' },
  mismatch: { label: 'Diferencia', tone: 'danger' },
  missing: { label: 'Sin dato guardado', tone: 'warning' },
  unavailable: { label: 'Sin dato en SRI', tone: 'neutral' },
};

const summaryTone = (count, activeTone, idleTone = 'neutral') =>
  Number(count) > 0 ? activeTone : idleTone;

function formatAlertDate(value) {
  return value ? formatDate(value) : '—';
}

export default function SriPortalVerify() {
  const { activeCompany, canManage, updateCompanyLocal } = useCompany();
  const toast = useToast();

  const [identificacion, setIdentificacion] = useState(() => onlyDigits(activeCompany?.ruc || ''));
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [selected, setSelected] = useState({});

  useEffect(() => {
    setIdentificacion(onlyDigits(activeCompany?.ruc || ''));
    setPassword('');
    setResult(null);
    setError('');
    setConfirmOpen(false);
    setSelected({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCompany?._id]);

  const verify = async (e) => {
    e.preventDefault();
    setError('');
    const id = onlyDigits(identificacion);
    if (id.length !== 10 && id.length !== 13) {
      setError('Ingresa un RUC de 13 dígitos o una cédula de 10 dígitos.');
      return;
    }
    if (!password) {
      setError('Ingresa la clave de tu cuenta del SRI en Línea.');
      return;
    }
    setVerifying(true);
    setResult(null);
    setConfirmOpen(false);
    setSelected({});
    try {
      const { data } = await api.post(
        '/sri/portal/verify',
        { identificacion: id, password },
        { timeout: 60000 }
      );
      setResult(data);
      const suggested = data?.comparacion?.actualizacionesSugeridas || {};
      setSelected(Object.fromEntries(Object.keys(suggested).map((key) => [key, true])));
      toast.success('Cuenta del SRI en Línea verificada correctamente.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setVerifying(false);
      setPassword('');
      setShowPassword(false);
    }
  };

  const comp = result?.comparacion || null;
  const perfil = result?.perfil || {};
  const updates = comp?.actualizacionesSugeridas || {};
  const updateKeys = Object.keys(updates);
  const selectedKeys = updateKeys.filter((key) => selected[key] !== false);

  const applyUpdates = async () => {
    if (!selectedKeys.length || !activeCompany?._id) return;
    const payload = {};
    selectedKeys.forEach((key) => {
      payload[key] = updates[key];
    });
    setApplying(true);
    try {
      const { data } = await api.put(`/companies/${activeCompany._id}`, payload);
      updateCompanyLocal(data);
      setResult((prev) => {
        if (!prev?.comparacion) return prev;
        const campos = prev.comparacion.campos.map((field) => {
          if (!selectedKeys.includes(field.key)) return field;
          return { ...field, saved: field.sri, status: 'match', note: '' };
        });
        const counts = { match: 0, mismatch: 0, similar: 0, missing: 0, unavailable: 0 };
        campos.forEach((field) => {
          counts[field.status] = (counts[field.status] || 0) + 1;
        });
        const restantes = { ...prev.comparacion.actualizacionesSugeridas };
        selectedKeys.forEach((key) => delete restantes[key]);
        return {
          ...prev,
          comparacion: {
            ...prev.comparacion,
            campos,
            coincidencias: counts.match,
            diferencias: counts.mismatch + counts.missing,
            coincidenciasParciales: counts.similar,
            sinDatoSri: counts.unavailable,
            actualizacionesSugeridas: restantes,
            hayActualizaciones: Object.keys(restantes).length > 0,
          },
        };
      });
      setSelected((prev) => {
        const next = { ...prev };
        selectedKeys.forEach((key) => delete next[key]);
        return next;
      });
      setConfirmOpen(false);
      toast.success('Datos fiscales actualizados con la información del SRI.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setApplying(false);
    }
  };

  const advertencias = Array.isArray(result?.advertencias) ? result.advertencias : [];
  const obligaciones = result?.obligaciones;
  const alertas = result?.alertas;
  const deudaFirme = result?.deudaFirme;
  const alertasLista = alertas
    ? [
        ...(alertas.vencidas || []).map((item) => ({ ...item, vencida: true })),
        ...(alertas.porVencer || []).map((item) => ({ ...item, vencida: false })),
      ].slice(0, 10)
    : [];
  const obligacionesLista = obligaciones?.items ? obligaciones.items.slice(0, 10) : [];
  const detallesDisponibles = obligacionesLista.length > 0 || alertasLista.length > 0;

  return (
    <>
      <Card className="sri-card" style={{ marginBottom: 16 }}>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Verificación con SRI en Línea</h2>
            <p className="card-subtitle">
              Inicia sesión con tu cuenta del SRI para contrastar el perfil del contribuyente con los datos
              fiscales guardados de esta empresa.
            </p>
          </div>
          <Badge tone="info"><ShieldCheck size={11} /> Uso efímero</Badge>
        </div>
        <CardBody>
          <Alert tone="info" style={{ marginBottom: 16 }}>
            <strong>Tu clave del SRI no se guarda.</strong> Se usa solo durante esta verificación para
            iniciar sesión en el portal del SRI y se descarta inmediatamente. No se almacena en la base de
            datos, en el navegador ni en los registros.
          </Alert>

          <form onSubmit={verify} noValidate className="sri-verify-form">
            <div className="form-grid">
              <Field
                label="RUC o cédula de la cuenta SRI"
                required
                hint="Se precarga el RUC de la empresa. Puedes cambiarlo si la cuenta del SRI pertenece a otro RUC o a una cédula."
              >
                <Input
                  value={identificacion}
                  onChange={(e) => {
                    setIdentificacion(onlyDigits(e.target.value).slice(0, 13));
                    setError('');
                  }}
                  placeholder="1710034065001"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={13}
                  disabled={verifying}
                  error={identificacion.length > 0 && ![10, 13].includes(identificacion.length)}
                />
              </Field>
              <Field
                label="Clave del SRI en Línea"
                required
                hint="Clave de acceso a SRI en Línea (no es la contraseña de tu cuenta en esta aplicación). Se borra del formulario al terminar."
              >
                <div className="input-affix" style={{ position: 'relative' }}>
                  <Key size={16} />
                  <Input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError('');
                    }}
                    placeholder="Ingresa tu clave del SRI"
                    autoComplete="off"
                    maxLength={64}
                    style={{ paddingRight: 40 }}
                    disabled={verifying}
                  />
                  <button
                    type="button"
                    className="sri-eye-toggle"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Ocultar clave' : 'Mostrar clave'}
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </Field>
            </div>
            <div className="sri-verify-actions">
              <div className="small muted sri-verify-note">
                La verificación puede tardar unos segundos mientras se consultan los servicios del SRI.
              </div>
              <Button type="submit" variant="primary" icon={ShieldCheck} loading={verifying} disabled={!activeCompany}>
                {verifying ? 'Verificando con SRI…' : 'Verificar con SRI'}
              </Button>
            </div>
          </form>

          {error && (
            <Alert tone="danger" style={{ marginTop: 16 }}>
              {error}
            </Alert>
          )}

          {result && comp && (
            <div className="sri-result">
              <div className="sri-result-head">
                <div className="sri-result-identity">
                  <div className="sri-result-avatar"><Building2 size={18} /></div>
                  <div>
                    <div className="strong">{perfil.nombre || 'Contribuyente del SRI'}</div>
                    <div className="small muted">
                      {perfil.identificacion || '—'}
                      {perfil.tipoContribuyenteLabel ? ` · ${perfil.tipoContribuyenteLabel}` : ''}
                      {perfil.contribuyenteEspecial ? ' · Contribuyente especial' : ''}
                    </div>
                    {perfil.representanteLegal?.nombre && (
                      <div className="small muted">
                        Representante legal: {perfil.representanteLegal.nombre}
                        {perfil.representanteLegal.identificacion
                          ? ` (${perfil.representanteLegal.identificacion})`
                          : ''}
                      </div>
                    )}
                  </div>
                </div>
                <div className="small muted sri-result-date">
                  <Clock size={12} /> Verificado el {formatDateTime(result.verificadoEn)}
                </div>
              </div>

              {!comp.identidadCoincide && (
                <Alert tone="danger" title="La cuenta del SRI no coincide con esta empresa" style={{ marginBottom: 14 }}>
                  El RUC de la cuenta del SRI no corresponde al RUC guardado en la empresa activa. No se
                  sugerirán cambios para evitar mezclar datos de contribuyentes distintos.
                </Alert>
              )}

              {advertencias.length > 0 && (
                <Alert tone="warning" title="Algunas consultas no estuvieron disponibles" style={{ marginBottom: 14 }}>
                  <ul className="sri-warning-list">
                    {advertencias.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </Alert>
              )}

              <div className="sri-summary">
                <div className="sri-summary-item tone-success">
                  <span className="sri-summary-value">{comp.coincidencias}</span>
                  <span className="sri-summary-label">Coinciden</span>
                </div>
                <div className={`sri-summary-item tone-${summaryTone(comp.diferencias, 'danger')}`}>
                  <span className="sri-summary-value">{comp.diferencias}</span>
                  <span className="sri-summary-label">Diferencias</span>
                </div>
                <div className={`sri-summary-item tone-${summaryTone(comp.coincidenciasParciales, 'warning')}`}>
                  <span className="sri-summary-value">{comp.coincidenciasParciales}</span>
                  <span className="sri-summary-label">Parciales</span>
                </div>
                <div className="sri-summary-item tone-neutral">
                  <span className="sri-summary-value">{comp.sinDatoSri}</span>
                  <span className="sri-summary-label">Sin dato en SRI</span>
                </div>
              </div>

              <div className="table-wrap sri-compare-wrap">
                <table className="table sri-compare-table">
                  <thead>
                    <tr>
                      <th>Campo</th>
                      <th>Guardado en la app</th>
                      <th>SRI en Línea</th>
                      <th>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comp.campos.map((field) => {
                      const meta = SRI_STATUS[field.status] || SRI_STATUS.unavailable;
                      return (
                        <tr key={field.key}>
                          <td data-label="Campo" className="sri-field-label">{field.label}</td>
                          <td data-label="En la app">
                            {field.saved ? field.saved : <span className="muted">—</span>}
                          </td>
                          <td data-label="SRI en Línea">
                            {field.sri ? field.sri : <span className="muted">—</span>}
                          </td>
                          <td data-label="Estado" className="sri-status-cell">
                            <div className="sri-status-inner">
                              <Badge tone={meta.tone}>{meta.label}</Badge>
                              {field.note && !['missing', 'unavailable'].includes(field.status) && (
                                <span className="sub sri-field-note">{field.note}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {comp.identidadCoincide && (
                comp.hayActualizaciones ? (
                  <div className="sri-updates-bar">
                    <div className="sri-updates-copy">
                      <div className="strong">
                        {updateKeys.length} {updateKeys.length === 1 ? 'campo' : 'campos'} por actualizar
                      </div>
                      <div className="small muted">
                        Revisa y confirma qué datos del SRI quieres copiar a la ficha de la empresa. Solo se
                        modificarán los campos que selecciones.
                      </div>
                    </div>
                    {canManage ? (
                      <Button
                        type="button"
                        variant="primary"
                        icon={RefreshCw}
                        onClick={() => setConfirmOpen(true)}
                      >
                        Actualizar con SRI
                      </Button>
                    ) : (
                      <span className="small muted">
                        Solo el propietario o un administrador puede aplicar cambios.
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="sri-updates-bar is-ok">
                    <CheckCircle2 size={16} />
                    <div className="small">
                      {comp.diferencias === 0 && comp.coincidenciasParciales === 0
                        ? 'Los datos fiscales guardados coinciden con el SRI en Línea.'
                        : 'No hay cambios automáticos para aplicar. Revisa las coincidencias parciales o los campos sin dato.'}
                    </div>
                  </div>
                )
              )}

              <div className="sri-extra-grid">
                <div className="sri-extra-item">
                  <span className="sri-extra-label">Deuda firme</span>
                  <Badge tone={deudaFirme === true ? 'danger' : deudaFirme === false ? 'success' : 'neutral'}>
                    {deudaFirme === true ? 'Sí registra' : deudaFirme === false ? 'Sin deuda' : 'Sin dato'}
                  </Badge>
                </div>
                <div className="sri-extra-item">
                  <span className="sri-extra-label">Obligaciones vigentes</span>
                  <span className="sri-extra-value">{obligaciones?.total ?? '—'}</span>
                </div>
                <div className="sri-extra-item">
                  <span className="sri-extra-label">Alertas vencidas</span>
                  <span className={`sri-extra-value${alertas?.totalVencidas ? ' is-danger' : ''}`}>
                    {alertas?.totalVencidas ?? '—'}
                  </span>
                </div>
                <div className="sri-extra-item">
                  <span className="sri-extra-label">Por vencer</span>
                  <span className={`sri-extra-value${alertas?.totalPorVencer ? ' is-warning' : ''}`}>
                    {alertas?.totalPorVencer ?? '—'}
                  </span>
                </div>
              </div>

              {detallesDisponibles && (
                <details className="sri-details">
                  <summary>Ver detalle de obligaciones y alertas informadas por el SRI</summary>
                  <div className="sri-details-grid">
                    <div>
                      <div className="sri-details-title">Obligaciones tributarias vigentes</div>
                      {obligacionesLista.length ? (
                        <ul className="sri-info-list">
                          {obligacionesLista.map((item, idx) => (
                            <li key={`${item.descripcion}-${idx}`}>
                              <span className="strong">{item.descripcion}</span>
                              <span className="small muted">
                                {[item.periodicidad, item.identificadorAdicional && `N.º ${item.identificadorAdicional}`]
                                  .filter(Boolean)
                                  .join(' · ') || '—'}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="small muted">Sin obligaciones vigentes informadas.</div>
                      )}
                      {obligaciones?.total > obligacionesLista.length && (
                        <div className="small muted">Y {obligaciones.total - obligacionesLista.length} más.</div>
                      )}
                    </div>
                    <div>
                      <div className="sri-details-title">Alertas de vencimiento</div>
                      {alertasLista.length ? (
                        <ul className="sri-info-list">
                          {alertasLista.map((item, idx) => (
                            <li key={`${item.descripcion}-${item.periodo || ''}-${idx}`}>
                              <span className="row gap-8 wrap">
                                <Badge tone={item.vencida ? 'danger' : 'warning'}>
                                  {item.vencida ? 'Vencida' : 'Por vencer'}
                                </Badge>
                                <span className="strong">{item.descripcion}</span>
                              </span>
                              <span className="small muted">
                                {[item.periodo, formatAlertDate(item.fechaVencimiento)].filter(Boolean).join(' · ')}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="small muted">Sin alertas de vencimiento informadas.</div>
                      )}
                    </div>
                  </div>
                </details>
              )}
            </div>
          )}
        </CardBody>
      </Card>

      <ConfirmModal
        open={confirmOpen}
        onClose={() => { if (!applying) setConfirmOpen(false); }}
        onConfirm={applyUpdates}
        title="Actualizar datos fiscales con SRI"
        message="Se actualizarán en la empresa los campos seleccionados con la información obtenida del SRI en Línea. El resto de la configuración no se modifica."
        confirmLabel={
          selectedKeys.length
            ? `Actualizar ${selectedKeys.length} ${selectedKeys.length === 1 ? 'campo' : 'campos'}`
            : 'Selecciona al menos un campo'
        }
        cancelLabel="Cancelar"
        tone="primary"
        loading={applying}
        confirmDisabled={selectedKeys.length === 0}
      >
        <div className="sri-update-list">
          {updateKeys.map((key) => {
            const field = comp?.campos?.find((item) => item.key === key);
            return (
              <label key={key} className="sri-update-row">
                <input
                  type="checkbox"
                  checked={selected[key] !== false}
                  onChange={(e) => setSelected((prev) => ({ ...prev, [key]: e.target.checked }))}
                  disabled={applying}
                />
                <span className="sri-update-text">
                  <span className="strong">{field?.label || key}</span>
                  <span className="sri-update-change">
                    <span className="sri-update-old">{field?.saved || '—'}</span>
                    <ArrowRight size={12} />
                    <span className="sri-update-new">{field?.sri || '—'}</span>
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        <div className="small muted sri-confirm-note">
          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            Si tienes cambios sin guardar en el formulario de arriba, se descartarán al aplicar esta
            actualización.
          </span>
        </div>
      </ConfirmModal>
    </>
  );
}
