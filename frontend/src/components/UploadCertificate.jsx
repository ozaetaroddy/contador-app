// components/UploadCertificate.jsx
import { useState } from 'react';
import api from '../api/axios';

export default function UploadCertificate() {
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData();
    formData.append('p12', file);
    formData.append('p12Password', password);

    try {
      const { data } = await api.post('/certificates/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setMessage(data.message);
    } catch (error) {
      setMessage(error.response?.data?.message || 'Error al subir el certificado');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="p-4 bg-white rounded shadow">
      <h2 className="text-xl font-bold mb-4">Subir Certificado de Firma Electrónica (.p12)</h2>
      {message && <p className="mb-2 text-sm text-blue-600">{message}</p>}
      <input type="file" accept=".p12,.pfx" onChange={(e) => setFile(e.target.files[0])} className="mb-2" required />
      <input
        type="password"
        placeholder="Contraseña del certificado"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="border p-2 rounded w-full mb-2"
        required
      />
      <button type="submit" className="bg-blue-600 text-white px-4 py-2 rounded">Subir Certificado</button>
    </form>
  );
}