import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import AppLink from '../components/AppLink';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Lock, Eye, EyeOff, ArrowLeft } from 'lucide-react';
import AuthShell from '../components/AuthShell';
import { Alert, Button, Field, Input } from '../components/ui';
import api, { errorMessage } from '../api/client';
import { useToast } from '../context/ToastContext';
import { PASSWORD_HINT, validatePassword } from '../lib/password';

export default function ResetPassword() {
  const { token } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const passwordError = validatePassword(password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setLoading(true);
    try {
      const { data } = await api.post(`/auth/reset-password/${token}`, { password });
      toast.success(data?.message || 'Contraseña restablecida correctamente.');
      navigate('/login', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Nueva contraseña"
      subtitle="Crea una contraseña segura para tu cuenta. Debe tener al menos 10 caracteres con mayúscula, minúscula, número y símbolo."
    >
      <form onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 16 }}>{error}</Alert>}
        <Field
          label="Nueva contraseña"
          required
          hint={PASSWORD_HINT}
        >
          <div style={{ position: 'relative' }}>
            <div className="input-affix">
              <Lock size={16} />
              <Input
                type={show ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="new-password"
                style={{ paddingRight: 40 }}
                autoFocus
              />
            </div>
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              style={{ position: 'absolute', right: 9, top: '50%', transform: 'translateY(-50%)', border: 0, background: 'transparent', color: 'var(--text-tertiary)', padding: 4 }}
            >
              {show ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </Field>
        <Field
          label="Confirmar contraseña"
          required
          hint="Vuelve a escribir la misma contraseña para evitar errores de tipeo."
        >
          <div className="input-affix">
            <Lock size={16} />
            <Input
              type={show ? 'text' : 'password'}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
            />
          </div>
        </Field>
        <Button type="submit" variant="primary" size="lg" className="btn-block" loading={loading}>
          Restablecer contraseña
        </Button>
        <div className="center mt-16">
          <AppLink to="/login" className="small row" style={{ display: 'inline-flex', gap: 5 }}>
            <ArrowLeft size={14} /> Volver al inicio de sesión
          </AppLink>
        </div>
      </form>
    </AuthShell>
  );
}
