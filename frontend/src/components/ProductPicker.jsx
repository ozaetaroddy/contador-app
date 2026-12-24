import React, { useMemo, useState } from 'react';
import { Package } from 'lucide-react';
import SearchableSelect from './SearchableSelect';
import ProductFormModal from './ProductFormModal';

/**
 * Selector de producto con búsqueda y creación rápida (mismo patrón que
 * ContactPicker). Al elegir "Crear producto nuevo" abre el formulario de
 * producto y lo deja seleccionado en la línea.
 */
export default function ProductPicker({
  value,
  products = [],
  onSelect,
  onCreated,
  disabled = false,
  placeholder = 'Seleccionar o crear producto…',
  ariaLabel = 'Producto',
  createDefaults = {},
  error,
}) {
  const [modalOpen, setModalOpen] = useState(false);

  const options = useMemo(
    () =>
      products.map((p) => ({
        value: p._id,
        label: p.name,
        sublabel: [
          p.code,
          !p.trackStock ? 'Servicio' : p.type === 'kit' ? 'Kit' : null,
        ].filter(Boolean).join(' · '),
        search: `${p.code || ''} ${p.name || ''} ${p.barcode || ''} ${p.brand || ''}`,
      })),
    [products]
  );

  const categories = useMemo(
    () => [...new Set(products.map((p) => p.category).filter(Boolean))],
    [products]
  );

  const handleChange = (nextValue) => {
    if (!nextValue) {
      onSelect?.(null);
      return;
    }
    const product = products.find((p) => String(p._id) === String(nextValue)) || null;
    onSelect?.(product);
  };

  const handleSaved = (created) => {
    onCreated?.(created);
    setModalOpen(false);
  };

  return (
    <>
      <SearchableSelect
        value={value || ''}
        onChange={handleChange}
        options={options}
        disabled={disabled}
        error={error}
        placeholder={placeholder}
        clearable
        onCreate={() => setModalOpen(true)}
        createLabel="Crear producto nuevo"
        createIcon={Package}
        ariaLabel={ariaLabel}
      />
      <ProductFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        defaults={createDefaults}
        categories={categories}
        onSaved={handleSaved}
      />
    </>
  );
}
