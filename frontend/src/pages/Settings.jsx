import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import {
  AlertTriangle, ArrowRightLeft, Bell, Building2, CheckCircle2, Clock, CreditCard, Globe,
  Key, Lock, Mail, MapPin, Palette, Pencil, Phone, Plus, RefreshCw, Save,
  Search, Settings as SettingsIcon, ShieldCheck, SlidersHorizontal, Sparkles, Trash2,
  User, UserPlus, UserX, Users,
} from 'lucide-react';
import api, { cleanParams, errorMessage, session } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, Checkbox, ConfirmModal, DraftNotice, EmptyState,
  Field, Input, Loading, Modal, PageHeader, Pagination, ProgressBar, SearchInput,
  Select, Spinner, Switch, Tabs, Textarea,
} from '../components/ui';
import { CreatorFooter, InfoGrid } from '../components/shared';
import ImagePicker, { UserAvatar } from '../components/Media';
import SriPortalVerify from '../components/SriPortalVerify';
import { draftKey, loadDraft, useDraft } from '../hooks/useDraft';
import {
  COMPANY_ROLES, GLOBAL_ROLES, REGIMENES, companyRoleLabel, formatDate,
  formatDateTime, globalRoleLabel, initials, isEmail, onlyDigits, plural, regimenLabel,
} from '../lib/format';
import { PASSWORD_HINT, validatePassword } from '../lib/password';
import {
  NO_PLAN_LIMITS, PLAN_BY_ID, PLAN_CATALOG, PRICE_NOTE, formatLimit, formatPrice, planName,
} from '../lib/plans';

/* ═══════════════════════════ PERFIL ═══════════════════════════ */
const profileToForm = (user) => ({
  name: user?.name || '',
  phone: user?.phone || '',
  mobile: user?.mobile || '',
  avatarUrl: user?.avatarUrl || '',
  avatarBase64: user?.avatarBase64 || '',
});

