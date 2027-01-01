import React, { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Building2, Plus, LogOut, Moon, Sun, CheckCircle2, AlertCircle, ArrowRight,
  RefreshCw, ShieldCheck, FlaskConical, Rocket, CreditCard, Sparkles,
} from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Checkbox, DraftNotice, EmptyState, Field, Input, Modal, Select, Spinner,
} from '../components/ui';
import { draftKey, loadDraft, removeDraft, useDraft } from '../hooks/useDraft';
import {
  REGIMENES, companyRoleLabel, formatDateTime, initials, isEmail, onlyDigits, regimenLabel,
} from '../lib/format';
import ImagePicker, { CompanyLogo, UserAvatar } from '../components/Media';
import { useSessionTransition } from '../components/SessionTransition';
import { useAppNavigate } from '../hooks/useAppNavigate';
import {
  PLAN_CATALOG, formatLimit, formatPrice, planName,
} from '../lib/plans';

const EMPTY_FORM = {
  ruc: '',
  razonSocial: '',
  nombreComercial: '',
  dirMatriz: '',
  establecimiento: '001',
  puntoEmision: '001',
  direccionEstablecimiento: '',
  regimen: 'general',
  ambienteSRI: '1',
  email: '',
  phone: '',
  website: '',
  activityCode: '',
  activityDescription: '',
  contribuyenteEspecial: '',
  agenteRetencion: '',
  color: '#0071e3',
  logoUrl: '',
  logoBase64: '',
  obligadoContabilidad: true,
};

