import React, { useState } from 'react';
import AppLink from '../components/AppLink';
import { useAppNavigate as useNavigate } from '../hooks/useAppNavigate';
import { Mail, ArrowLeft } from 'lucide-react';
import AuthShell from '../components/AuthShell';
import { Alert, Button, Field, Input } from '../components/ui';
import api, { errorMessage } from '../api/client';
import { isEmail } from '../lib/format';

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [devToken, setDevToken] = useState('');
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setDevToken('');
    if (!isEmail(email)) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    setLoading(true);
    try {
      const { data } = await api.post('/auth/forgot-password', { email: email.trim().toLowerCase() });
      setMessage(data?.message || 'Si el correo existe, recibirás instrucciones para restablecer tu contraseña.');
      if (data?.devToken) setDevToken(data.devToken);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Recuperar contraseña"
      subtitle="Escribe tu correo y te enviaremos un enlace seguro para restablecer tu contraseña."
    >
      {message ? (
        <div>
          <Alert tone="success" title="Solicitud recibida">{message}</Alert>
          {devToken && (
            <Alert tone="info" title="Entorno de desarrollo" style={{ marginTop: 12 }}>
              Se generó un token de prueba.{' '}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 8 }}
                onClick={() => navigate(`/reset-password/${devToken}`)}
              >
                Restablecer contraseña ahora
              </button>
            </Alert>
          )}
          <div className="mt-16 col gap-8">
            <Button variant="primary" size="lg" className="btn-block" onClick={() => navigate('/login')}>
              Volver a iniciar sesión
            </Button>
            <Button variant="ghost" className="btn-block" onClick={() => { setMessage(''); setDevToken(''); }}>
              Enviar a otro correo
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate>
          {error && <Alert tone="danger" style={{ marginBottom: 16 }}>{error}</Alert>}
          <Field
            label="Correo electrónico"
            required
            hint="Debe coincidir con el email registrado en tu cuenta. Revisa también la carpeta de spam."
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
              />
            </div>
          </Field>
          <Button type="submit" variant="primary" size="lg" className="btn-block" loading={loading}>
            Enviar enlace de recuperación
          </Button>
          <div className="center mt-16">
            <AppLink to="/login" className="small row" style={{ display: 'inline-flex', gap: 5 }}>
              <ArrowLeft size={14} /> Volver al inicio de sesión
            </AppLink>
          </div>
        </form>
      )}
    </AuthShell>
  );
}
