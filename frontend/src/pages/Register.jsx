import React, { useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { User, Mail, Lock, Eye, EyeOff, ArrowRight } from 'lucide-react';
import AuthShell from '../components/AuthShell';
import AppLink from '../components/AppLink';
import { Alert, Button, Field, Input } from '../components/ui';
import api, { errorMessage, session } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import { useSessionTransition } from '../components/SessionTransition';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { isEmail } from '../lib/format';
import { PASSWORD_HINT, validatePassword } from '../lib/password';
import { PLAN_CATALOG, formatPrice, planName } from '../lib/plans';

export default function Register() {
  const { setUser } = useAuth();
  const { refreshCompanies } = useCompany();
  const toast = useToast();
  const { runTransition } = useSessionTransition();
  const navigate = useAppNavigate();
  const location = useLocation();
  const requestedPlan = new URLSearchParams(location.search).get('plan');
  const validRequestedPlan = ['pro', 'business'].includes(requestedPlan) ? requestedPlan : null;

  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [plan, setPlan] = useState(validRequestedPlan || 'pro');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.name.trim().length < 2) {
      setError('Ingresa tu nombre completo (mínimo 2 caracteres).');
      return;
    }
    if (!isEmail(form.email)) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    const passwordError = validatePassword(form.password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (form.password !== form.confirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    if (!acceptTerms) {
      setError('Debes aceptar los términos y la política de privacidad para crear tu cuenta.');
      return;
    }

    setLoading(true);
    try {
      const { data } = await api.post('/auth/register', {
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        plan,
        acceptTerms: true,
      });
      session.setToken(data.token);
      runTransition(
        {
          label: 'Cuenta creada',
          sublabel: 'Registrando tu solicitud de plan…',
          variant: 'login',
        },
        () => {
          flushSync(() => {
            setUser(data.user);
            navigate('/empresas', { replace: true, motion: false });
          });
          toast.success(
            `Cuenta creada. Tu solicitud del plan ${planName(data.user?.upgradeRequestedPlan || plan)} quedó registrada; un administrador coordinará el pago y activará tu cuenta.`
          );
          refreshCompanies().catch(() => {});
        }
      );
    } catch (err) {
      setLoading(false);
      setError(errorMessage(err));
    }
  };

  return (
    <AuthShell
      title="Elige tu plan y crea tu cuenta"
      subtitle="Regístrate como contador y administra tus propias empresas. La activación del plan es manual y la coordina un administrador."
    >
      <form onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 16 }}>{error}</Alert>}
        {!error && (
          <Alert tone="info" style={{ marginBottom: 16 }}>
            Todos los planes son de pago. Al crear tu cuenta, tu solicitud quedará pendiente:
            un administrador se comunicará contigo para coordinar el pago y activar el plan.
          </Alert>
        )}

        <div className="field" style={{ marginBottom: 16 }}>
          <span className="field-label">Plan que deseas activar <span className="required">*</span></span>
          <div className="lp-register-plans" role="radiogroup" aria-label="Plan comercial">
            {PLAN_CATALOG.map((item) => {
              const selected = plan === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`lp-register-plan${selected ? ' is-selected' : ''}`}
                  onClick={() => setPlan(item.id)}
                >
                  <span className="row between gap-8">
                    <strong>{item.name}</strong>
                    <span className="lp-register-plan-price">
                      {formatPrice(item.price)}<small> USD / mes</small>
                    </span>
                  </span>
                  <span className="xsmall muted">{item.tagline}</span>
                </button>
              );
            })}
          </div>
        </div>

        <Field label="Nombre completo" required hint="Se mostrará en la aplicación y en la información de tus empresas.">
          <div className="input-affix">
            <User size={16} />
            <Input
              type="text"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Ej. María Pérez"
              autoComplete="name"
              autoFocus
              maxLength={100}
            />
          </div>
        </Field>

        <Field label="Correo electrónico" required hint="Será tu usuario para iniciar sesión.">
          <div className="input-affix">
            <Mail size={16} />
            <Input
              type="email"
              value={form.email}
              onChange={(e) => set('email', e.target.value)}
              placeholder="nombre@empresa.com"
              autoComplete="email"
              maxLength={200}
            />
          </div>
        </Field>

        <Field label="Contraseña" required hint={PASSWORD_HINT}>
          <div className="input-affix" style={{ position: 'relative' }}>
            <Lock size={16} />
            <Input
              type={showPassword ? 'text' : 'password'}
              value={form.password}
              onChange={(e) => set('password', e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              maxLength={200}
              style={{ paddingRight: 40 }}
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              style={{
                position: 'absolute',
                right: 9,
                top: '50%',
                transform: 'translateY(-50%)',
                border: 0,
                background: 'transparent',
                color: 'var(--text-tertiary)',
                display: 'inline-flex',
                padding: 4,
              }}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </Field>

        <Field label="Confirmar contraseña" required hint="Escribe nuevamente tu contraseña para evitar errores.">
          <div className="input-affix">
            <Lock size={16} />
            <Input
              type={showPassword ? 'text' : 'password'}
              value={form.confirm}
              onChange={(e) => set('confirm', e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              maxLength={200}
            />
          </div>
        </Field>

        <label className="checkbox-row lp-terms-check">
          <input
            type="checkbox"
            checked={acceptTerms}
            onChange={(e) => setAcceptTerms(e.target.checked)}
          />
          <span>
            He leído y acepto los{' '}
            <AppLink
              to="/terminos"
              target="_blank"
              rel="noreferrer"
              onClick={(event) => event.stopPropagation()}
            >
              Términos y condiciones
            </AppLink>{' '}
            y la{' '}
            <AppLink
              to="/privacidad"
              target="_blank"
              rel="noreferrer"
              onClick={(event) => event.stopPropagation()}
            >
              Política de privacidad
            </AppLink>
            .
          </span>
        </label>

        <Button type="submit" variant="primary" size="lg" className="btn-block" loading={loading}>
          Crear mi cuenta <ArrowRight size={16} />
        </Button>
      </form>

      <div className="mt-20 small muted center">
        ¿Ya tienes cuenta? <AppLink to="/login" className="strong">Inicia sesión</AppLink>
      </div>
    </AuthShell>
  );
}
