import { useEffect, useState } from 'react';
import api from '../api/axios';
import { useNavigate } from 'react-router-dom';

const EMPTY = { name: '', type: 'client', taxId: '', email: '', phone: '', address: '' };

export default function Contacts() {
  const [contacts, setContacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState('');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const load = async () => {
    setLoading(true);
    try {
      const params = {};
      if (filterType) params.type = filterType;
      if (search) params.search = search;
      const { data } = await api.get('/contacts', { params });
      setContacts(data.data || []);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [filterType]);

  const openNew = () => {
    setForm(EMPTY);
    setEditingId(null);
    setError('');
    setShowForm(true);
  };

  const openEdit = (c) => {
    setForm({
      name: c.name || '', type: c.type || 'client', taxId: c.taxId || '',
      email: c.email || '', phone: c.phone || '', address: c.address || '',
    });
    setEditingId(c._id);
    setError('');
    setShowForm(true);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (editingId) await api.put(`/contacts/${editingId}`, form);
      else await api.post('/contacts', form);
      setShowForm(false);
      setForm(EMPTY);
      setEditingId(null);
      load();
    } catch (err) {
      setError(err.response?.data?.message || 'Error al guardar');
    }
  };

  const remove = async (id) => {
    if (!confirm('¿Eliminar este contacto?')) return;
    try {
      await api.delete(`/contacts/${id}`);
      load();
    } catch (err) {
      alert(err.response?.data?.message || 'Error al eliminar');
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Contactos</h1>
          <p className="text-sm text-slate-500">Clientes y proveedores</p>
        </div>
        <button onClick={openNew} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-medium">
          + Nuevo contacto
        </button>
      </div>

      <div className="flex flex-wrap gap-3 mb-4">
        <input
          type="text"
          placeholder="Buscar por nombre, email o RUC..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && load()}
          className="flex-1 min-w-[200px] border border-slate-300 rounded-lg px-3 py-2 text-sm"
        />
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
        >
          <option value="">Todos</option>
          <option value="client">Clientes</option>
          <option value="supplier">Proveedores</option>
        </select>
        <button onClick={load} className="px-3 py-2 border border-slate-300 rounded-lg text-sm hover:bg-slate-100">
          🔍 Buscar
        </button>
      </div>

      {showForm && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 mb-4 shadow-sm">
          <h2 className="font-semibold mb-3">{editingId ? 'Editar contacto' : 'Nuevo contacto'}</h2>
          {error && <div className="bg-red-50 text-red-700 p-2 rounded mb-3 text-sm">{error}</div>}
          <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input required placeholder="Nombre / Razón social" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="border rounded-lg px-3 py-2 text-sm">
              <option value="client">Cliente</option>
              <option value="supplier">Proveedor</option>
            </select>
            <input placeholder="RUC / Cédula" value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <input type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <input placeholder="Teléfono" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <input placeholder="Dirección" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="border rounded-lg px-3 py-2 text-sm" />
            <div className="md:col-span-2 flex gap-2 justify-end">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 border rounded-lg text-sm">Cancelar</button>
              <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm">Guardar</button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        {loading ? (
          <p className="p-6 text-center text-slate-500">Cargando...</p>
        ) : contacts.length === 0 ? (
          <p className="p-6 text-center text-slate-500">No hay contactos.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="p-3 text-left">Nombre</th>
                <th className="p-3 text-left">Tipo</th>
                <th className="p-3 text-left">RUC/Cédula</th>
                <th className="p-3 text-left">Email</th>
                <th className="p-3 text-left">Teléfono</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {contacts.map((c) => (
                <tr key={c._id} className="border-t hover:bg-slate-50">
                  <td className="p-3 font-medium">{c.name}</td>
                  <td className="p-3">
                    <span className={`px-2 py-1 rounded text-xs ${c.type === 'client' ? 'bg-green-100 text-green-800' : 'bg-orange-100 text-orange-800'}`}>
                      {c.type === 'client' ? 'Cliente' : 'Proveedor'}
                    </span>
                  </td>
                  <td className="p-3 text-slate-600">{c.taxId || '—'}</td>
                  <td className="p-3 text-slate-600">{c.email || '—'}</td>
                  <td className="p-3 text-slate-600">{c.phone || '—'}</td>
                  <td className="p-3 text-right space-x-2">
                    <button
  onClick={() => navigate(`/contactos/${c._id}`)}
  className="text-xs text-slate-600 hover:underline"
>
  Ver perfil
</button>
                    <button onClick={() => openEdit(c)} className="text-blue-600 hover:underline text-xs">Editar</button>
                    <button onClick={() => remove(c._id)} className="text-red-600 hover:underline text-xs">Eliminar</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}