function ProfileTab() {
  const { user, updateUserLocal, refreshUser } = useAuth();
  const toast = useToast();
  const profileDraftKey = draftKey('settings-profile', user?.id || user?._id || 'user');
  const syncedUserRef = useRef(false);

  const [form, setForm] = useState(() => {
    const base = profileToForm(user);
    const saved = loadDraft(profileDraftKey);
    return saved?.data?.form && typeof saved.data.form === 'object'
      ? { ...base, ...saved.data.form }
      : base;
  });
  const draft = useDraft(profileDraftKey, { form });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [pwd, setPwd] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [savingPwd, setSavingPwd] = useState(false);
  const [pwdError, setPwdError] = useState('');

  useEffect(() => {
    if (!syncedUserRef.current) {
      syncedUserRef.current = true;
      return;
    }
    setForm(profileToForm(user));
  }, [user?.id, user?.name, user?.phone, user?.mobile, user?.avatarUrl, user?.avatarBase64]);

  const set = (key, value) => {
    draft.revive();
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const discardProfileDraft = () => {
    draft.discard();
    setForm(profileToForm(user));
    setError('');
  };

  const saveProfile = async (e) => {
    e.preventDefault();
    setError('');
    if (form.name.trim().length < 2) {
      setError('Ingresa tu nombre completo (mínimo 2 caracteres).');
      return;
    }
    setSaving(true);
    try {
      const { data } = await api.put('/auth/me', {
        name: form.name.trim(),
        phone: form.phone.trim(),
        mobile: form.mobile.trim(),
        avatarUrl: form.avatarUrl.trim(),
        avatarBase64: form.avatarBase64 || '',
      });
      if (data?.user) updateUserLocal(data.user);
      else await refreshUser();
      draft.clear();
      toast.success('Perfil actualizado correctamente.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const savePassword = async (e) => {
    e.preventDefault();
    setPwdError('');
    if (!pwd.currentPassword) {
      setPwdError('Ingresa tu contraseña actual.');
      return;
    }
    const passwordError = validatePassword(pwd.newPassword);
    if (passwordError) {
      setPwdError(passwordError);
      return;
    }
    if (pwd.newPassword !== pwd.confirmPassword) {
      setPwdError('La confirmación no coincide con la nueva contraseña.');
      return;
    }
    if (pwd.newPassword === pwd.currentPassword) {
      setPwdError('La nueva contraseña debe ser diferente a la actual.');
      return;
    }
    setSavingPwd(true);
    try {
      const { data } = await api.patch('/auth/me/password', {
        currentPassword: pwd.currentPassword,
        newPassword: pwd.newPassword,
      });
      if (data?.token) session.setToken(data.token);
      setPwd({ currentPassword: '', newPassword: '', confirmPassword: '' });
      toast.success('Contraseña actualizada. Se renovó tu sesión.');
    } catch (err) {
      setPwdError(errorMessage(err));
    } finally {
      setSavingPwd(false);
    }
  };

  return (
    <>
      <Card style={{ marginBottom: 16 }}>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Datos personales</h2>
            <p className="card-subtitle">Información de tu cuenta de usuario. Aparece en la barra lateral y en los registros de auditoría.</p>
          </div>
          <Badge tone="info">{globalRoleLabel(user?.role)}</Badge>
        </div>
        <CardBody>
          {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}
          <DraftNotice restored={draft.restored} savedAt={draft.savedAt} onDiscard={discardProfileDraft} />
          <form onSubmit={saveProfile} noValidate>
            <div className="form-grid">
              <Field
                label="Nombre completo"
                required
                hint="Tu nombre tal como deseas que aparezca en la aplicación y en la trazabilidad de las operaciones."
              >
                <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Ej. Roddy Ozaeta" maxLength={100} />
              </Field>
              <Field
                label="Correo electrónico"
                hint="Es tu usuario de inicio de sesión. Solo un administrador del sistema puede modificarlo."
              >
                <Input value={user?.email || ''} disabled readOnly />
              </Field>
              <Field
                label="Teléfono fijo"
                optional
                hint="Número de contacto fijo (opcional, máx. 30 caracteres)."
              >
                <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="Ej. 02 123 4567" maxLength={30} />
              </Field>
              <Field
                label="Teléfono celular"
                optional
                hint="Número de celular de contacto (opcional, máx. 30 caracteres)."
              >
                <Input value={form.mobile} onChange={(e) => set('mobile', e.target.value)} placeholder="Ej. 099 123 4567" maxLength={30} />
              </Field>
              <div className="field span-2">
                <label className="field-label">
                  Foto de perfil <span className="optional">Opcional</span>
                </label>
                <ImagePicker
                  kind="avatar"
                  value={{ url: form.avatarUrl, base64: form.avatarBase64 }}
                  onChange={({ url, base64 }) => {
                    draft.revive();
                    setForm((prev) => ({ ...prev, avatarUrl: url, avatarBase64: base64 }));
                  }}
                  fallback={initials(form.name || user?.name || '?')}
                  description="Sube una foto desde tu dispositivo o elige un avatar del sistema. Se muestra en la barra lateral, en la barra superior y en los listados de usuarios; si no eliges una, se usan tus iniciales."
                />
              </div>
            </div>
            <div className="row gap-12 mt-16" style={{ marginTop: 16, flexWrap: 'wrap' }}>
              <Button variant="primary" type="submit" icon={Save} loading={saving}>
                Guardar perfil
              </Button>
              <span className="xsmall muted">Miembro desde {formatDate(user?.createdAt)} · Último acceso {formatDateTime(user?.lastLoginAt)}</span>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Seguridad de la cuenta</h2>
            <p className="card-subtitle">Cambia tu contraseña periódicamente. Al cambiarla se invalidan las sesiones anteriores y se emite un token nuevo.</p>
          </div>
          <Badge tone="neutral"><Lock size={11} /> Contraseña</Badge>
        </div>
        <CardBody>
          {pwdError && <Alert tone="danger" style={{ marginBottom: 14 }}>{pwdError}</Alert>}
          <form onSubmit={savePassword} noValidate>
            <div className="form-grid-3">
              <Field
                label="Contraseña actual"
                required
                hint="Ingresa tu contraseña vigente para verificar tu identidad."
              >
                <Input
                  type="password"
                  value={pwd.currentPassword}
                  onChange={(e) => setPwd((p) => ({ ...p, currentPassword: e.target.value }))}
                  autoComplete="current-password"
                  maxLength={200}
                />
              </Field>
              <Field
                label="Nueva contraseña"
                required
                hint={PASSWORD_HINT}
              >
                <Input
                  type="password"
                  value={pwd.newPassword}
                  onChange={(e) => setPwd((p) => ({ ...p, newPassword: e.target.value }))}
                  autoComplete="new-password"
                  maxLength={200}
                />
              </Field>
              <Field
                label="Confirmar nueva contraseña"
                required
                hint="Vuelve a escribir la nueva contraseña exactamente igual para evitar errores."
              >
                <Input
                  type="password"
                  value={pwd.confirmPassword}
                  onChange={(e) => setPwd((p) => ({ ...p, confirmPassword: e.target.value }))}
                  autoComplete="new-password"
                  maxLength={200}
                />
              </Field>
            </div>
            <div style={{ marginTop: 16 }}>
              <Button variant="primary" type="submit" icon={Key} loading={savingPwd}>
                Actualizar contraseña
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </>
  );
}

/* ═══════════════════════════ EMPRESA ═══════════════════════════ */
const EMPTY_ADDRESS = {
  provincia: '', canton: '', parroquia: '', callePrincipal: '',
  numero: '', calleSecundaria: '', referencia: '',
};

const EMPTY_SETTINGS = {
  defaultTaxRate: 15,
  defaultRetentionRent: 1.75,
  defaultRetentionIva: 30,
  sendOverdueEmail: true,
  overdueEmailDays: 3,
  invoicePrefix: '',
};

function companyToForm(company) {
  return {
    ruc: company?.ruc || '',
    razonSocial: company?.razonSocial || '',
    nombreComercial: company?.nombreComercial || '',
    dirMatriz: company?.dirMatriz || '',
    establecimiento: company?.establecimiento || '001',
    puntoEmision: company?.puntoEmision || '001',
    direccionEstablecimiento: company?.direccionEstablecimiento || '',
    regimen: company?.regimen || 'general',
    ambienteSRI: company?.ambienteSRI || '1',
    email: company?.email || '',
    phone: company?.phone || '',
    website: company?.website || '',
    activityCode: company?.activityCode || '',
    activityDescription: company?.activityDescription || '',
    contribuyenteEspecial: company?.contribuyenteEspecial || '',
    agenteRetencion: company?.agenteRetencion || '',
    color: company?.color || '#0071e3',
    logoUrl: company?.logoUrl || '',
    logoBase64: company?.logoBase64 || '',
    obligadoContabilidad: company?.obligadoContabilidad !== false,
    address: { ...EMPTY_ADDRESS, ...(company?.address || {}) },
    settings: { ...EMPTY_SETTINGS, ...(company?.settings || {}) },
  };
}

function CompanyTab() {
  const { activeCompany, canManage, isOwner, updateCompanyLocal, removeCompany } = useCompany();
  const toast = useToast();
  const navigate = useNavigate();
  const companyDraftKey = draftKey('settings-company', activeCompany?._id || 'company');
  const syncedCompanyRef = useRef(false);

  const [form, setForm] = useState(() => {
    const base = companyToForm(activeCompany);
    const saved = loadDraft(companyDraftKey);
    if (!saved?.data?.form || typeof saved.data.form !== 'object') return base;
    return {
      ...base,
      ...saved.data.form,
      address: { ...base.address, ...(saved.data.form.address || {}) },
      settings: { ...base.settings, ...(saved.data.form.settings || {}) },
    };
  });
  const draft = useDraft(companyDraftKey, { form }, { enabled: canManage });
  const [rucCheck, setRucCheck] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!syncedCompanyRef.current) {
      syncedCompanyRef.current = true;
      return;
    }
    setForm(companyToForm(activeCompany));
    setRucCheck(null);
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCompany?._id, activeCompany?.updatedAt]);

  const set = (key, value) => {
    draft.revive();
    setForm((prev) => ({ ...prev, [key]: value }));
  };
  const setAddress = (key, value) => {
    draft.revive();
    setForm((prev) => ({ ...prev, address: { ...prev.address, [key]: value } }));
  };
  const setSetting = (key, value) => {
    draft.revive();
    setForm((prev) => ({ ...prev, settings: { ...prev.settings, [key]: value } }));
  };
  const discardCompanyDraft = () => {
    draft.discard();
    setForm(companyToForm(activeCompany));
    setError('');
    setRucCheck(null);
  };
  const ro = !canManage;

  const checkRuc = async () => {
    const ruc = onlyDigits(form.ruc);
    if (ruc.length !== 13) {
      setRucCheck(null);
      return;
    }
    try {
      const { data } = await api.get(`/companies/validate-ruc/${ruc}`);
      setRucCheck({ valid: data.valid, error: data.error });
    } catch {
      setRucCheck(null);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const ruc = onlyDigits(form.ruc);
    if (ruc.length !== 13) {
      setError('El RUC debe tener exactamente 13 dígitos numéricos.');
      return;
    }
    if (rucCheck && !rucCheck.valid) {
      setError(rucCheck.error || 'El RUC no es válido.');
      return;
    }
    if (form.razonSocial.trim().length < 1) {
      setError('La razón social es obligatoria.');
      return;
    }
    if (!form.dirMatriz.trim()) {
      setError('La dirección de la matriz es obligatoria.');
      return;
    }
    if (!/^\d{3}$/.test(form.establecimiento.trim()) || !/^\d{3}$/.test(form.puntoEmision.trim())) {
      setError('El establecimiento y el punto de emisión deben tener exactamente 3 dígitos (ej. 001).');
      return;
    }
    if (form.email && !isEmail(form.email)) {
      setError('El correo de la empresa no tiene un formato válido.');
      return;
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(form.color)) {
      setError('El color debe ser hexadecimal (ej. #0071e3).');
      return;
    }
    const toNum = (v) => Number(v);
    const payload = {
      ruc,
      razonSocial: form.razonSocial.trim(),
      nombreComercial: form.nombreComercial.trim(),
      dirMatriz: form.dirMatriz.trim(),
      establecimiento: form.establecimiento.trim(),
      puntoEmision: form.puntoEmision.trim(),
      direccionEstablecimiento: form.direccionEstablecimiento.trim(),
      regimen: form.regimen,
      ambienteSRI: form.ambienteSRI,
      email: form.email.trim(),
      phone: form.phone.trim(),
      website: form.website.trim(),
      activityCode: form.activityCode.trim(),
      activityDescription: form.activityDescription.trim(),
      contribuyenteEspecial: form.contribuyenteEspecial.trim(),
      agenteRetencion: form.agenteRetencion.trim(),
      color: form.color,
      logoUrl: form.logoUrl.trim(),
      logoBase64: form.logoBase64 || '',
      obligadoContabilidad: form.obligadoContabilidad,
      address: {
        provincia: form.address.provincia.trim(),
        canton: form.address.canton.trim(),
        parroquia: form.address.parroquia.trim(),
        callePrincipal: form.address.callePrincipal.trim(),
        numero: form.address.numero.trim(),
        calleSecundaria: form.address.calleSecundaria.trim(),
        referencia: form.address.referencia.trim(),
      },
      settings: {
        defaultTaxRate: toNum(form.settings.defaultTaxRate),
        defaultRetentionRent: toNum(form.settings.defaultRetentionRent),
        defaultRetentionIva: toNum(form.settings.defaultRetentionIva),
        sendOverdueEmail: Boolean(form.settings.sendOverdueEmail),
        overdueEmailDays: toNum(form.settings.overdueEmailDays),
        invoicePrefix: (form.settings.invoicePrefix || '').trim(),
      },
    };
    setSaving(true);
    try {
      const { data } = await api.put(`/companies/${activeCompany._id}`, payload);
      updateCompanyLocal(data);
      draft.clear();
      toast.success('Datos de la empresa actualizados.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async () => {
    setDeleting(true);
    try {
      await removeCompany(activeCompany);
      setConfirmDelete(false);
      navigate('/empresas', { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  if (!activeCompany) return null;

  return (
    <>
      {ro && (
        <Alert tone="warning" title="Modo solo lectura" style={{ marginBottom: 14 }}>
          Solo el propietario o un administrador de la empresa puede modificar los datos fiscales y de configuración.
        </Alert>
      )}

      <form onSubmit={save} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}
        <DraftNotice
          restored={draft.restored}
          savedAt={draft.savedAt}
          onDiscard={canManage ? discardCompanyDraft : undefined}
        />

        <Card style={{ marginBottom: 16 }}>
          <div className="card-header bordered">
            <div>
              <h2 className="card-title">Identificación fiscal y tributaria</h2>
              <p className="card-subtitle">Datos que se imprimen en los comprobantes electrónicos (RIDE, XML) y se reportan al SRI.</p>
            </div>
          </div>
          <CardBody>
            <div className="form-grid">
              <Field
                label="RUC"
                required
                hint="13 dígitos del Registro Único de Contribuyentes. Debe ser un RUC ecuatoriano válido y estar activo en el SRI."
                error={rucCheck && !rucCheck.valid ? rucCheck.error : undefined}
              >
                <div className="row gap-8">
                  <Input
                    value={form.ruc}
                    onChange={(e) => { set('ruc', onlyDigits(e.target.value).slice(0, 13)); setRucCheck(null); }}
                    onBlur={checkRuc}
                    placeholder="1314899178001"
                    inputMode="numeric"
                    maxLength={13}
                    disabled={ro}
                    error={form.ruc.length > 0 && form.ruc.length !== 13}
                  />
                  {rucCheck?.valid && <CheckCircle2 size={18} style={{ color: 'var(--success)', flexShrink: 0 }} />}
                </div>
              </Field>
              <Field
                label="Razón social"
                required
                hint="Nombre legal o denominación registrada en el SRI. Se muestra en el RIDE y en el XML como nombre del emisor."
              >
                <Input value={form.razonSocial} onChange={(e) => set('razonSocial', e.target.value)} maxLength={300} disabled={ro} placeholder="Ej. Ozaeta's Electronics" />
              </Field>
              <Field
                label="Nombre comercial"
                optional
                hint="Nombre con el que se conoce públicamente a la empresa. Si se deja vacío se usa la razón social."
              >
                <Input value={form.nombreComercial} onChange={(e) => set('nombreComercial', e.target.value)} maxLength={300} disabled={ro} />
              </Field>
              <Field
                label="Régimen tributario"
                required
                hint="Régimen al que pertenece la empresa. Determina obligaciones de contabilidad, retenciones y facturación. RIMPE – Negocio Popular suele emitir notas de venta."
              >
                <Select
                  value={form.regimen}
                  onChange={(e) => {
                    const value = e.target.value;
                    draft.revive();
                    setForm((prev) => ({
                      ...prev,
                      regimen: value,
                      obligadoContabilidad: value === 'general' ? prev.obligadoContabilidad : false,
                    }));
                  }}
                  disabled={ro}
                >
                  {REGIMENES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </Select>
              </Field>
              <Field
                label="Ambiente del SRI"
                required
                hint="Pruebas (1): comprobantes de capacitación sin validez fiscal. Producción (2): comprobantes reales enviados y autorizados por el SRI."
              >
                <Select value={form.ambienteSRI} onChange={(e) => set('ambienteSRI', e.target.value)} disabled={ro}>
                  <option value="1">1 · Pruebas (desarrollo)</option>
                  <option value="2">2 · Producción (comprobantes reales)</option>
                </Select>
              </Field>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <Checkbox
                  label="Obligado a llevar contabilidad"
                  description="Marca si la empresa debe llevar contabilidad formal según el SRI. Se informa en el XML de los comprobantes."
                  checked={form.obligadoContabilidad}
                  onChange={(v) => set('obligadoContabilidad', v)}
                  disabled={ro || form.regimen !== 'general'}
                />
              </div>
              <Field
                label="Contribuyente especial"
                optional
                hint="Número de resolución que acredita como contribuyente especial (si aplica). Se incluye en el RIDE."
              >
                <Input value={form.contribuyenteEspecial} onChange={(e) => set('contribuyenteEspecial', e.target.value)} maxLength={20} disabled={ro} />
              </Field>
              <Field
                label="Agente de retención"
                optional
                hint="Número de resolución que acredita como agente de retención (si aplica). Habilita la emisión de comprobantes de retención."
              >
                <Input value={form.agenteRetencion} onChange={(e) => set('agenteRetencion', e.target.value)} maxLength={20} disabled={ro} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <div className="card-header bordered">
            <div>
              <h2 className="card-title">Numeración y dirección</h2>
              <p className="card-subtitle">Establecimiento, punto de emisión y direcciones de la empresa.</p>
            </div>
          </div>
          <CardBody>
            <div className="form-grid-3">
              <Field
                label="Establecimiento"
                required
                hint="Código de 3 dígitos del establecimiento donde se emiten los comprobantes (ej. 001). Forma parte de la serie de facturación."
              >
                <Input
                  value={form.establecimiento}
                  onChange={(e) => set('establecimiento', onlyDigits(e.target.value).slice(0, 3))}
                  inputMode="numeric"
                  maxLength={3}
                  disabled={ro}
                  error={form.establecimiento.length > 0 && form.establecimiento.length !== 3}
                />
              </Field>
              <Field
                label="Punto de emisión"
                required
                hint="Código de 3 dígitos del punto de emisión (caja o sucursal interna, ej. 001). Se usa junto al establecimiento."
              >
                <Input
                  value={form.puntoEmision}
                  onChange={(e) => set('puntoEmision', onlyDigits(e.target.value).slice(0, 3))}
                  inputMode="numeric"
                  maxLength={3}
                  disabled={ro}
                  error={form.puntoEmision.length > 0 && form.puntoEmision.length !== 3}
                />
              </Field>
              <Field
                label="Código de actividad económica"
                optional
                hint="Código CIIU/actividad económica del SRI (ej. 47510). Se puede indicar en los comprobantes."
              >
                <Input value={form.activityCode} onChange={(e) => set('activityCode', e.target.value)} maxLength={10} disabled={ro} />
              </Field>
              <Field
                label="Dirección de la matriz"
                required
                hint="Dirección fiscal registrada en el SRI para la casa matriz. Se imprime en los comprobantes."
                className="span-2"
              >
                <Input value={form.dirMatriz} onChange={(e) => set('dirMatriz', e.target.value)} maxLength={500} disabled={ro} placeholder="Ej. Av. Amazonas N34-120 y Av. Naciones Unidas, Quito" />
              </Field>
              <Field
                label="Dirección del establecimiento"
                optional
                hint="Dirección del local o sucursal emisora. Si se deja vacía se utiliza la dirección de la matriz."
              >
                <Input value={form.direccionEstablecimiento} onChange={(e) => set('direccionEstablecimiento', e.target.value)} maxLength={500} disabled={ro} />
              </Field>
              <Field
                label="Actividad económica (descripción)"
                optional
                hint="Descripción legible de la actividad principal de la empresa (máx. 500 caracteres)."
                className="span-2"
              >
                <Input value={form.activityDescription} onChange={(e) => set('activityDescription', e.target.value)} maxLength={500} disabled={ro} />
              </Field>
            </div>

            <div className="divider" />
            <div className="form-section-title">Dirección detallada (opcional)</div>
            <div className="form-section-desc">Datos geográficos y de ubicación que pueden usarse para reportes internos o documentos impresos.</div>
            <div className="form-grid-3">
              <Field label="Provincia" optional hint="Código de 2 dígitos de la provincia (ej. 17 = Pichincha, 09 = Guayas).">
                <Input value={form.address.provincia} onChange={(e) => setAddress('provincia', e.target.value)} maxLength={2} disabled={ro} />
              </Field>
              <Field label="Cantón" optional hint="Nombre del cantón (ej. Quito).">
                <Input value={form.address.canton} onChange={(e) => setAddress('canton', e.target.value)} maxLength={100} disabled={ro} />
              </Field>
              <Field label="Parroquia" optional hint="Nombre de la parroquia (ej. Iñaquito).">
                <Input value={form.address.parroquia} onChange={(e) => setAddress('parroquia', e.target.value)} maxLength={100} disabled={ro} />
              </Field>
              <Field label="Calle principal" optional hint="Calle principal de la dirección detallada.">
                <Input value={form.address.callePrincipal} onChange={(e) => setAddress('callePrincipal', e.target.value)} maxLength={200} disabled={ro} />
              </Field>
              <Field label="Número" optional hint="Número de casa o edificio (ej. N34-120).">
                <Input value={form.address.numero} onChange={(e) => setAddress('numero', e.target.value)} maxLength={20} disabled={ro} />
              </Field>
              <Field label="Calle secundaria" optional hint="Calle intersección o secundaria.">
                <Input value={form.address.calleSecundaria} onChange={(e) => setAddress('calleSecundaria', e.target.value)} maxLength={200} disabled={ro} />
              </Field>
              <Field label="Referencia" optional hint="Indicaciones adicionales para ubicar el domicilio (máx. 300 caracteres)." className="span-3">
                <Input value={form.address.referencia} onChange={(e) => setAddress('referencia', e.target.value)} maxLength={300} disabled={ro} />
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <div className="card-header bordered">
            <div>
              <h2 className="card-title">Contacto y apariencia</h2>
              <p className="card-subtitle">Datos de contacto visibles en documentos y personalización visual de la empresa.</p>
            </div>
          </div>
          <CardBody>
            <div className="form-grid">
              <Field label="Correo electrónico" optional hint="Correo de contacto de la empresa. Se usa para notificaciones y puede aparecer en el RIDE.">
                <Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} maxLength={200} disabled={ro} placeholder="contabilidad@empresa.com" />
              </Field>
              <Field label="Teléfono" optional hint="Teléfono de contacto de la empresa (máx. 30 caracteres).">
                <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} maxLength={30} disabled={ro} placeholder="Ej. 02 123 4567" />
              </Field>
              <Field label="Sitio web" optional hint="Dirección web de la empresa (ej. https://miempresa.com).">
                <Input value={form.website} onChange={(e) => set('website', e.target.value)} maxLength={300} disabled={ro} placeholder="https://…" />
              </Field>
              <div className="field span-2">
                <label className="field-label">
                  Logotipo o icono de la empresa <span className="optional">Opcional</span>
                </label>
                <ImagePicker
                  kind="logo"
                  value={{ url: form.logoUrl, base64: form.logoBase64 }}
                  onChange={({ url, base64 }) => {
                    draft.revive();
                    setForm((prev) => ({ ...prev, logoUrl: url, logoBase64: base64 }));
                  }}
                  disabled={ro}
                  fallback={initials(form.nombreComercial || form.razonSocial || '?')}
                  description="Sube un logo desde tu dispositivo (PNG o JPG) o elige un icono del sistema. Se incrusta automáticamente en el RIDE de facturas, notas de crédito/débito y guías de remisión, y se muestra en la barra lateral y en las tarjetas de empresa."
                />
              </div>
              <Field
                label="Color de la empresa"
                hint="Color de identificación visual en la aplicación (formato hexadecimal #RRGGBB)."
              >
                <div className="row gap-8">
                  <Input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(form.color) ? form.color : '#0071e3'}
                    onChange={(e) => set('color', e.target.value)}
                    disabled={ro}
                    style={{ width: 64, padding: 3, height: 38 }}
                  />
                  <Input value={form.color} onChange={(e) => set('color', e.target.value)} maxLength={7} disabled={ro} />
                </div>
              </Field>
            </div>
          </CardBody>
        </Card>

        <Card style={{ marginBottom: 16 }}>
          <div className="card-header bordered">
            <div>
              <h2 className="card-title">Configuración de facturación y contabilidad</h2>
              <p className="card-subtitle">Valores por defecto que agilizan la creación de comprobantes y el control de vencimientos.</p>
            </div>
            <Badge tone="neutral"><SlidersHorizontal size={11} /> Preferencias</Badge>
          </div>
          <CardBody>
            <div className="form-grid-3">
              <Field
                label="Tarifa de IVA por defecto (%)"
                hint="Porcentaje de IVA que se precarga en las líneas de facturas y notas (en Ecuador, tarifa general actual 15%). Rango 0–100."
              >
                <Input type="number" min="0" max="100" step="0.01" value={form.settings.defaultTaxRate} onChange={(e) => setSetting('defaultTaxRate', e.target.value)} disabled={ro} />
              </Field>
              <Field
                label="Retención de renta por defecto (%)"
                hint="Porcentaje inicial sugerido al crear comprobantes de retención (ej. 1.75% para servicios). Rango 0–100."
              >
                <Input type="number" min="0" max="100" step="0.01" value={form.settings.defaultRetentionRent} onChange={(e) => setSetting('defaultRetentionRent', e.target.value)} disabled={ro} />
              </Field>
              <Field
                label="Retención de IVA por defecto (%)"
                hint="Porcentaje de IVA que se retiene por defecto: 30, 70 o 100 según el tipo de contribuyente y operación."
              >
                <Select value={String(form.settings.defaultRetentionIva)} onChange={(e) => setSetting('defaultRetentionIva', e.target.value)} disabled={ro}>
                  <option value="30">30%</option>
                  <option value="70">70%</option>
                  <option value="100">100%</option>
                </Select>
              </Field>
              <Field
                label="Prefijo de facturación"
                optional
                hint="Prefijo opcional para numeración personalizada (máx. 10 caracteres). No reemplaza la serie SRI establecimiento-punto de emisión."
              >
                <Input value={form.settings.invoicePrefix} onChange={(e) => setSetting('invoicePrefix', e.target.value)} maxLength={10} disabled={ro} />
              </Field>
              <Field
                label="Días de aviso por vencimiento"
                hint="Número de días antes o después del vencimiento para enviar alertas de facturas por cobrar (0–90)."
              >
                <Input type="number" min="0" max="90" step="1" value={form.settings.overdueEmailDays} onChange={(e) => setSetting('overdueEmailDays', e.target.value)} disabled={ro} />
              </Field>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <Checkbox
                  label="Enviar correos por facturas vencidas"
                  description="Activa el envío de recordatorios automáticos cuando una factura supera la fecha de vencimiento configurada."
                  checked={Boolean(form.settings.sendOverdueEmail)}
                  onChange={(v) => setSetting('sendOverdueEmail', v)}
                  disabled={ro}
                />
              </div>
            </div>

            {canManage && (
              <div className="row gap-8" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
                <Button variant="secondary" type="button" onClick={discardCompanyDraft} disabled={saving}>
                  Descartar cambios
                </Button>
                <Button variant="primary" type="submit" icon={Save} loading={saving}>
                  Guardar datos de la empresa
                </Button>
              </div>
            )}
          </CardBody>
        </Card>
      </form>

      <SriPortalVerify />

      {isOwner && (
        <Card>
          <div className="card-header bordered">
            <div>
              <h2 className="card-title">Zona peligrosa</h2>
              <p className="card-subtitle">Acciones irreversibles sobre la empresa activa.</p>
            </div>
            <Badge tone="danger"><AlertTriangle size={11} /> Solo propietario</Badge>
          </div>
          <CardBody>
            <div className="row between" style={{ gap: 16, flexWrap: 'wrap' }}>
              <div style={{ maxWidth: 620 }}>
                <div className="strong" style={{ fontSize: 13 }}>Eliminar empresa</div>
                <div className="small muted" style={{ marginTop: 3, lineHeight: 1.5 }}>
                  Desactiva y elimina lógicamente esta empresa. Solo es posible si no tiene facturas, contactos ni productos asociados.
                  Si tiene datos, desactívala o contacta al soporte. Esta acción no se puede deshacer.
                </div>
              </div>
              <Button variant="danger" icon={Trash2} onClick={() => setConfirmDelete(true)}>
                Eliminar empresa
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      <ConfirmModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={doDelete}
        title={`¿Eliminar la empresa "${activeCompany.razonSocial}"?`}
        message="La empresa se marcará como eliminada y dejarás de tener acceso a ella. Solo se permite si no existen facturas, contactos ni productos. Esta acción no se puede deshacer."
        confirmLabel="Sí, eliminar empresa"
        loading={deleting}
      />
    </>
  );
}

/* ═══════════════════════════ MIEMBROS ═══════════════════════════ */
function MembersTab() {
  const { activeCompany, isOwner, refreshActiveCompany, refreshCompanies } = useCompany();
  const { user } = useAuth();
  const toast = useToast();

  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ email: '', role: 'accountant' });
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    if (!activeCompany?._id) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`/companies/${activeCompany._id}/members`);
      setMembers(data?.members || []);
    } catch (err) {
      setError(errorMessage(err));
      setMembers([]);
    } finally {
      setLoading(false);
    }
  }, [activeCompany?._id]);

  useEffect(() => { load(); }, [load]);

  const addMember = async (e) => {
    e.preventDefault();
    setAddError('');
    const email = form.email.trim().toLowerCase();
    if (!isEmail(email)) {
      setAddError('Ingresa un correo electrónico válido del usuario que ya existe en el sistema.');
      return;
    }
    setAdding(true);
    try {
      const { data } = await api.post(`/companies/${activeCompany._id}/members`, { email, role: form.role });
      toast.success(data?.message || 'Miembro añadido correctamente.');
      setForm({ email: '', role: 'accountant' });
      await load();
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAdding(false);
    }
  };

  const updateMember = async (member, patch) => {
    const uid = member.user?._id || member.user;
    setBusy(`u-${uid}`);
    try {
      await api.patch(`/companies/${activeCompany._id}/members/${uid}`, patch);
      toast.success('Miembro actualizado.');
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const doConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      if (confirm.type === 'remove') {
        await api.delete(`/companies/${activeCompany._id}/members/${confirm.uid}`);
        toast.success('Miembro eliminado de la empresa.');
      } else if (confirm.type === 'transfer') {
        const { data } = await api.post(`/companies/${activeCompany._id}/transfer-ownership`, {
          newOwnerUserId: confirm.uid,
        });
        toast.success(data?.message || 'Propiedad transferida correctamente.');
        await Promise.all([refreshActiveCompany(), refreshCompanies()]);
      }
      setConfirm(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <>
      {!isOwner && (
        <Alert tone="info" style={{ marginBottom: 14 }}>
          Solo el propietario de la empresa puede añadir, modificar, desactivar o eliminar miembros y transferir la propiedad. Aquí puedes consultar el equipo actual.
        </Alert>
      )}

      {isOwner && (
        <Card style={{ marginBottom: 16 }}>
          <div className="card-header bordered">
            <div>
              <h2 className="card-title">Añadir miembro al equipo</h2>
              <p className="card-subtitle">El usuario debe existir previamente en el sistema (un administrador global lo crea desde «Usuarios»).</p>
            </div>
            <Badge tone="info"><UserPlus size={11} /> Solo propietario</Badge>
          </div>
          <CardBody>
            {addError && <Alert tone="danger" style={{ marginBottom: 14 }}>{addError}</Alert>}
            <form onSubmit={addMember} noValidate>
              <div className="form-grid">
                <Field
                  label="Correo electrónico del usuario"
                  required
                  hint="Email de una cuenta activa ya registrada. Si el usuario no existe, pide a un administrador del sistema que lo cree primero."
                >
                  <Input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="contador@empresa.com"
                    maxLength={200}
                  />
                </Field>
                <Field
                  label="Rol en la empresa"
                  required
                  hint="Administrador: gestiona la empresa, configuración y datos operativos; no administra miembros ni transfiere la propiedad. Contador: emite comprobantes, contabiliza, concilia y genera reportes. Asistente: apoyo operativo y consulta, sin emitir comprobantes ni asientos."
                >
                  <Select value={form.role} onChange={(e) => setForm((p) => ({ ...p, role: e.target.value }))}>
                    {COMPANY_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </Select>
                </Field>
              </div>
              <div style={{ marginTop: 14 }}>
                <Button variant="primary" type="submit" icon={UserPlus} loading={adding}>
                  Añadir miembro
                </Button>
              </div>
            </form>
          </CardBody>
        </Card>
      )}

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <Card>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Equipo de la empresa</h2>
            <p className="card-subtitle">Usuarios con acceso a {activeCompany?.nombreComercial || activeCompany?.razonSocial}. El propietario siempre tiene control total.</p>
          </div>
          <div className="row gap-8">
            <Badge tone="neutral">{plural(members.length, 'miembro', 'miembros')}</Badge>
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={load} loading={loading}>Actualizar</Button>
          </div>
        </div>
        {loading ? (
          <div className="loading-inline"><Spinner /> Cargando miembros…</div>
        ) : members.length === 0 ? (
          <EmptyState icon={Users} title="Sin miembros" description="No se encontraron miembros para esta empresa." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Correo</th>
                  <th>Rol</th>
                  <th>Estado</th>
                  <th style={{ width: 180 }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => {
                  const uid = m.user?._id || m.user;
                  const isSelf = String(uid) === String(user?.id);
                  const active = m.isOwner ? true : m.active !== false;
                  return (
                    <tr key={uid}>
                      <td>
                        <div className="row gap-8">
                          <UserAvatar
                            user={{ name: m.user?.name, email: m.user?.email, avatarUrl: m.user?.avatarUrl, avatarBase64: m.user?.avatarBase64 }}
                            size={30}
                            style={{ fontSize: 11 }}
                          />
                          <div>
                            <span className="strong" style={{ fontWeight: 550 }}>{m.user?.name || 'Usuario'}</span>
                            {isSelf && <span className="sub">Tú</span>}
                          </div>
                        </div>
                      </td>
                      <td className="small muted">{m.user?.email || '—'}</td>
                      <td>
                        {m.isOwner ? (
                          <Badge tone="purple"><ShieldCheck size={11} /> Propietario</Badge>
                        ) : isOwner ? (
                          <Select
                            value={m.role || 'accountant'}
                            onChange={(e) => updateMember(m, { role: e.target.value })}
                            disabled={busy === `u-${uid}`}
                            aria-label={`Rol de ${m.user?.name || 'miembro'}`}
                            style={{ minWidth: 140 }}
                          >
                            {COMPANY_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                          </Select>
                        ) : (
                          <Badge tone="neutral">{companyRoleLabel(m.role)}</Badge>
                        )}
                      </td>
                      <td>
                        <Badge tone={active ? 'success' : 'warning'}>{active ? 'Activo' : 'Inactivo'}</Badge>
                      </td>
                      <td>
                        <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                          {isOwner && !m.isOwner && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => updateMember(m, { active: !active })}
                                loading={busy === `u-${uid}`}
                                title={active ? 'Desactivar miembro' : 'Reactivar miembro'}
                              >
                                {active ? 'Desactivar' : 'Activar'}
                              </Button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title="Transferir propiedad"
                                aria-label="Transferir propiedad"
                                disabled={!active}
                                onClick={() => setConfirm({ type: 'transfer', uid, name: m.user?.name || m.user?.email })}
                              >
                                <ArrowRightLeft size={15} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon"
                                title="Eliminar miembro"
                                aria-label="Eliminar miembro"
                                onClick={() => setConfirm({ type: 'remove', uid, name: m.user?.name || m.user?.email })}
                              >
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                          {!isOwner && <span className="xsmall muted">Solo lectura</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card style={{ marginTop: 16 }}>
        <CardBody>
          <div className="form-section-title" style={{ marginBottom: 8 }}>
            <InfoGrid
              items={[
                { label: 'Propietario', value: 'Control total, gestión de miembros y transferencia de propiedad.' },
                { label: 'Administrador', value: 'Gestiona empresa, configuración y datos operativos; no administra miembros.' },
                { label: 'Contador', value: 'Emite comprobantes, registra asientos, concilia bancos y descarga reportes.' },
                { label: 'Asistente', value: 'Apoyo operativo y consulta; sin permisos de emisión ni contabilidad.' },
              ]}
            />
          </div>
        </CardBody>
      </Card>

      <ConfirmModal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={doConfirm}
        title={
          confirm?.type === 'transfer'
            ? `¿Transferir la propiedad a ${confirm.name}?`
            : confirm ? `¿Eliminar a ${confirm.name} de la empresa?` : '¿Confirmar?'
        }
        message={
          confirm?.type === 'transfer'
            ? 'El miembro seleccionado pasará a ser el propietario de la empresa con control total. Tú pasarás a tener rol de administrador y ya no podrás gestionar miembros ni transferir la propiedad. Esta acción no se puede deshacer por ti mismo.'
            : 'El usuario perderá el acceso a esta empresa. Puedes volver a añadirlo más adelante con su correo electrónico. Sus datos históricos se conservan.'
        }
        confirmLabel={confirm?.type === 'transfer' ? 'Sí, transferir propiedad' : 'Sí, eliminar miembro'}
        loading={confirmBusy}
      />
    </>
  );
}

/* ═══════════════════════════ PREFERENCIAS ═══════════════════════════ */
const LANGUAGES = [
  { value: 'es', label: 'Español' },
  { value: 'en', label: 'English' },
  { value: 'pt', label: 'Português' },
];

const DATE_FORMATS = [
  { value: 'dd/mm/yyyy', label: 'dd/mm/aaaa (ej. 31/12/2026)' },
  { value: 'mm/dd/yyyy', label: 'mm/dd/aaaa (ej. 12/31/2026)' },
  { value: 'yyyy-mm-dd', label: 'aaaa-mm-dd (ej. 2026-12-31)' },
];

const THEME_PREFS = [
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Oscuro' },
  { value: 'auto', label: 'Automático (sistema)' },
];

const NOTIFICATION_FIELDS = [
  { key: 'email', label: 'Notificaciones por correo electrónico', desc: 'Habilita el envío de avisos importantes a tu correo registrado.' },
  { key: 'invoiceOverdue', label: 'Facturas vencidas', desc: 'Avisa cuando una factura supera su fecha de vencimiento sin pago completo.' },
  { key: 'invoicePaid', label: 'Facturas pagadas', desc: 'Notifica cuando una factura recibe un pago o se marca como pagada.' },
  { key: 'lowStock', label: 'Stock bajo', desc: 'Alerta cuando un producto alcanza o baja de su stock mínimo.' },
  { key: 'sriRejected', label: 'Comprobantes rechazados por el SRI', desc: 'Avisa cuando el SRI devuelve o rechaza un comprobante electrónico.' },
  { key: 'weeklySummary', label: 'Resumen semanal', desc: 'Resumen periódico de la actividad de la empresa cada semana.' },
  { key: 'monthlyReport', label: 'Reporte mensual', desc: 'Resumen mensual con indicadores contables y tributarios.' },
];

const DEFAULT_PREFS = {
  language: 'es',
  theme: 'light',
  timezone: 'America/Guayaquil',
  currency: 'USD',
  dateFormat: 'dd/mm/yyyy',
  defaultCompanyId: '',
};

const DEFAULT_NOTIFS = {
  email: true,
  invoiceOverdue: true,
  invoicePaid: true,
  lowStock: true,
  sriRejected: true,
  weeklySummary: false,
  monthlyReport: false,
};

function PreferencesTab() {
  const { user, updateUserLocal } = useAuth();
  const { companies } = useCompany();
  const { setTheme } = useTheme();
  const toast = useToast();

  const [prefs, setPrefs] = useState(() => ({ ...DEFAULT_PREFS, ...(user?.preferences || {}) }));
  const [notifs, setNotifs] = useState(() => ({ ...DEFAULT_NOTIFS, ...(user?.notifications || {}) }));
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsError, setPrefsError] = useState('');
  const [savingNotifs, setSavingNotifs] = useState(false);
  const [notifsError, setNotifsError] = useState('');

  const [inApp, setInApp] = useState([]);
  const [unread, setUnread] = useState(0);
  const [notifLoading, setNotifLoading] = useState(true);
  const [notifError, setNotifError] = useState('');
  const [marking, setMarking] = useState('');

  useEffect(() => {
    setPrefs({ ...DEFAULT_PREFS, ...(user?.preferences || {}) });
    setNotifs({ ...DEFAULT_NOTIFS, ...(user?.notifications || {}) });
  }, [user?.id, user?.preferences, user?.notifications]);

  const loadInApp = useCallback(async () => {
    setNotifLoading(true);
    setNotifError('');
    try {
      const { data } = await api.get('/auth/me/notifications');
      setInApp(data?.data || []);
      setUnread(data?.unreadCount || 0);
    } catch (err) {
      setNotifError(errorMessage(err));
      setInApp([]);
    } finally {
      setNotifLoading(false);
    }
  }, []);

  useEffect(() => { loadInApp(); }, [loadInApp]);

  const markRead = async (n) => {
    if (n.read) return;
    setMarking(String(n._id));
    try {
      await api.patch(`/auth/me/notifications/${n._id}/read`);
      setInApp((prev) => prev.map((x) => (x._id === n._id ? { ...x, read: true, readAt: new Date().toISOString() } : x)));
      setUnread((u) => Math.max(0, u - 1));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setMarking('');
    }
  };

  const savePrefs = async (e) => {
    e.preventDefault();
    setPrefsError('');
    const defaultCompanyId = prefs.defaultCompanyId ? String(prefs.defaultCompanyId) : undefined;
    if (!prefs.timezone.trim()) {
      setPrefsError('Ingresa una zona horaria válida.');
      return;
    }
    if (!/^[A-Za-z]{3}$/.test(prefs.currency.trim())) {
      setPrefsError('La moneda debe ser un código ISO de 3 letras (ej. USD).');
      return;
    }
    const payload = {
      language: prefs.language,
      theme: prefs.theme,
      timezone: prefs.timezone.trim(),
      currency: prefs.currency.trim().toUpperCase(),
      dateFormat: prefs.dateFormat,
      defaultCompanyId: prefs.defaultCompanyId ? String(prefs.defaultCompanyId) : null,
    };
    setSavingPrefs(true);
    try {
      const { data } = await api.patch('/auth/me/preferences', payload);
      const next = data?.preferences || payload;
      updateUserLocal({ preferences: next });
      setPrefs({ ...DEFAULT_PREFS, ...next });
      setTheme(next.theme);
      toast.success('Preferencias guardadas.');
    } catch (err) {
      setPrefsError(errorMessage(err));
    } finally {
      setSavingPrefs(false);
    }
  };

  const saveNotifs = async (e) => {
    e.preventDefault();
    setNotifsError('');
    setSavingNotifs(true);
    try {
      const { data } = await api.patch('/auth/me/notifications', notifs);
      const next = data?.notifications || notifs;
      updateUserLocal({ notifications: next });
      setNotifs({ ...DEFAULT_NOTIFS, ...next });
      toast.success('Preferencias de notificación guardadas.');
    } catch (err) {
      setNotifsError(errorMessage(err));
    } finally {
      setSavingNotifs(false);
    }
  };

  return (
    <>
      <Card style={{ marginBottom: 16 }}>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Preferencias de la cuenta</h2>
            <p className="card-subtitle">Personaliza el idioma, tema, zona horaria, formato de fechas y empresa predeterminada.</p>
          </div>
          <Badge tone="neutral"><Palette size={11} /> Experiencia</Badge>
        </div>
        <CardBody>
          {prefsError && <Alert tone="danger" style={{ marginBottom: 14 }}>{prefsError}</Alert>}
          <form onSubmit={savePrefs} noValidate>
            <div className="form-grid-3">
              <Field label="Idioma" hint="Idioma preferido de la interfaz. Actualmente la aplicación está optimizada en español.">
                <Select value={prefs.language} onChange={(e) => setPrefs((p) => ({ ...p, language: e.target.value }))}>
                  {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </Select>
              </Field>
              <Field label="Tema de la interfaz" hint="Apariencia visual: claro, oscuro o automático según la configuración de tu sistema operativo.">
                <Select value={prefs.theme} onChange={(e) => setPrefs((p) => ({ ...p, theme: e.target.value }))}>
                  {THEME_PREFS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </Select>
              </Field>
              <Field label="Formato de fecha" hint="Forma en que se muestran las fechas en la aplicación (día/mes/año, mes/día/año o año-mes-día).">
                <Select value={prefs.dateFormat} onChange={(e) => setPrefs((p) => ({ ...p, dateFormat: e.target.value }))}>
                  {DATE_FORMATS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </Select>
              </Field>
              <Field label="Zona horaria" hint="Identificador de zona horaria IANA (ej. America/Guayaquil). Se usa para interpretar fechas y horas.">
                <Input value={prefs.timezone} onChange={(e) => setPrefs((p) => ({ ...p, timezone: e.target.value }))} placeholder="America/Guayaquil" maxLength={60} />
              </Field>
              <Field label="Moneda" hint="Código ISO de 3 letras de la moneda de visualización (Ecuador usa USD).">
                <Input
                  value={prefs.currency}
                  onChange={(e) => setPrefs((p) => ({ ...p, currency: e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) }))}
                  placeholder="USD"
                  maxLength={3}
                />
              </Field>
              <Field label="Empresa predeterminada" hint="Empresa que se preseleccionará al iniciar sesión si tienes acceso. Puedes cambiarla desde el selector de empresas.">
                <Select value={prefs.defaultCompanyId || ''} onChange={(e) => setPrefs((p) => ({ ...p, defaultCompanyId: e.target.value }))}>
                  <option value="">Ninguna (elegir cada vez)</option>
                  {companies.map((c) => (
                    <option key={c._id} value={c._id}>{c.nombreComercial || c.razonSocial}</option>
                  ))}
                </Select>
              </Field>
            </div>
            <div style={{ marginTop: 16 }}>
              <Button variant="primary" type="submit" icon={Save} loading={savingPrefs}>
                Guardar preferencias
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card style={{ marginBottom: 16 }}>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Notificaciones</h2>
            <p className="card-subtitle">Elige qué eventos deseas recibir por correo electrónico y en la aplicación.</p>
          </div>
          <Badge tone="neutral"><Bell size={11} /> Alertas</Badge>
        </div>
        <CardBody>
          {notifsError && <Alert tone="danger" style={{ marginBottom: 14 }}>{notifsError}</Alert>}
          <form onSubmit={saveNotifs} noValidate>
            <div className="col gap-8" style={{ gap: 14 }}>
              {NOTIFICATION_FIELDS.map((f) => (
                <Switch
                  key={f.key}
                  label={f.label}
                  description={f.desc}
                  checked={Boolean(notifs[f.key])}
                  onChange={(v) => setNotifs((p) => ({ ...p, [f.key]: v }))}
                />
              ))}
            </div>
            <div style={{ marginTop: 16 }}>
              <Button variant="primary" type="submit" icon={Save} loading={savingNotifs}>
                Guardar preferencias de notificación
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Notificaciones recientes</h2>
            <p className="card-subtitle">Últimos avisos generados por el sistema para tu cuenta{unread > 0 ? ` · ${unread} sin leer` : ''}.</p>
          </div>
          <Button variant="secondary" size="sm" icon={RefreshCw} onClick={loadInApp} loading={notifLoading}>
            Actualizar
          </Button>
        </div>
        <CardBody>
          {notifError && <Alert tone="danger" style={{ marginBottom: 12 }}>{notifError}</Alert>}
          {notifLoading ? (
            <div className="loading-inline"><Spinner /> Cargando notificaciones…</div>
          ) : inApp.length === 0 ? (
            <EmptyState icon={Bell} title="Sin notificaciones" description="No tienes avisos recientes en la aplicación." />
          ) : (
            <div className="col gap-8">
              {inApp.map((n) => (
                <div
                  key={n._id}
                  className="card"
                  style={{
                    padding: '10px 12px',
                    background: n.read ? 'var(--bg-secondary)' : 'var(--accent-soft)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div className="grow" style={{ minWidth: 200 }}>
                    <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                      <span className="strong" style={{ fontSize: 13 }}>{n.title || n.type || 'Notificación'}</span>
                      {!n.read && <Badge tone="info">Nueva</Badge>}
                    </div>
                    <div className="small muted" style={{ marginTop: 3, lineHeight: 1.5 }}>
                      {n.message || n.body || ''}
                    </div>
                    <div className="xsmall tertiary" style={{ marginTop: 4 }}>
                      {formatDateTime(n.createdAt)}
                    </div>
                  </div>
                  {!n.read && (
                    <Button variant="secondary" size="sm" icon={CheckCircle2} loading={marking === String(n._id)} onClick={() => markRead(n)}>
                      Marcar leída
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
    </>
  );
}

/* ═══════════════════════════ PLAN (SUSCRIPCIÓN) ═══════════════════════════ */
function UsageRow({ label, used, limit }) {
  const unlimited = typeof limit === 'number' && limit < 0;
  const safeUsed = Number(used) || 0;
  const pct = unlimited ? 0 : limit > 0 ? Math.min(100, Math.round((safeUsed / limit) * 100)) : 0;
  const tone = unlimited ? 'green' : pct >= 100 ? 'red' : pct >= 80 ? 'orange' : 'blue';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      <div className="row between" style={{ gap: 10 }}>
        <span className="small strong">{label}</span>
        <span className="small muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {safeUsed.toLocaleString('es-EC')} / {unlimited ? 'Ilimitado' : formatLimit(limit)}
        </span>
      </div>
      <ProgressBar value={pct} tone={tone} />
    </div>
  );
}

function PlanTab() {
  const { user, updateUserLocal, refreshUser } = useAuth();
  const { activeCompany } = useCompany();
  const toast = useToast();

  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [targetPlan, setTargetPlan] = useState('');
  const [note, setNote] = useState('');
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState('');

  const currentPlan = info?.plan || user?.plan || null;
  const catalog = (currentPlan && PLAN_BY_ID[currentPlan]) || null;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/auth/me/plan');
      setInfo(data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [activeCompany?._id]);

  useEffect(() => {
    load();
    refreshUser();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const limits = info?.limits || user?.planLimits || NO_PLAN_LIMITS;
  const usage = info?.usage || {};
  const activeUsage = usage.activeCompany;
  const availableUpgrades = PLAN_CATALOG.filter((p) => p.id !== currentPlan);

  useEffect(() => {
    if (targetPlan && targetPlan === currentPlan) {
      setTargetPlan('');
    }
  }, [currentPlan, targetPlan]);

  const requestUpgrade = async () => {
    if (!targetPlan) {
      setRequestError('Selecciona el plan que deseas activar.');
      return;
    }
    setRequesting(true);
    setRequestError('');
    try {
      const { data } = await api.post('/auth/me/upgrade-request', {
        plan: targetPlan,
        note: note.trim(),
      });
      if (data?.user) updateUserLocal(data.user);
      toast.success(data?.message || 'Solicitud enviada.');
      setNote('');
      await load();
    } catch (err) {
      setRequestError(errorMessage(err));
    } finally {
      setRequesting(false);
    }
  };

  return (
    <>
      <Alert tone="info" style={{ marginBottom: 14 }}>
        El plan se aplica a tu cuenta de contador: define cuántas empresas administras y los límites de cada una (usuarios, productos y facturas de venta al mes). Todos los planes son de pago y la activación es manual; no se realizan cobros automáticos.
      </Alert>

      {info && !info.planActive && (
        <Alert tone="warning" title="Cuenta pendiente de activación" style={{ marginBottom: 14 }}>
          Tu cuenta no tiene un plan activo. Mientras no lo actives no podrás crear empresas ni registrar productos o facturas de venta. Solicita un plan Pro o Business y un administrador coordinará el pago.
        </Alert>
      )}

      {user?.upgradeRequestedPlan && (
        <Alert tone="info" title={`Solicitud pendiente: plan ${planName(user.upgradeRequestedPlan)}`} style={{ marginBottom: 14 }}>
          Registramos tu solicitud{user.upgradeRequestedAt ? ` el ${formatDateTime(user.upgradeRequestedAt)}` : ''}. Un administrador activará el plan y se comunicará contigo para coordinar el pago.
        </Alert>
      )}

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <Card style={{ marginBottom: 16 }}>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Plan actual: {catalog ? catalog.name : 'Sin plan activo'}</h2>
            <p className="card-subtitle">
              {catalog
                ? catalog.tagline
                : 'Tu cuenta está pendiente de activación. Elige un plan Pro o Business para comenzar a operar.'}
            </p>
          </div>
          <div className="row gap-8">
            <Badge tone={currentPlan === 'business' ? 'purple' : currentPlan === 'pro' ? 'info' : 'neutral'}>
              <CreditCard size={12} /> {catalog ? `${formatPrice(catalog.price)} USD / mes` : 'Sin plan'}
            </Badge>
            <Button
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={() => { load(); refreshUser(); }}
              loading={loading}
            >
              Actualizar
            </Button>
          </div>
        </div>
        <CardBody>
          {loading && !info ? (
            <div className="loading-inline"><Spinner /> Cargando consumo…</div>
          ) : (
            <div className="form-grid">
              <UsageRow label="Empresas administradas" used={usage.companies || 0} limit={limits.companies} />
              <UsageRow
                label={`Facturas de venta este mes${activeUsage ? ' (empresa activa)' : ''}`}
                used={activeUsage?.invoicesThisMonth ?? usage.invoicesThisMonth ?? 0}
                limit={limits.invoicesPerMonth}
              />
              <UsageRow
                label={`Productos${activeUsage ? ' (empresa activa)' : ''}`}
                used={activeUsage?.products || 0}
                limit={limits.products}
              />
              <UsageRow
                label={`Usuarios${activeUsage ? ' (empresa activa)' : ''}`}
                used={activeUsage?.users || 1}
                limit={limits.users}
              />
            </div>
          )}
          <p className="small muted" style={{ marginTop: 14, marginBottom: 0 }}>
            El límite de facturas de venta es mensual por empresa y se reinicia el primer día de cada mes. Los límites de productos y usuarios corresponden a la empresa activa.
          </p>
        </CardBody>
      </Card>

      {currentPlan !== 'business' && (
        <Card style={{ marginBottom: 16 }}>
          <div className="card-header bordered">
            <div>
              <h2 className="card-title">Mejorar plan</h2>
              <p className="card-subtitle">Elige el plan que necesitas y envía tu solicitud. Un administrador lo activa y coordina el pago contigo.</p>
            </div>
            <Badge tone="info"><Sparkles size={12} /> Activación manual</Badge>
          </div>
          <CardBody>
            {requestError && <Alert tone="danger" style={{ marginBottom: 14 }}>{requestError}</Alert>}
            {user?.role === 'admin' && (
              <Alert tone="info" style={{ marginBottom: 14 }}>
                Como administrador global puedes activar o cambiar el plan de cualquier usuario desde Configuración → Usuarios → Editar usuario.
              </Alert>
            )}
            <div className="form-grid">
              <Field
                label="Plan que deseas"
                required
                hint={`Plan actual: ${catalog ? catalog.name : 'sin plan activo'}. ${PRICE_NOTE}`}
              >
                <Select value={targetPlan} onChange={(e) => setTargetPlan(e.target.value)}>
                  <option value="">Selecciona un plan…</option>
                  {availableUpgrades.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatPrice(p.price)} USD / mes
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Mensaje para el administrador"
                optional
                hint="Cuéntanos cuántas empresas o usuarios necesitas para ayudarte a elegir el plan adecuado."
              >
                <Textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={500}
                  placeholder="Ej. Somos un estudio con 4 empresas y 2 asistentes."
                />
              </Field>
            </div>

            {targetPlan && PLAN_BY_ID[targetPlan] && (
              <div className="card" style={{ marginBottom: 14, background: 'var(--bg-secondary)' }}>
                <CardBody>
                  <div className="row between" style={{ marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
                    <span className="strong">Plan {PLAN_BY_ID[targetPlan].name}</span>
                    <span className="small muted">{formatPrice(PLAN_BY_ID[targetPlan].price)} USD / mes</span>
                  </div>
                  <InfoGrid
                    items={[
                      { label: 'Empresas', value: formatLimit(PLAN_BY_ID[targetPlan].limits.companies) },
                      { label: 'Usuarios por empresa', value: formatLimit(PLAN_BY_ID[targetPlan].limits.users) },
                      { label: 'Facturas de venta al mes', value: formatLimit(PLAN_BY_ID[targetPlan].limits.invoicesPerMonth) },
                      { label: 'Productos por empresa', value: formatLimit(PLAN_BY_ID[targetPlan].limits.products) },
                    ]}
                  />
                </CardBody>
              </div>
            )}

            <Button
              variant="primary"
              icon={Sparkles}
              loading={requesting}
              onClick={requestUpgrade}
            >
              {user?.upgradeRequestedPlan === targetPlan && targetPlan
                ? 'Reenviar solicitud del plan ' + planName(targetPlan)
                : 'Solicitar activación del plan'}
            </Button>
          </CardBody>
        </Card>
      )}

      {currentPlan === 'business' && (
        <Alert tone="success" title="Tienes el plan Business" style={{ marginBottom: 16 }}>
          Tu cuenta no tiene límites de empresas, usuarios, productos ni facturas de venta mensuales. Gracias por confiar en ContadorApp.
        </Alert>
      )}

      <Card>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Comparativa de planes</h2>
            <p className="card-subtitle">Todos los planes incluyen facturación electrónica, contabilidad, inventario, bancos, calendario tributario y reportes.</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Límite</th>
                {PLAN_CATALOG.map((p) => (
                  <th key={p.id} style={{ textAlign: 'center' }}>
                    {p.name}
                    {p.id === currentPlan ? ' · actual' : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ['Empresas administradas', 'companies'],
                ['Usuarios por empresa', 'users'],
                ['Facturas de venta al mes', 'invoicesPerMonth'],
                ['Productos por empresa', 'products'],
              ].map(([label, key]) => (
                <tr key={key}>
                  <td className="strong" style={{ fontWeight: 550 }}>{label}</td>
                  {PLAN_CATALOG.map((p) => (
                    <td key={p.id} style={{ textAlign: 'center' }}>{formatLimit(p.limits[key])}</td>
                  ))}
                </tr>
              ))}
              <tr>
                <td className="strong" style={{ fontWeight: 550 }}>Precio de lanzamiento</td>
                {PLAN_CATALOG.map((p) => (
                  <td key={p.id} style={{ textAlign: 'center' }}>
                    {formatPrice(p.price)} USD / mes
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

/* ═══════════════════════════ USUARIOS (ADMIN GLOBAL) ═══════════════════════════ */
function UserFormModal({ open, onClose, editingUser, currentUserId, onSaved }) {
  const toast = useToast();
  const editing = Boolean(editingUser?._id);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'accountant', plan: 'pro', phone: '', mobile: '', active: true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editing) {
      setForm({
        name: editingUser.name || '',
        email: editingUser.email || '',
        password: '',
        role: editingUser.role || 'accountant',
        plan: editingUser.plan || '',
        phone: editingUser.phone || '',
        mobile: editingUser.mobile || '',
        active: editingUser.active !== false,
      });
    } else {
      setForm({ name: '', email: '', password: '', role: 'accountant', plan: 'pro', phone: '', mobile: '', active: true });
    }
  }, [open, editing, editingUser]);

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.name.trim().length < 2) {
      setError('Ingresa el nombre completo del usuario (mínimo 2 caracteres).');
      return;
    }
    if (!editing) {
      if (!isEmail(form.email)) {
        setError('Ingresa un correo electrónico válido.');
        return;
      }
      const passwordError = validatePassword(form.password);
      if (passwordError) {
        setError(passwordError);
        return;
      }
    }
    if (editing && editingUser._id === currentUserId && !form.active) {
      setError('No puedes desactivar tu propia cuenta.');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const payload = {
          name: form.name.trim(),
          role: form.role,
          plan: form.plan || null,
          phone: form.phone.trim(),
          mobile: form.mobile.trim(),
          active: Boolean(form.active),
        };
        await api.patch(`/auth/users/${editingUser._id}`, payload);
        toast.success((form.plan || null) !== (editingUser.plan || null)
          ? (form.plan
            ? `Usuario actualizado. Plan activado: ${planName(form.plan)}.`
            : 'Usuario actualizado. Cuenta marcada como pendiente de activación.')
          : 'Usuario actualizado correctamente.');
      } else {
        const payload = {
          name: form.name.trim(),
          email: form.email.trim().toLowerCase(),
          password: form.password,
          role: form.role,
          phone: form.phone.trim(),
          mobile: form.mobile.trim(),
        };
        await api.post('/auth/users', payload);
        toast.success('Usuario creado correctamente.');
      }
      onSaved?.();
      onClose?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title={editing ? `Editar usuario · ${editingUser?.name || ''}` : 'Crear usuario del sistema'}
      subtitle={editing ? 'Actualiza los datos, rol y estado del usuario. El correo de acceso no se modifica desde aquí.' : 'Crea una cuenta de acceso al sistema. Luego podrás añadirla como miembro a las empresas.'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="user-admin-form" loading={saving}>
            {editing ? 'Guardar cambios' : 'Crear usuario'}
          </Button>
        </>
      }
    >
      <form id="user-admin-form" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}
        <div className="form-grid">
          <Field label="Nombre completo" required hint="Nombre del usuario para mostrarlo en la aplicación y en la auditoría.">
            <Input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={100} placeholder="Ej. María Pérez" />
          </Field>
          <Field
            label="Correo electrónico"
            required={!editing}
            hint={editing ? 'El correo de inicio de sesión no se puede cambiar desde esta pantalla.' : 'Será el usuario de inicio de sesión. Debe ser único en el sistema.'}
          >
            <Input
              type="email"
              value={form.email}
              onChange={(e) => set('email', e.target.value)}
              disabled={editing}
              placeholder="usuario@empresa.com"
              maxLength={200}
            />
          </Field>
          {!editing && (
            <Field label="Contraseña inicial" required hint={`${PASSWORD_HINT} El usuario podrá cambiarla desde Configuración → Perfil.`}>
              <Input
                type="password"
                value={form.password}
                onChange={(e) => set('password', e.target.value)}
                autoComplete="new-password"
                maxLength={200}
              />
            </Field>
          )}
          <Field
            label="Rol global"
            required
            hint="Administrador del sistema: control total, gestión de usuarios y empresas. Contador: acceso a funciones contables y tributarias. Solo lectura: consulta información sin modificar datos."
          >
            <Select value={form.role} onChange={(e) => set('role', e.target.value)}>
              {GLOBAL_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
          </Field>
          {editing && (
            <Field
              label="Plan comercial"
              hint="Define empresas administradas, usuarios por empresa, productos y facturas de venta al mes. Al cambiarlo se sincronizan las empresas del usuario y se limpia cualquier solicitud pendiente."
            >
              <Select value={form.plan} onChange={(e) => set('plan', e.target.value)}>
                <option value="">Sin plan (pendiente de activación)</option>
                {PLAN_CATALOG.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {formatPrice(p.price)} USD / mes
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Teléfono fijo" optional hint="Teléfono de contacto (opcional, máx. 30 caracteres).">
            <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} maxLength={30} />
          </Field>
          <Field label="Teléfono celular" optional hint="Celular de contacto (opcional, máx. 30 caracteres).">
            <Input value={form.mobile} onChange={(e) => set('mobile', e.target.value)} maxLength={30} />
          </Field>
          {editing && (
            <div className="field span-2" style={{ justifyContent: 'flex-end' }}>
              <Checkbox
                label="Usuario activo"
                description="Si se desactiva, el usuario no podrá iniciar sesión, pero su historial y membresías se conservan. No puedes desactivar tu propia cuenta."
                checked={form.active}
                onChange={(v) => set('active', v)}
                disabled={editingUser._id === currentUserId}
              />
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}

function UsersTab() {
  const { user } = useAuth();
  const toast = useToast();

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ role: '', active: '' });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/auth/users', {
        params: cleanParams({ search: query, role: filters.role, active: filters.active, page, limit }),
      });
      setRows(data?.data || []);
      setTotal(data?.total || 0);
      setPages(data?.pages || 1);
    } catch (err) {
      setError(errorMessage(err));
      setRows([]);
      setTotal(0);
      setPages(1);
    } finally {
      setLoading(false);
    }
  }, [query, filters, page, limit]);

  useEffect(() => { load(); }, [load]);

  const doDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await api.delete(`/auth/users/${confirmDelete._id}`);
      toast.success('Usuario eliminado.');
      setConfirmDelete(null);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirmDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const pendingUpgrades = rows.filter((u) => u.upgradeRequestedPlan);

  return (
    <>
      <Alert tone="info" style={{ marginBottom: 14 }}>
        Como administrador del sistema puedes crear usuarios, asignar roles globales, activarlos o desactivarlos y activar planes comerciales. Para dar acceso a una empresa, añade el usuario como miembro desde la pestaña «Miembros» de esa empresa (requiere ser propietario).
      </Alert>

      {pendingUpgrades.length > 0 && (
        <Alert tone="warning" style={{ marginBottom: 14 }} icon={AlertTriangle}>
          Hay {plural(pendingUpgrades.length, 'solicitud pendiente', 'solicitudes pendientes')} de activación o cambio de plan:{' '}
          {pendingUpgrades.map((u) => `${u.name || u.email} → ${planName(u.upgradeRequestedPlan)}`).join('; ')}.
          Abre «Editar usuario» para activar el plan solicitado. Recuerda coordinar el pago con el cliente.
        </Alert>
      )}

      <Card style={{ marginBottom: 14 }}>
        <CardBody>
          <div className="toolbar" style={{ marginBottom: 0 }}>
            <div style={{ minWidth: 240, flex: 1 }}>
              <SearchInput
                value={search}
                onChange={setSearch}
                onClear={() => setSearch('')}
                placeholder="Buscar usuario por nombre o correo…"
              />
            </div>
            <Select
              value={filters.role}
              onChange={(e) => { setFilters((p) => ({ ...p, role: e.target.value })); setPage(1); }}
              aria-label="Rol global"
            >
              <option value="">Todos los roles</option>
              {GLOBAL_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
            <Select
              value={filters.active}
              onChange={(e) => { setFilters((p) => ({ ...p, active: e.target.value })); setPage(1); }}
              aria-label="Estado"
            >
              <option value="">Todos los estados</option>
              <option value="true">Activos</option>
              <option value="false">Inactivos</option>
            </Select>
            {(filters.role || filters.active) && (
              <Button variant="ghost" size="sm" onClick={() => { setFilters({ role: '', active: '' }); setPage(1); }}>
                Limpiar filtros
              </Button>
            )}
          </div>
        </CardBody>
      </Card>

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <Card>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Usuarios del sistema</h2>
            <p className="card-subtitle">Cuentas globales registradas. La desactivación impide el inicio de sesión sin borrar el historial.</p>
          </div>
          <div className="row gap-8">
            <Badge tone="neutral">{plural(total, 'usuario', 'usuarios')}</Badge>
            <Button variant="secondary" icon={RefreshCw} onClick={load} loading={loading}>Actualizar</Button>
            <Button variant="primary" icon={Plus} onClick={() => { setEditing(null); setFormOpen(true); }}>
              Nuevo usuario
            </Button>
          </div>
        </div>
        {loading ? (
          <div className="loading-inline"><Spinner /> Cargando usuarios…</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Users} title="Sin usuarios" description="No se encontraron usuarios para los filtros seleccionados." />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Usuario</th>
                    <th>Correo</th>
                    <th>Rol global</th>
                    <th>Plan</th>
                    <th>Estado</th>
                    <th>Último acceso</th>
                    <th style={{ width: 100 }}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => (
                    <tr key={u._id}>
                      <td>
                        <div className="row gap-8">
                          <UserAvatar
                            user={{ name: u.name, email: u.email, avatarUrl: u.avatarUrl, avatarBase64: u.avatarBase64 }}
                            size={30}
                            style={{ fontSize: 11 }}
                          />
                          <div>
                            <span className="strong" style={{ fontWeight: 550 }}>{u.name || 'Sin nombre'}</span>
                            {String(u._id) === String(user?.id) && <span className="sub">Tú</span>}
                          </div>
                        </div>
                      </td>
                      <td className="small muted">{u.email}</td>
                      <td>
                        <Badge tone={u.role === 'admin' ? 'purple' : u.role === 'accountant' ? 'info' : 'neutral'}>
                          {globalRoleLabel(u.role)}
                        </Badge>
                      </td>
                      <td>
                        <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                          <Badge tone={u.plan === 'business' ? 'purple' : u.plan === 'pro' ? 'info' : 'neutral'}>
                            {planName(u.plan)}
                          </Badge>
                          {u.upgradeRequestedPlan && (
                            <Badge tone="warning" style={{ cursor: 'help' }}>
                              <span title={u.upgradeRequestNote || 'Solicitud de plan'}>
                                Solicitó {planName(u.upgradeRequestedPlan)}
                              </span>
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td>
                        <Badge tone={u.active === false ? 'warning' : 'success'}>
                          {u.active === false ? 'Inactivo' : 'Activo'}
                        </Badge>
                      </td>
                      <td className="small muted">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : '—'}</td>
                      <td>
                        <div className="row gap-8">
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title="Editar usuario"
                            aria-label="Editar usuario"
                            onClick={() => { setEditing(u); setFormOpen(true); }}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            title={String(u._id) === String(user?.id) ? 'No puedes eliminar tu propia cuenta' : 'Eliminar usuario'}
                            aria-label="Eliminar usuario"
                            disabled={String(u._id) === String(user?.id)}
                            onClick={() => setConfirmDelete(u)}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              pages={pages}
              total={total}
              limit={limit}
              onChange={setPage}
              onLimitChange={(n) => { setLimit(n); setPage(1); }}
            />
          </>
        )}
      </Card>

      <UserFormModal
        open={formOpen}
        onClose={() => { setFormOpen(false); setEditing(null); }}
        editingUser={editing}
        currentUserId={user?.id}
        onSaved={load}
      />

      <ConfirmModal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        onConfirm={doDelete}
        title={confirmDelete ? `¿Eliminar usuario ${confirmDelete.name || confirmDelete.email}?` : '¿Eliminar usuario?'}
        message="El usuario se desactivará y se eliminará lógicamente del sistema. No podrá iniciar sesión. No se puede eliminar al último administrador ni a tu propia cuenta."
        confirmLabel="Sí, eliminar usuario"
        loading={deleting}
      />
    </>
  );
}

/* ═══════════════════════════ PÁGINA ═══════════════════════════ */
export default function Settings() {
  const { user } = useAuth();
  const location = useLocation();
  const isGlobalAdmin = user?.role === 'admin';
  const initialTab = (() => {
    const requested = new URLSearchParams(location.search).get('tab');
    const allowed = ['profile', 'company', 'members', 'plan', 'preferences', ...(isGlobalAdmin ? ['users'] : [])];
    return allowed.includes(requested) ? requested : 'profile';
  })();
  const [tab, setTab] = useState(initialTab);

  const tabs = [
    { value: 'profile', label: 'Perfil', icon: User },
    { value: 'company', label: 'Empresa', icon: Building2 },
    { value: 'members', label: 'Miembros', icon: Users },
    { value: 'plan', label: 'Plan', icon: CreditCard },
    { value: 'preferences', label: 'Preferencias', icon: Bell },
    ...(isGlobalAdmin ? [{ value: 'users', label: 'Usuarios', icon: ShieldCheck }] : []),
  ];

  return (
    <>
      <PageHeader
        title="Configuración"
        subtitle="Gestiona tu perfil, los datos fiscales de la empresa activa, el equipo, tu plan, tus preferencias y (si eres administrador global) las cuentas de usuario."
      />

      <Tabs value={tab} onChange={setTab} tabs={tabs} />

      {tab === 'profile' && <ProfileTab />}
      {tab === 'company' && <CompanyTab />}
      {tab === 'members' && <MembersTab />}
      {tab === 'plan' && <PlanTab />}
      {tab === 'preferences' && <PreferencesTab />}
      {tab === 'users' && isGlobalAdmin && <UsersTab />}

      <CreatorFooter />
    </>
  );
}