export default function CompanySelect() {
  const navigate = useAppNavigate();
  const { runTransition } = useSessionTransition();
  const { user, logout, updateUserLocal } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { companies, loading, refreshCompanies, selectCompany, createCompany } = useCompany();
  const toast = useToast();
  const draftStorageKey = draftKey('company-create', user?.id || user?._id || 'user');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [rucCheck, setRucCheck] = useState(null);
  const [creatingFor, setCreatingFor] = useState(false);
  const [restored, setRestored] = useState(false);
  const [restoredAt, setRestoredAt] = useState(0);
  const [planInfo, setPlanInfo] = useState(null);
  const [requestingPlan, setRequestingPlan] = useState('');
  const [planError, setPlanError] = useState('');
  const draft = useDraft(draftStorageKey, { form }, { enabled: modalOpen });

  useEffect(() => {
    refreshCompanies();
  }, [refreshCompanies]);

  useEffect(() => {
    api.get('/auth/me/plan')
      .then(({ data }) => setPlanInfo(data))
      .catch(() => setPlanInfo(null));
  }, [companies.length]);

  const pendingPlan = planInfo
    ? !planInfo.planActive
    : Boolean(user && user.planActive === false);
  const requestedPlan = planInfo?.upgradeRequestedPlan || user?.upgradeRequestedPlan || null;
  const companyLimit = planInfo?.limits?.companies;
  const atCompanyLimit = !pendingPlan
    && Boolean(planInfo)
    && typeof companyLimit === 'number'
    && companyLimit > 0
    && companies.length >= companyLimit;
  const planBlocked = pendingPlan || atCompanyLimit;

  const openPlan = () => {
    if (companies.length > 0) {
      selectCompany(companies[0]);
      navigate('/configuracion?tab=plan');
    } else if (pendingPlan) {
      const target = document.getElementById('activar-plan');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      navigate('/inicio#planes');
    }
  };

  const requestPlan = async (planId) => {
    setRequestingPlan(planId);
    setPlanError('');
    try {
      const { data } = await api.post('/auth/me/upgrade-request', { plan: planId, note: '' });
      if (data?.user) updateUserLocal(data.user);
      setPlanInfo((prev) => (prev ? {
        ...prev,
        upgradeRequestedPlan: data?.user?.upgradeRequestedPlan || planId,
        upgradeRequestedAt: data?.user?.upgradeRequestedAt || new Date().toISOString(),
        upgradeRequestNote: data?.user?.upgradeRequestNote || '',
      } : prev));
      toast.success(data?.message || `Solicitud del plan ${planName(planId)} registrada.`);
    } catch (err) {
      setPlanError(errorMessage(err));
    } finally {
      setRequestingPlan('');
    }
  };

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const openCreate = () => {
    setRucCheck(null);
    setError('');
    draft.revive();
    const saved = loadDraft(draftStorageKey);
    if (saved?.data?.form && JSON.stringify(saved.data.form) !== JSON.stringify(EMPTY_FORM)) {
      setForm({ ...EMPTY_FORM, ...saved.data.form });
      setRestored(true);
      setRestoredAt(saved.savedAt || 0);
    } else {
      if (saved) removeDraft(draftStorageKey);
      setForm(EMPTY_FORM);
      setRestored(false);
      setRestoredAt(0);
    }
    setModalOpen(true);
  };

  const discardCompanyDraft = () => {
    draft.discard();
    setForm(EMPTY_FORM);
    setRestored(false);
    setRestoredAt(0);
    setRucCheck(null);
    setError('');
  };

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

  const enter = (company) => {
    selectCompany(company);
    navigate('/', { replace: true });
  };

  const submitCreate = async (e) => {
    e.preventDefault();
    setError('');
    const ruc = onlyDigits(form.ruc);
    if (ruc.length !== 13) {
      setError('El RUC debe tener exactamente 13 dígitos numéricos.');
      return;
    }
    if (form.razonSocial.trim().length < 2) {
      setError('Ingresa la razón social tal como consta en el SRI.');
      return;
    }
    if (!form.dirMatriz.trim()) {
      setError('Ingresa la dirección de la matriz.');
      return;
    }
    if (form.email && !isEmail(form.email)) {
      setError('El correo de la empresa no tiene un formato válido.');
      return;
    }
    const payload = {
      ruc,
      razonSocial: form.razonSocial.trim(),
      nombreComercial: form.nombreComercial.trim(),
      dirMatriz: form.dirMatriz.trim(),
      establecimiento: form.establecimiento.trim() || '001',
      puntoEmision: form.puntoEmision.trim() || '001',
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
    };
    setCreatingFor(true);
    setSaving(true);
    try {
      const company = await createCompany(payload);
      toast.success(`Empresa "${company.razonSocial}" creada correctamente.`);
      draft.clear();
      setRestored(false);
      setModalOpen(false);
      selectCompany(company);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
      setCreatingFor(false);
    }
  };

  const handleLogout = () => {
    runTransition(
      {
        label: 'Cerrando sesión',
        sublabel: 'Hasta pronto. Tus datos están seguros.',
        variant: 'logout',
      },
      () => {
        flushSync(() => {
          logout();
          navigate('/login', { replace: true, motion: false });
        });
        toast.info('Sesión cerrada correctamente.');
      }
    );
  };

  return (
    <div className="company-page" style={{ minHeight: '100vh' }}>
      <header className="topbar" style={{ position: 'sticky' }}>
        <div className="row gap-12">
          <div className="brand-mark" style={{ width: 34, height: 34 }}>
            <Building2 size={18} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: '-0.02em' }}>ContadorApp</div>
            <div className="xsmall muted">Selecciona una empresa para continuar</div>
          </div>
        </div>
        <div className="topbar-actions">
          <UserAvatar user={user} size={30} />
          <Button variant="ghost" size="sm" icon={theme === 'dark' ? Sun : Moon} onClick={toggleTheme}>
            {theme === 'dark' ? 'Tema claro' : 'Tema oscuro'}
          </Button>
          <Button variant="secondary" size="sm" onClick={handleLogout} icon={LogOut}>Salir</Button>
        </div>
      </header>

      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '38px 20px 60px' }}>
        <div className="page-header">
          <div>
            <h1 className="page-title">Tus empresas</h1>
            <p className="page-subtitle">
              Hola, {user?.name?.split(' ')[0] || 'contador'}. Elige la empresa con la que vas a trabajar
              o crea una nueva. Los datos que registres se separan por empresa.
            </p>
          </div>
          <div className="page-actions">
            <Button variant="secondary" icon={RefreshCw} onClick={() => refreshCompanies()} disabled={loading}>
              Actualizar
            </Button>
            {pendingPlan ? (
              <Button variant="primary" icon={Sparkles} onClick={openPlan}>Solicitar activación</Button>
            ) : atCompanyLimit ? (
              <Button variant="primary" icon={Sparkles} onClick={openPlan}>Mejorar plan</Button>
            ) : (
              <Button variant="primary" icon={Plus} onClick={openCreate}>Crear empresa</Button>
            )}
          </div>
        </div>

        {pendingPlan && (
          <div className="card" id="activar-plan" style={{ marginBottom: 18 }}>
            <div className="card-header bordered">
              <div>
                <h2 className="card-title">Activa tu plan para comenzar</h2>
                <p className="card-subtitle">
                  Todos los planes son de pago. Elige el plan que necesitas; un administrador coordinará el pago y activará tu cuenta.
                </p>
              </div>
              <Badge tone="warning"><CreditCard size={12} /> Pendiente de activación</Badge>
            </div>
            <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              {requestedPlan && (
                <Alert tone="info" title={`Solicitud registrada: plan ${planName(requestedPlan)}`}>
                  Registramos tu solicitud{planInfo?.upgradeRequestedAt ? ` el ${formatDateTime(planInfo.upgradeRequestedAt)}` : ''}. Un administrador se comunicará contigo para coordinar el pago y activar tu cuenta.
                </Alert>
              )}
              {planError && <Alert tone="danger">{planError}</Alert>}
              <div className="lp-register-plans" role="radiogroup" aria-label="Planes disponibles">
                {PLAN_CATALOG.map((plan) => {
                  const isRequested = requestedPlan === plan.id;
                  return (
                    <div key={plan.id} className={`lp-register-plan${isRequested ? ' is-selected' : ''}`}>
                      <span className="row between gap-8">
                        <strong>{plan.name}</strong>
                        <span className="lp-register-plan-price">
                          {formatPrice(plan.price)}<small> USD / mes</small>
                        </span>
                      </span>
                      <span className="xsmall muted">{plan.tagline}</span>
                      <div className="row between wrap gap-8" style={{ marginTop: 4 }}>
                        <span className="xsmall muted">
                          {formatLimit(plan.limits.companies)} empresas · {formatLimit(plan.limits.users)} usuarios · {formatLimit(plan.limits.invoicesPerMonth)} facturas/mes
                        </span>
                        <Button
                          size="sm"
                          variant={isRequested ? 'secondary' : 'primary'}
                          loading={requestingPlan === plan.id}
                          onClick={() => requestPlan(plan.id)}
                        >
                          {isRequested ? `Reenviar ${plan.name}` : `Solicitar ${plan.name}`}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                La activación es manual y no se realizan cobros automáticos. Precios en USD, sin IVA.
              </p>
            </div>
          </div>
        )}

        {planInfo && !pendingPlan && (
          <div className="card" style={{ marginBottom: 18 }}>
            <div className="row between wrap gap-12" style={{ padding: '14px 18px' }}>
              <div className="row gap-8 wrap">
                <Badge tone={planInfo.plan === 'business' ? 'purple' : planInfo.plan === 'pro' ? 'info' : 'neutral'}>
                  <CreditCard size={12} /> Plan {planName(planInfo.plan)}
                </Badge>
                <span className="small muted">
                  Empresas: {planInfo.usage?.companies ?? 0} / {formatLimit(planInfo.limits?.companies)}
                </span>
                <span className="small muted">
                  {(planInfo.usage?.companies ?? 0) <= 1
                    ? `Facturas de venta este mes: ${planInfo.usage?.activeCompany?.invoicesThisMonth ?? planInfo.usage?.invoicesThisMonth ?? 0} / ${formatLimit(planInfo.limits?.invoicesPerMonth)}`
                    : `Facturas de venta por empresa: hasta ${formatLimit(planInfo.limits?.invoicesPerMonth)} al mes`}
                </span>
              </div>
              <Button size="sm" variant="secondary" icon={Sparkles} onClick={openPlan}>
                Gestionar plan
              </Button>
            </div>
          </div>
        )}

        {loading && companies.length === 0 ? (
          <div className="loading-inline"><Spinner /> Cargando empresas…</div>
        ) : companies.length === 0 ? (
          pendingPlan ? null : (
            <div className="card">
              <EmptyState
                icon={Building2}
                title="Aún no tienes empresas"
                description="Crea tu primera empresa con su RUC y datos fiscales para empezar a facturar y llevar contabilidad."
                action={<Button variant="primary" icon={Plus} onClick={openCreate}>Crear mi primera empresa</Button>}
              />
            </div>
          )
        ) : (
          <div className="company-grid">
            {companies.map((company) => {
              const uid = user?.id || user?._id;
              const ownerId = company.owner?._id || company.owner;
              const memberRole = (company.members || []).find(
                (m) => String(m.user?._id || m.user) === String(uid)
              )?.role;
              const role = companyRoleLabel(
                String(ownerId) === String(uid) ? 'owner' : memberRole
              );
              return (
                <button
                  key={company._id}
                  type="button"
                  className="company-card"
                  onClick={() => enter(company)}
                >
                  <div className="row between">
                    <CompanyLogo
                      company={company}
                      size={44}
                      style={{ borderRadius: 13, fontSize: 15, fontWeight: 700 }}
                    />
                    <Badge tone={company.ambienteSRI === '2' ? 'success' : 'warning'}>
                      {company.ambienteSRI === '2' ? <Rocket size={11} /> : <FlaskConical size={11} />}
                      {company.ambienteSRI === '2' ? 'Producción' : 'Pruebas'}
                    </Badge>
                  </div>
                  <div>
                    <div style={{ fontWeight: 650, fontSize: 16, letterSpacing: '-0.02em' }}>
                      {company.nombreComercial || company.razonSocial}
                    </div>
                    <div className="small muted" style={{ marginTop: 2 }}>
                      {company.razonSocial}
                    </div>
                    <div className="row gap-8 mt-8 small">
                      <span className="mono">RUC {company.ruc}</span>
                      <span className="tertiary">·</span>
                      <span className="muted">{regimenLabel(company.regimen)}</span>
                    </div>
                  </div>
                  <div className="row between" style={{ marginTop: 'auto', paddingTop: 4 }}>
                    <span className="chip"><ShieldCheck size={12} /> {role}</span>
                    <span className="row gap-8 small strong" style={{ color: 'var(--accent)' }}>
                      Entrar <ArrowRight size={14} />
                    </span>
                  </div>
                </button>
              );
            })}
            {planBlocked ? (
              <button type="button" className="company-card add" onClick={openPlan}>
                <span
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 13,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Sparkles size={21} />
                </span>
                <div>
                  <div className="strong" style={{ fontSize: 14.5 }}>
                    {pendingPlan ? 'Activa tu plan' : 'Amplía tu plan'}
                  </div>
                  <div className="small muted" style={{ marginTop: 3 }}>
                    {pendingPlan
                      ? 'Tu cuenta está pendiente de activación. Solicita un plan Pro o Business para crear más empresas.'
                      : `Tu plan ${planName(planInfo?.plan)} permite hasta ${formatLimit(companyLimit)} empresa(s). Mejora tu plan para administrar más.`}
                  </div>
                </div>
              </button>
            ) : (
              <button type="button" className="company-card add" onClick={openCreate}>
                <span
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 13,
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Plus size={22} />
                </span>
                <div>
                  <div className="strong" style={{ fontSize: 14.5 }}>Crear nueva empresa</div>
                  <div className="small muted" style={{ marginTop: 3 }}>
                    Registra un RUC nuevo y configura sus datos fiscales.
                  </div>
                </div>
              </button>
            )}
          </div>
        )}
      </main>

      <Modal
        open={modalOpen}
        onClose={saving ? undefined : () => setModalOpen(false)}
        title="Crear empresa"
        subtitle="Completa los datos fiscales de la empresa. Podrás ajustarlos después en Configuración."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)} disabled={saving}>Cancelar</Button>
            <Button variant="primary" type="submit" form="create-company-form" loading={saving || creatingFor}>
              Crear empresa y entrar
            </Button>
          </>
        }
      >
        <form id="create-company-form" onSubmit={submitCreate} noValidate>
          {error && <Alert tone="danger" style={{ marginBottom: 16 }}>{error}</Alert>}
          <DraftNotice restored={restored} savedAt={restoredAt} onDiscard={discardCompanyDraft} />

          <div className="form-section-title">Identificación fiscal</div>
          <div className="form-grid">
            <Field
              label="RUC"
              required
              hint="13 dígitos numéricos del RUC ecuatoriano. Debe constar activo en el SRI."
              error={rucCheck && !rucCheck.valid ? (rucCheck.error || 'RUC no válido') : undefined}
            >
              <div className="row gap-8">
                <Input
                  value={form.ruc}
                  onChange={(e) => {
                    set('ruc', onlyDigits(e.target.value).slice(0, 13));
                    setRucCheck(null);
                  }}
                  onBlur={checkRuc}
                  placeholder="1314899178001"
                  inputMode="numeric"
                  maxLength={13}
                  error={form.ruc.length > 0 && form.ruc.length !== 13}
                />
                {rucCheck?.valid && <CheckCircle2 size={18} style={{ color: 'var(--success)', flexShrink: 0 }} />}
              </div>
            </Field>
            <Field
              label="Razón social"
              required
              hint="Nombre legal exacto registrado en el SRI. Aparecerá en facturas y comprobantes."
            >
              <Input
                value={form.razonSocial}
                onChange={(e) => set('razonSocial', e.target.value)}
                placeholder="Ej. Ozaeta's Electronics S.A."
                maxLength={300}
              />
            </Field>
            <Field
              label="Nombre comercial"
              hint="Nombre con el que se conoce la empresa (opcional). Se usa en el sistema y reportes."
            >
              <Input
                value={form.nombreComercial}
                onChange={(e) => set('nombreComercial', e.target.value)}
                placeholder="Ej. Ozaeta's Electronics"
                maxLength={300}
              />
            </Field>
            <Field
              label="Régimen tributario"
              hint="Determina obligaciones como contabilidad y retenciones. RIMPE no está obligado a llevar contabilidad."
            >
              <Select value={form.regimen} onChange={(e) => {
                const value = e.target.value;
                setForm((prev) => ({
                  ...prev,
                  regimen: value,
                  obligadoContabilidad: value === 'general' ? prev.obligadoContabilidad : false,
                }));
              }}>
                {REGIMENES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </Select>
            </Field>
            <Field
              label="Ambiente del SRI"
              hint="Usa Pruebas para capacitación y pruebas sin validez fiscal. Cambia a Producción solo cuando estés listo para emitir comprobantes reales."
            >
              <Select value={form.ambienteSRI} onChange={(e) => set('ambienteSRI', e.target.value)}>
                <option value="1">1 · Pruebas (desarrollo)</option>
                <option value="2">2 · Producción (comprobantes reales)</option>
              </Select>
            </Field>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <Checkbox
                label="Obligado a llevar contabilidad"
                description="Marca esta opción si la empresa debe llevar contabilidad formal según el SRI."
                checked={form.obligadoContabilidad}
                onChange={(v) => set('obligadoContabilidad', v)}
                disabled={form.regimen !== 'general'}
              />
            </div>
          </div>

          <div className="divider" />
          <div className="form-section-title">Numeración y dirección</div>
          <div className="form-grid-3">
            <Field
              label="Establecimiento"
              required
              hint="Código de 3 dígitos de la sucursal o matriz. Normalmente 001."
            >
              <Input
                value={form.establecimiento}
                onChange={(e) => set('establecimiento', onlyDigits(e.target.value).slice(0, 3))}
                placeholder="001"
                inputMode="numeric"
                maxLength={3}
              />
            </Field>
            <Field
              label="Punto de emisión"
              required
              hint="Código de 3 dígitos del punto donde se emiten comprobantes. Normalmente 001."
            >
              <Input
                value={form.puntoEmision}
                onChange={(e) => set('puntoEmision', onlyDigits(e.target.value).slice(0, 3))}
                placeholder="001"
                inputMode="numeric"
                maxLength={3}
              />
            </Field>
            <div />
            <Field label="Dirección de la matriz" required hint="Dirección completa del domicilio fiscal principal (calle, número, ciudad)." className="span-2">
              <Input
                value={form.dirMatriz}
                onChange={(e) => set('dirMatriz', e.target.value)}
                placeholder="Ej. Av. Amazonas N34-120 y Av. Naciones Unidas, Quito"
                maxLength={500}
              />
            </Field>
            <Field label="Dirección del establecimiento" hint="Dirección donde opera el establecimiento emisor. Si se deja vacía se usará la dirección de la matriz.">
              <Input
                value={form.direccionEstablecimiento}
                onChange={(e) => set('direccionEstablecimiento', e.target.value)}
                placeholder="Opcional"
                maxLength={500}
              />
            </Field>
          </div>

          <div className="divider" />
          <div className="form-section-title">Contacto y actividad</div>
          <div className="field" style={{ marginBottom: 16 }}>
            <label className="field-label">
              Logotipo o icono de la empresa <span className="optional">Opcional</span>
            </label>
            <ImagePicker
              kind="logo"
              value={{ url: form.logoUrl, base64: form.logoBase64 }}
              onChange={({ url, base64 }) => {
                setForm((prev) => ({ ...prev, logoUrl: url, logoBase64: base64 }));
              }}
              fallback={initials(form.nombreComercial || form.razonSocial || '?')}
              description="Sube un logo desde tu dispositivo (PNG o JPG) o elige un icono del sistema. Se usará en el RIDE de las facturas y en la aplicación."
            />
          </div>
          <div className="form-grid">
            <Field label="Correo electrónico" hint="Correo de contacto de la empresa. Se usa para notificaciones y aparece en el RIDE.">
              <Input
                type="email"
                value={form.email}
                onChange={(e) => set('email', e.target.value)}
                placeholder="contabilidad@empresa.com"
              />
            </Field>
            <Field label="Teléfono" hint="Teléfono fijo o celular de la empresa (opcional).">
              <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="Ej. 0999999999" />
            </Field>
            <Field label="Sitio web" hint="Dirección web de la empresa (opcional). No necesita https:// para mostrarse.">
              <Input value={form.website} onChange={(e) => set('website', e.target.value)} placeholder="www.empresa.com" />
            </Field>
            <Field label="Color de la empresa" hint="Color distintivo para identificar la empresa dentro de la aplicación.">
              <div className="row gap-8">
                <input
                  type="color"
                  value={form.color}
                  onChange={(e) => set('color', e.target.value)}
                  style={{ width: 44, height: 38, padding: 2, borderRadius: 10, border: '1px solid var(--border-input)', background: 'var(--bg-input)' }}
                />
                <Input value={form.color} onChange={(e) => set('color', e.target.value)} maxLength={7} />
              </div>
            </Field>
            <Field label="Código de actividad económica" hint="Código CIIU del SRI según la actividad principal (opcional, ej. 47410).">
              <Input value={form.activityCode} onChange={(e) => set('activityCode', e.target.value)} placeholder="Ej. 47410" maxLength={10} />
            </Field>
            <Field label="Descripción de la actividad" hint="Describe brevemente la actividad económica principal de la empresa.">
              <Input value={form.activityDescription} onChange={(e) => set('activityDescription', e.target.value)} placeholder="Ej. Venta al por menor de equipos electrónicos" />
            </Field>
            <Field label="Contribuyente especial" hint="Número de resolución si aplica (opcional). Déjalo vacío si no eres contribuyente especial.">
              <Input value={form.contribuyenteEspecial} onChange={(e) => set('contribuyenteEspecial', e.target.value)} placeholder="Ej. 123" maxLength={20} />
            </Field>
            <Field label="Agente de retención" hint="Número de resolución si la empresa está designada agente de retención (opcional).">
              <Input value={form.agenteRetencion} onChange={(e) => set('agenteRetencion', e.target.value)} placeholder="Ej. 456" maxLength={20} />
            </Field>
          </div>
        </form>
      </Modal>
    </div>
  );
}
