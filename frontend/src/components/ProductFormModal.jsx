import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Button, Checkbox, DraftNotice, Field, Input, Modal, Select, Textarea,
} from './ui';
import { PRODUCT_TYPES, PRODUCT_UNITS } from '../lib/format';
import { draftKey, loadDraft, removeDraft, useDraft } from '../hooks/useDraft';

const emptyForm = (overrides = {}) => ({
  code: '',
  name: '',
  type: 'product',
  description: '',
  category: '',
  subcategory: '',
  brand: '',
  manufacturer: '',
  model: '',
  barcode: '',
  ean: '',
  upc: '',
  unit: 'Unidad',
  price: '',
  unitCost: '',
  taxRate: 15,
  discount: 0,
  trackStock: true,
  stock: '',
  minStock: '',
  maxStock: '',
  reorderPoint: '',
  reorderQuantity: '',
  location: '',
  requiresLot: false,
  requiresExpiry: false,
  weight: '',
  weightUnit: 'kg',
  imageUrl: '',
  warrantyMonths: '',
  warrantyDescription: '',
  tags: '',
  notes: '',
  active: true,
  isFeatured: false,
  publishedInCatalog: false,
  ...overrides,
});

const fromProduct = (p) => ({
  ...emptyForm(),
  code: p.code || '',
  name: p.name || '',
  type: p.type || 'product',
  description: p.description || '',
  category: p.category || '',
  subcategory: p.subcategory || '',
  brand: p.brand || '',
  manufacturer: p.manufacturer || '',
  model: p.model || '',
  barcode: p.barcode || '',
  ean: p.ean || '',
  upc: p.upc || '',
  unit: p.unit || 'Unidad',
  price: p.price ?? '',
  unitCost: p.unitCost ?? '',
  taxRate: p.taxRate ?? 15,
  discount: p.discount ?? 0,
  trackStock: p.trackStock !== false,
  stock: p.stock ?? '',
  minStock: p.minStock ?? '',
  maxStock: p.maxStock ?? '',
  reorderPoint: p.reorderPoint ?? '',
  reorderQuantity: p.reorderQuantity ?? '',
  location: p.location || '',
  requiresLot: Boolean(p.requiresLot),
  requiresExpiry: Boolean(p.requiresExpiry),
  weight: p.weight ?? '',
  weightUnit: p.weightUnit || 'kg',
  imageUrl: p.imageUrl || '',
  warrantyMonths: p.warranty?.months ?? '',
  warrantyDescription: p.warranty?.description || '',
  tags: (p.tags || []).join(', '),
  notes: p.notes || '',
  active: p.active !== false,
  isFeatured: Boolean(p.isFeatured),
  publishedInCatalog: Boolean(p.publishedInCatalog),
});

