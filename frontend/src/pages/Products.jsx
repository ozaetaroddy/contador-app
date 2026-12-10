import { useEffect, useState } from 'react';
import api from '../api/axios';
import {
  Package, Plus, Search, X, AlertTriangle, Edit2, Trash2, History,
  Wrench, Boxes, TrendingDown, DollarSign,
} from 'lucide-react';

const EMPTY = {
  code: '', barcode: '', name: '', description: '', type: 'product',
  category: 'General', unit: 'Unidad', price: 0, unitCost: 0, taxRate: 15,
  trackStock: true, stock: 0, minStock: 0, maxStock: 0, active: true,
};

export default function Products() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [showAdjust, setShowAdjust] = useState(null);
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [movements, setMovements] = useState(null);
  const [movementProduct, setMovementProduct] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const params = {};
      if (search) params.search = search;
      if (filterCategory) params.category = filterCategory;
      const [pRes, cRes] = await Promise.all([
        api.get('/products', { params }),
        api.get('/products/categories'),
      ]);
      setProducts(pRes.data.data || []);
      setCategories(cRes.data || []);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [filterCategory]);

  const openNew = () => { setForm(EMPTY); setEditingId(null); setError(''); setShowForm(true); };
  const openEdit = (p) => {
    setForm({
      code: p.code, barcode: p.barcode || '', name: p.name, description: p.description || '',
      type: p.type, category: p.category || 'General', unit: p.unit || 'Unidad',
      price: p.price || 0, unitCost: p.unitCost || 0, taxRate: p.taxRate ?? 15,
      trackStock: p.trackStock ?? true, stock: p.stock || 0, minStock: p.minStock || 0,
      maxStock: p.maxStock || 0, active: p.active ?? true,
    });
    setEditingId(p._id); setError(''); setShowForm(true);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (editingId) await api.put(`/products/${editingId}`, form);
      else await api.post('/products', form);
      setShowForm(false); setEditingId(null); load();
    } catch (err) { setError(err.response?.data?.message || 'Error al guardar'); }
  };

  const remove = async (id) => {
    if (!confirm('¿Eliminar este producto?')) return;
    try { await api.delete(`/products/${id}`); load(); }
    catch (err) { alert(err.response?.data?.message || 'Error'); }
  };

  const submitAdjust = async () => {
    try {
      await api.post(`/products/${showAdjust._id}/adjust`, {
        quantity: Number(adjustAmount),
        reason: adjustReason,
      });
      setShowAdjust(null); setAdjustAmount(''); setAdjustReason(''); load();
    } catch (err) { alert(err.response?.data?.message || 'Error'); }
  };

  const openMovements = async (p) => {
    setMovementProduct(p);
    try {
      const { data } = await api.get(`/products/${p._id}/movements`);
      setMovements(data);
    } catch { setMovements([]); }
  };

  // KPIs
  const totalProducts = products.length;
  const totalStockValue = products.reduce((s, p) => s + ((p.stock || 0) * (p.avgCost || 0)), 0);
  const lowStockCount = products.filter((p) => p.trackStock && p.stock <= p.minStock).length;

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Productos e inventario</h1>
          <p className="text-sm text-slate-500">
            Registra aquí todo lo que compras o vendes. Los productos controlan stock automáticamente al facturar.
          </p>
        </div>
        <button
          onClick={openNew}
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 shadow-lg shadow-blue-500/20"
        >
          <Plus className="w-4 h-4" /> Nuevo producto
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
        <div className="bg-white border rounded-2xl p-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-100 text-blue-600 rounded-xl flex items-center justify-center">
            <Boxes className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs text-slate-500">Productos registrados</p>
            <p className="text-xl font-bold text-slate-900">{totalProducts}</p>
          </div>
        </div>
        <div className="bg-white border rounded-2xl p-4 flex items-center gap-3">
          <div className="w-10 h-10 bg-emerald-100 text-emerald-600 rounded-xl flex items-center justify-center">
            <DollarSign className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs text-slate-500">Valor del inventario</p>
            <p className="text-xl font-bold text-slate-900">${totalStockValue.toFixed(2)}</p>
          </div>
        </div>
        <div className="bg-white border rounded-2xl p-4 flex items-center gap-3">
          <div className={`w-10 h-10 ${lowStockCount > 0 ? 'bg-red-100 text-red-600' : 'bg-slate-100 text-slate-500'} rounded-xl flex items-center justify-center`}>
            <TrendingDown className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs text-slate-500">Stock bajo</p>
            <p className="text-xl font-bold text-slate-900">{lowStockCount}</p>
          </div>
        </div>
      </div>

      {/* Buscador */}
      <div className="bg-white border rounded-2xl p-3 mb-4 flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por nombre, código o categoría..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            className="w-full border border-slate-200 rounded-xl pl-10 pr-3 py-2 text-sm"
          />
        </div>
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          className="border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
        >
          <option value="">Todas las categorías</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button onClick={load} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-sm font-medium">
          Buscar
        </button>
      </div>

      {/* Formulario */}
      {showForm && (
        <div className="bg-white border rounded-2xl p-6 mb-4 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-semibold text-slate-900">{editingId ? 'Editar producto' : 'Nuevo producto'}</h2>
              <p className="text-xs text-slate-500">
                {form.type === 'service'
                  ? 'Los servicios no controlan inventario'
                  : 'Los productos controlan inventario cuando se facturan'}
              </p>
            </div>
            <button onClick={() => setShowForm(false)} className="text-slate-400 hover:text-slate-600"><X className="w-5 h-5" /></button>
          </div>
          {error && <div className="bg-red-50 text-red-700 p-3 rounded-xl mb-3 text-sm">{error}</div>}
          <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Código *</label>
              <input required placeholder="Ej: PROD-001" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Código de barras</label>
              <input placeholder="Opcional" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Tipo</label>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value, trackStock: e.target.value === 'product' })} className="w-full border rounded-xl px-3 py-2 text-sm bg-white">
                <option value="product">Producto (con stock)</option>
                <option value="service">Servicio (sin stock)</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Nombre *</label>
              <input required placeholder="Ej: Cuaderno universitario" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Categoría</label>
              <input placeholder="Ej: Papelería" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-slate-600 mb-1">Descripción</label>
              <input placeholder="Descripción breve del producto" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Unidad de medida</label>
              <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className="w-full border rounded-xl px-3 py-2 text-sm bg-white">
                {['Unidad', 'Caja', 'Kilogramo', 'Litro', 'Metro', 'Hora', 'Servicio', 'Docena', 'Par'].map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-1">Unidades como Unidad/Par/Docena/Caja usan enteros</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Precio de venta</label>
              <input type="number" min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Costo de compra</label>
              <input type="number" min="0" step="0.01" value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: Number(e.target.value) })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">IVA %</label>
              <input type="number" min="0" max="100" step="1" value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })} className="w-full border rounded-xl px-3 py-2 text-sm" />
            </div>

            {form.type === 'product' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Stock inicial</label>
                  <input type="number" step="1" value={form.stock} onChange={(e) => setForm({ ...form, stock: Math.round(Number(e.target.value)) })} className="w-full border rounded-xl px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Stock mínimo (alerta)</label>
                  <input type="number" step="1" value={form.minStock} onChange={(e) => setForm({ ...form, minStock: Math.round(Number(e.target.value)) })} className="w-full border rounded-xl px-3 py-2 text-sm" />
                </div>
              </>
            )}

            <div className="md:col-span-3 flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-sm border rounded-xl">Cancelar</button>
              <button type="submit" className="px-6 py-2 text-sm bg-blue-600 text-white rounded-xl">Guardar</button>
            </div>
          </form>
        </div>
      )}

      {/* Tabla */}
      <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
        {loading ? <p className="p-6 text-center text-slate-500">Cargando...</p> :
          products.length === 0 ? (
            <div className="p-12 text-center">
              <Package className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="font-medium text-slate-700">Aún no hay productos</p>
              <p className="text-sm text-slate-500 mt-1">Crea tu primer producto para empezar a facturar con inventario.</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="p-3 text-left">Código</th>
                  <th className="p-3 text-left">Producto</th>
                  <th className="p-3 text-left">Categoría</th>
                  <th className="p-3 text-right">Precio</th>
                  <th className="p-3 text-right">Costo</th>
                  <th className="p-3 text-center">Stock</th>
                  <th className="p-3 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p._id} className="border-t hover:bg-slate-50">
                    <td className="p-3 font-mono text-xs">{p.code}</td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        {p.type === 'service' ? (
                          <Wrench className="w-4 h-4 text-purple-500" />
                        ) : (
                          <Package className="w-4 h-4 text-blue-500" />
                        )}
                        <div>
                          <p className="font-medium text-slate-900">{p.name}</p>
                          <p className="text-xs text-slate-500">
                            {p.type === 'service' ? 'Servicio' : `Producto · ${p.unit}`}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="p-3 text-slate-600">{p.category}</td>
                    <td className="p-3 text-right">${(p.price || 0).toFixed(2)}</td>
                    <td className="p-3 text-right">${(p.avgCost || 0).toFixed(2)}</td>
                    <td className="p-3 text-center">
                      {p.trackStock ? (
                        <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${
                          p.stock <= p.minStock ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
                        }`}>
                          {p.stock <= p.minStock && <AlertTriangle className="w-3 h-3" />}
                          {p.stock} {p.unit?.slice(0, 3).toLowerCase()}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center justify-center gap-1">
                        <button onClick={() => openEdit(p)} title="Editar" className="p-1.5 text-blue-600 hover:bg-blue-50 rounded"><Edit2 className="w-4 h-4" /></button>
                        <button onClick={() => openMovements(p)} title="Historial" className="p-1.5 text-slate-600 hover:bg-slate-100 rounded"><History className="w-4 h-4" /></button>
                        {p.trackStock && (
                          <button onClick={() => { setShowAdjust(p); setAdjustAmount(''); setAdjustReason(''); }} title="Ajustar stock" className="p-1.5 text-orange-600 hover:bg-orange-50 rounded"><Package className="w-4 h-4" /></button>
                        )}
                        <button onClick={() => remove(p._id)} title="Eliminar" className="p-1.5 text-red-600 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>

      {/* Modal ajuste */}
      {showAdjust && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl">
            <h3 className="font-bold mb-3 text-slate-900">Ajustar stock</h3>
            <p className="text-sm text-slate-600 mb-4">
              Producto: <strong>{showAdjust.name}</strong> · Stock actual: <strong>{showAdjust.stock}</strong>
            </p>
            <div className="space-y-2">
              <input
                type="number"
                step="1"
                placeholder="Cantidad (+ entrada, - salida)"
                value={adjustAmount}
                onChange={(e) => setAdjustAmount(e.target.value)}
                className="w-full border rounded-xl px-3 py-2 text-sm"
              />
              <input
                placeholder="Motivo del ajuste"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                className="w-full border rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setShowAdjust(null)} className="px-4 py-2 text-sm border rounded-xl">Cancelar</button>
              <button onClick={submitAdjust} className="px-4 py-2 text-sm bg-blue-600 text-white rounded-xl">Aplicar ajuste</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal historial */}
      {movements && movementProduct && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 max-w-3xl w-full max-h-[80vh] overflow-y-auto shadow-2xl">
            <div className="flex justify-between items-center mb-4">
              <div>
                <h3 className="font-bold text-slate-900">Historial de movimientos</h3>
                <p className="text-sm text-slate-500">{movementProduct.name}</p>
              </div>
              <button onClick={() => { setMovements(null); setMovementProduct(null); }} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            {movements.length === 0 ? (
              <p className="text-slate-500 text-sm">Sin movimientos registrados.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="p-2 text-left">Fecha</th>
                    <th className="p-2 text-left">Tipo</th>
                    <th className="p-2 text-right">Cant.</th>
                    <th className="p-2 text-right">Antes</th>
                    <th className="p-2 text-right">Después</th>
                    <th className="p-2 text-left">Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => (
                    <tr key={m._id} className="border-t">
                      <td className="p-2 text-xs">{new Date(m.createdAt).toLocaleString('es-EC')}</td>
                      <td className="p-2 text-xs capitalize">{m.type}</td>
                      <td className={`p-2 text-right font-medium ${m.type === 'in' ? 'text-emerald-600' : 'text-red-600'}`}>
                        {m.type === 'in' ? '+' : '-'}{m.quantity}
                      </td>
                      <td className="p-2 text-right text-slate-500">{m.before}</td>
                      <td className="p-2 text-right">{m.after}</td>
                      <td className="p-2 text-xs text-slate-600">{m.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}