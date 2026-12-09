import { useEffect, useState } from 'react';
import api from '../api/axios';

export default function Certificate() {
  const [hasCert, setHasCert] = useState(null);
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  const loadStatus = async () => {
    try {
      const { data } = await api.get('/certificates/status');
      setHasCert(data.hasCertificate);
    } catch {
      setHasCert(false);
    }
  };

  useEffect(() => { loadStatus(); }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (!file || !password) return;
    setUploading(true);
    setMessage({ type: '', text: '' });
    try {
      const formData = new FormData();
      formData.append('p12', file);
      formData.append('p12Password', password);
      await api.post('/certificates/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setMessage({ type: 'success', text: 'Certificado subido y almacenado de forma segura.' });
      setFile(null);
      setPassword('');
      loadStatus();
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.message || 'Error al subir' });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900">Certificado de Firma Electrónica</h1>
      <p className="text-sm text-slate-500 mb-6">Requerido para firmar y enviar facturas al SRI</p>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 max-w-2xl">
        <div className="flex items-center gap-3 mb-4">
          <div className={`w-3 h-3 rounded-full ${hasCert ? 'bg-green-500' : 'bg-red-500'}`} />
          <p className="text-sm">
            {hasCert === null ? 'Verificando...' : hasCert ? 'Certificado configurado' : 'Sin certificado configurado'}
          </p>
        </div>

        {message.text && (
          <div className={`p-3 rounded-lg mb-4 text-sm ${message.type === 'error' ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
            {message.text}
          </div>
        )}

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Archivo .p12 / .pfx</label>
            <input
              type="file"
              accept=".p12,.pfx"
              onChange={(e) => setFile(e.target.files[0])}
              className="block w-full text-sm border border-slate-300 rounded-lg p-2"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Contraseña del certificado</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="block w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={!file || !password || uploading}
            className="w-full bg-blue-600 hover:bg-blue-700 text-white py-2 rounded-lg text-sm font-medium disabled:opacity-50"
          >
            {uploading ? 'Subiendo...' : hasCert ? 'Reemplazar certificado' : 'Subir certificado'}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-200 text-xs text-slate-500">
          <p className="font-semibold text-slate-700 mb-1">🔒 Seguridad</p>
          <p>Tu certificado se encripta con AES-256-GCM antes de guardarse. Nunca se almacena en texto plano.</p>
        </div>
      </div>
    </div>
  );
}