export default function ProductFormModal({
  open,
  onClose,
  product,
  categories = [],
  onSaved,
  defaults,
}) {
  const toast = useToast();
  const { activeCompany } = useCompany();
  const isEdit = Boolean(product?._id);
  const draftStorageKey = draftKey('product', activeCompany?._id, isEdit ? product._id : 'new');
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [codeCheck, setCodeCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [restored, setRestored] = useState(false);
  const [restoredAt, setRestoredAt] = useState(0);
  const defaultsRef = useRef(defaults);
  defaultsRef.current = defaults;
  const draft = useDraft(draftStorageKey, { form }, { enabled: open && !isEdit });

  useEffect(() => {
    if (!open) return;
    setError('');
    setCodeCheck(null);
    draft.revive();
    if (product?._id) {
      setForm(fromProduct(product));
      setRestored(false);
      setRestoredAt(0);
      return;
    }
    const base = emptyForm(defaultsRef.current || {});
    const saved = loadDraft(draftStorageKey);
    if (saved?.data?.form && JSON.stringify(saved.data.form) !== JSON.stringify(base)) {
      setForm({ ...base, ...saved.data.form });
      setRestored(true);
      setRestoredAt(saved.savedAt || 0);
    } else {
      if (saved) removeDraft(draftStorageKey);
      setForm(base);
      setRestored(false);
      setRestoredAt(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, product, draftStorageKey]);

  const discardDraft = () => {
    draft.discard();
    setForm(emptyForm(defaultsRef.current || {}));
    setRestored(false);
    setRestoredAt(0);
    setError('');
    setCodeCheck(null);
  };

  const set = (key, value) => setForm((p) => ({ ...p, [key]: value }));

  const checkCode = async () => {
    const code = form.code.trim();
    if (!code) {
      setCodeCheck({ available: false, reason: 'Ingresa un código para validar.' });
      return;
    }
    setChecking(true);
    try {
      const { data } = await api.get(`/products/validate-code/${encodeURIComponent(code)}`);
      setCodeCheck({
        ...data,
        available: isEdit && product?.code === code ? true : data.available,
      });
    } catch (err) {
      setCodeCheck({ available: false, reason: errorMessage(err) });
    } finally {
      setChecking(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.code.trim()) {
      setError('Ingresa un código único para el producto o servicio.');
      return;
    }
    if (!/^[A-Za-z0-9_.-]+$/.test(form.code.trim())) {
      setError('El código solo admite letras, números, guiones, puntos y guión bajo.');
      return;
    }
    if (form.name.trim().length < 2) {
      setError('Ingresa el nombre del producto o servicio (mínimo 2 caracteres).');
      return;
    }
    if (Number(form.price) < 0 || Number(form.unitCost) < 0) {
      setError('El precio y el costo no pueden ser negativos.');
      return;
    }
    if (isEdit && form.trackStock && Number(form.minStock) > Number(form.maxStock)) {
      setError('El stock mínimo no puede ser mayor que el stock máximo.');
      return;
    }
    if (!isEdit && form.trackStock && Number(form.stock) < 0) {
      setError('El stock inicial no puede ser negativo.');
      return;
    }

    const payload = {
      code: form.code.trim(),
      name: form.name.trim(),
      type: form.type,
      description: form.description.trim(),
      category: form.category.trim(),
      subcategory: form.subcategory.trim(),
      brand: form.brand.trim(),
      manufacturer: form.manufacturer.trim(),
      model: form.model.trim(),
      barcode: form.barcode.trim(),
      ean: form.ean.trim(),
      upc: form.upc.trim(),
      unit: form.unit,
      price: Number(form.price) || 0,
      unitCost: Number(form.unitCost) || 0,
      taxRate: Number(form.taxRate) || 0,
      discount: Number(form.discount) || 0,
      trackStock: form.type === 'service' ? false : Boolean(form.trackStock),
      minStock: Number(form.minStock) || 0,
      maxStock: Number(form.maxStock) || 0,
      reorderPoint: Number(form.reorderPoint) || 0,
      reorderQuantity: Number(form.reorderQuantity) || 0,
      location: form.location.trim(),
      requiresLot: Boolean(form.requiresLot),
      requiresExpiry: Boolean(form.requiresExpiry),
      weight: Number(form.weight) || 0,
      weightUnit: form.weightUnit,
      imageUrl: form.imageUrl.trim(),
      ...(Number(form.warrantyMonths) > 0 || form.warrantyDescription.trim()
        ? {
            warranty: {
              months: Number(form.warrantyMonths) || 0,
              description: form.warrantyDescription.trim(),
            },
          }
        : {}),
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      notes: form.notes.trim(),
      active: Boolean(form.active),
      isFeatured: Boolean(form.isFeatured),
      publishedInCatalog: Boolean(form.publishedInCatalog),
    };
    if (!isEdit) payload.stock = form.trackStock ? Number(form.stock) || 0 : 0;
    if (isEdit) delete payload.stock;

    setSaving(true);
    try {
      const { data } = isEdit
        ? await api.put(`/products/${product._id}`, payload)
        : await api.post('/products', payload);
      toast.success(isEdit ? 'Producto actualizado correctamente.' : 'Producto creado correctamente.');
      if (!isEdit) draft.clear();
      setRestored(false);
      onSaved?.(data);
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
      title={isEdit ? 'Editar producto' : 'Nuevo producto'}
      subtitle="Inventario, precios e impuestos del bien o servicio. El precio y la tarifa de IVA se usan al facturar."
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="product-form-modal" loading={saving}>
            {isEdit ? 'Guardar cambios' : 'Crear producto'}
          </Button>
        </>
      }
    >
      <form id="product-form-modal" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 12 }}>{error}</Alert>}
        {!isEdit && (
          <DraftNotice restored={restored} savedAt={restoredAt} onDiscard={discardDraft} />
        )}

        <div className="form-section-title">Datos principales</div>
        <div className="form-section-desc">
          El código es único por empresa y se usa en facturas, movimientos y reportes. El tipo define si controla inventario.
        </div>
        <div className="form-grid">
          <Field label="Código" required hint="Código único del producto o servicio (SKU). Solo letras, números, guiones, puntos y guión bajo.">
            <div className="row gap-8">
              <Input
                value={form.code}
                onChange={(e) => { set('code', e.target.value); setCodeCheck(null); }}
                maxLength={50}
                placeholder="PROD-001"
              />
              <Button variant="secondary" icon={ShieldCheck} onClick={checkCode} loading={checking}>Verificar</Button>
            </div>
          </Field>
          {codeCheck && (
            <div className="span-2">
              <Alert tone={codeCheck.available ? 'success' : 'danger'}>
                {codeCheck.available
                  ? `El código "${form.code}" está disponible.`
                  : codeCheck.reason || (codeCheck.existing ? `Ya existe: ${codeCheck.existing.name}` : 'Código no disponible.')}
              </Alert>
            </div>
          )}
          <Field label="Nombre" required hint="Nombre del bien o servicio tal como aparecerá en facturas y cotizaciones." className="span-2">
            <Input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={200} />
          </Field>
          <Field label="Tipo" required hint="Producto físico (controla stock), servicio (no controla stock) o kit (combinación de productos).">
            <Select
              value={form.type}
              onChange={(e) => {
                const v = e.target.value;
                set('type', v);
                if (v === 'service') set('trackStock', false);
              }}
            >
              {PRODUCT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </Field>
          <Field label="Unidad de medida" hint="Unidad en que se vende o comercializa: Unidad, Caja, Kilogramo, Hora, Servicio, etc.">
            <Select value={form.unit} onChange={(e) => set('unit', e.target.value)}>
              {PRODUCT_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </Select>
          </Field>
          <Field label="Categoría" optional hint="Agrupa productos para filtrar y reportar. Ej. Electrónica, Repuestos, Servicios.">
            <>
              <Input
                list="product-categories-list"
                value={form.category}
                onChange={(e) => set('category', e.target.value)}
                maxLength={100}
              />
              <datalist id="product-categories-list">
                {categories.map((c) => <option key={c} value={c} />)}
              </datalist>
            </>
          </Field>
          <Field label="Subcategoría" optional hint="Segundo nivel de clasificación, opcional.">
            <Input value={form.subcategory} onChange={(e) => set('subcategory', e.target.value)} maxLength={100} />
          </Field>
          <Field label="Descripción" optional hint="Detalle del producto o servicio que puede mostrarse en documentos y catálogo." className="span-2">
            <Textarea value={form.description} onChange={(e) => set('description', e.target.value)} rows={2} maxLength={1000} />
          </Field>
        </div>

        <div className="form-section-title" style={{ marginTop: 18 }}>Precios e impuestos</div>
        <div className="form-section-desc">
          El precio de venta se sugiere al facturar y la tarifa de IVA se envía al SRI (en Ecuador la tarifa general es 15 %).
        </div>
        <div className="form-grid">
          <Field label="Precio de venta" required hint="Precio unitario sin impuestos en dólares. Se usa como valor sugerido en facturas de venta.">
            <Input type="number" min="0" step="0.01" value={form.price} onChange={(e) => set('price', e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Costo unitario" hint="Costo de compra o producción. Se usa para calcular el costo promedio del inventario.">
            <Input type="number" min="0" step="0.01" value={form.unitCost} onChange={(e) => set('unitCost', e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Tarifa de IVA (%)" hint="Porcentaje de IVA aplicable: 15 % tarifa general, 0 % para productos o servicios exentos/no gravados.">
            <Input type="number" min="0" max="100" step="0.01" value={form.taxRate} onChange={(e) => set('taxRate', e.target.value)} />
          </Field>
          <Field label="Descuento (%)" optional hint="Porcentaje de descuento sugerido por defecto sobre el precio de venta.">
            <Input type="number" min="0" max="100" step="0.01" value={form.discount} onChange={(e) => set('discount', e.target.value)} />
          </Field>
          <Field label="Marca" optional hint="Marca del producto (ej. Samsung, HP).">
            <Input value={form.brand} onChange={(e) => set('brand', e.target.value)} maxLength={100} />
          </Field>
          <Field label="Fabricante" optional hint="Empresa fabricante del producto.">
            <Input value={form.manufacturer} onChange={(e) => set('manufacturer', e.target.value)} maxLength={100} />
          </Field>
          <Field label="Modelo" optional hint="Referencia o modelo del fabricante.">
            <Input value={form.model} onChange={(e) => set('model', e.target.value)} maxLength={100} />
          </Field>
          <Field label="Código de barras" optional hint="Código de barras principal (EAN/UPC) para escaneo.">
            <Input value={form.barcode} onChange={(e) => set('barcode', e.target.value)} maxLength={50} />
          </Field>
          <Field label="EAN" optional hint="Código EAN del producto (hasta 20 caracteres).">
            <Input value={form.ean} onChange={(e) => set('ean', e.target.value)} maxLength={20} />
          </Field>
          <Field label="UPC" optional hint="Código UPC del producto (hasta 20 caracteres).">
            <Input value={form.upc} onChange={(e) => set('upc', e.target.value)} maxLength={20} />
          </Field>
        </div>

        <div className="form-section-title" style={{ marginTop: 18 }}>Inventario</div>
        <div className="form-section-desc">
          El stock se modifica con facturas, ajustes y transferencias, no editando el campo directamente. Aquí defines mínimos y puntos de reorden.
        </div>
        <div className="form-grid">
          <div className="span-2">
            <Checkbox
              label="Controlar inventario"
              description="Si está activo, las facturas de venta descuentan stock y las de compra lo aumentan. Los servicios normalmente no controlan stock."
              checked={form.trackStock}
              onChange={(v) => set('trackStock', v)}
              disabled={form.type === 'service'}
            />
          </div>
          {!isEdit && form.trackStock && (
            <Field label="Stock inicial" hint="Cantidad física disponible al crear el producto. Se registra como movimiento inicial de inventario.">
              <Input type="number" min="0" step="0.0001" value={form.stock} onChange={(e) => set('stock', e.target.value)} />
            </Field>
          )}
          <Field label="Stock mínimo" optional hint="Cantidad mínima deseada. Cuando el stock cae a este nivel el producto se marca con stock bajo.">
            <Input type="number" min="0" step="0.0001" value={form.minStock} onChange={(e) => set('minStock', e.target.value)} disabled={!form.trackStock} />
          </Field>
          <Field label="Stock máximo" optional hint="Capacidad máxima de almacenamiento; debe ser mayor o igual al stock mínimo.">
            <Input type="number" min="0" step="0.0001" value={form.maxStock} onChange={(e) => set('maxStock', e.target.value)} disabled={!form.trackStock} />
          </Field>
          <Field label="Punto de reorden" optional hint="Nivel de stock que dispara una nueva orden de compra. Si es 0 se usa el stock mínimo.">
            <Input type="number" min="0" step="0.0001" value={form.reorderPoint} onChange={(e) => set('reorderPoint', e.target.value)} disabled={!form.trackStock} />
          </Field>
          <Field label="Cantidad de reorden" optional hint="Cantidad sugerida a comprar cuando se alcanza el punto de reorden.">
            <Input type="number" min="0" step="0.0001" value={form.reorderQuantity} onChange={(e) => set('reorderQuantity', e.target.value)} disabled={!form.trackStock} />
          </Field>
          <Field label="Ubicación" optional hint="Ubicación física en bodega o estantería (ej. Pasillo 3, Estante B).">
            <Input value={form.location} onChange={(e) => set('location', e.target.value)} maxLength={100} disabled={!form.trackStock} />
          </Field>
          <div className="span-2">
            <Checkbox
              label="Requiere lote"
              description="Marca si el producto se rastrea por lote (ej. alimentos, medicamentos)."
              checked={form.requiresLot}
              onChange={(v) => set('requiresLot', v)}
            />
          </div>
          <div className="span-2">
            <Checkbox
              label="Requiere fecha de vencimiento"
              description="Marca si el producto perece y necesita control de caducidad."
              checked={form.requiresExpiry}
              onChange={(v) => set('requiresExpiry', v)}
            />
          </div>
        </div>

        <div className="form-section-title" style={{ marginTop: 18 }}>Datos adicionales y publicación</div>
        <div className="form-section-desc">
          Peso, garantía, imagen y visibilidad en el catálogo. Todos son opcionales.
        </div>
        <div className="form-grid">
          <Field label="Peso" optional hint="Peso del producto para logística y guías de remisión.">
            <Input type="number" min="0" step="0.0001" value={form.weight} onChange={(e) => set('weight', e.target.value)} />
          </Field>
          <Field label="Unidad de peso" optional hint="Unidad en que se expresa el peso: kg, g, lb u oz.">
            <Select value={form.weightUnit} onChange={(e) => set('weightUnit', e.target.value)}>
              <option value="kg">Kilogramos (kg)</option>
              <option value="g">Gramos (g)</option>
              <option value="lb">Libras (lb)</option>
              <option value="oz">Onzas (oz)</option>
            </Select>
          </Field>
          <Field label="Meses de garantía" optional hint="Duración de la garantía en meses (0 a 120).">
            <Input type="number" min="0" max="120" value={form.warrantyMonths} onChange={(e) => set('warrantyMonths', e.target.value)} />
          </Field>
          <Field label="Detalle de garantía" optional hint="Condiciones o cobertura de la garantía.">
            <Input value={form.warrantyDescription} onChange={(e) => set('warrantyDescription', e.target.value)} maxLength={500} />
          </Field>
          <Field label="URL de imagen" optional hint="Enlace a la imagen principal del producto (http/https)." className="span-2">
            <Input value={form.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} maxLength={500} />
          </Field>
          <Field label="Etiquetas" optional hint="Palabras clave separadas por coma para búsquedas y agrupación." className="span-2">
            <Input value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="electrónica, importado" />
          </Field>
          <Field label="Notas internas" optional hint="Observaciones para tu equipo; no se imprimen en facturas." className="span-2">
            <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={2000} />
          </Field>
          <div className="span-2">
            <Checkbox
              label="Producto activo"
              description="Los productos inactivos no aparecen en el selector al facturar, pero conservan su historial."
              checked={form.active}
              onChange={(v) => set('active', v)}
            />
          </div>
          <div className="span-2">
            <Checkbox
              label="Producto destacado"
              description="Se muestra destacado en el catálogo o punto de venta."
              checked={form.isFeatured}
              onChange={(v) => set('isFeatured', v)}
            />
          </div>
          <div className="span-2">
            <Checkbox
              label="Publicado en catálogo"
              description="Visible para clientes en el catálogo en línea, si está habilitado."
              checked={form.publishedInCatalog}
              onChange={(v) => set('publishedInCatalog', v)}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}
