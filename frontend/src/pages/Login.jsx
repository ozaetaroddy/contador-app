import React, { useState } from 'react';
import { flushSync } from 'react-dom';
import { Mail, Lock, Eye, EyeOff, ArrowRight } from 'lucide-react';
import AuthShell from '../components/AuthShell';
import AppLink from '../components/AppLink';
import { Alert, Button, Field, Input } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import { useSessionTransition } from '../components/SessionTransition';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { isEmail } from '../lib/format';

export default function Login() {
  const { login, setUser } = useAuth();
  const { refreshCompanies } = useCompany();
  const toast = useToast();
  const { runTransition } = useSessionTransition();
  const navigate = useAppNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!isEmail(email)) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    if (!password) {
      setError('Ingresa tu contraseña.');
      return;
    }
    setLoading(true);
    const result = await login(email, password, { deferUser: true });
    if (!result.ok) {
      setLoading(false);
      setError(result.message);
      return;
    }
    runTransition(
      {
        label: 'Bienvenido',
        sublabel: result.companies?.length
          ? 'Preparando tus empresas…'
          : 'Preparando tu espacio de trabajo…',
        variant: 'login',
      },
      () => {
        flushSync(() => {
          setUser(result.user);
          navigate('/empresas', { replace: true, motion: false });
        });
        toast.success(`Bienvenido${result.companies?.length ? ' · Selecciona una empresa' : ''}`);
        refreshCompanies().catch(() => {});
      }
    );
  };

  return (
    <AuthShell
      title="Iniciar sesión"
      subtitle="Accede con tu cuenta para gestionar la contabilidad de tus empresas."
    >
      <form onSubmit={submit} noValidate>
        {error && <Alert tone="danger" className="mb-16" style={{ marginBottom: 16 }}>{error}</Alert>}

        <Field
          label="Correo electrónico"
          required
          hint="Usa el email con el que fue creada tu cuenta (ej. nombre@empresa.com)."
        >
          <div className="input-affix">
            <Mail size={16} />
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nombre@empresa.com"
              autoComplete="email"
              autoFocus
              error={Boolean(error)}
            />
          </div>
        </Field>

        <Field
          label="Contraseña"
          required
          hint="Ingresa tu contraseña. Si la olvidaste, usa el enlace de recuperación."
        >
          <div className="input-affix" style={{ position: 'relative' }}>
            <Lock size={16} />
            <Input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              style={{ paddingRight: 40 }}
              error={Boolean(error)}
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

        <div className="row between" style={{ marginTop: 4, marginBottom: 18 }}>
          <span className="small muted">¿Problemas para ingresar?</span>
          <AppLink to="/forgot-password" className="small strong">Recuperar contraseña</AppLink>
        </div>

        <Button type="submit" variant="primary" size="lg" className="btn-block" loading={loading}>
          Ingresar <ArrowRight size={16} />
        </Button>
      </form>

      <div className="mt-20 small muted center">
        ¿No tienes cuenta? <AppLink to="/registro" className="strong">Crea tu cuenta gratis</AppLink>
      </div>
      <div className="mt-8 small muted center">
        <AppLink to="/inicio" className="strong">Conoce ContadorApp y sus planes</AppLink>
      </div>
    </AuthShell>
  );
}
