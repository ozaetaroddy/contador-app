import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus, RefreshCw, Download, Pencil, Trash2, Eye, Calculator, Archive,
  RotateCcw, Building2, Wallet, TrendingDown, CalendarDays, CheckCircle2,
  AlertTriangle, Clock,
} from 'lucide-react';
import api, { cleanParams, downloadFile, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, ConfirmModal, EmptyState, Field,
  IconButton, Input, Loading, Modal, PageHeader, Pagination, ProgressBar,
  SearchInput, Select, StatCard, Textarea,
} from '../components/ui';
import {
  dateInput, fixedAssetCategoryLabel, formatDate, money, plural, todayISO,
} from '../lib/format';

const accountId = (value) => (value && typeof value === 'object' ? value._id : value) || '';

const addMonthsToDateInput = (dateStr, months) => {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(dateStr || ''))) return '';
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const idx = y * 12 + (m - 1) + Number(months || 0);
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

function withCurrentOption(options, current) {
  if (!current) return options;
  const id = accountId(current);
  if (!id || options.some((o) => String(o._id) === String(id))) return options;
  const info = current?._id ? current : null;
  if (!info) return options;
  return [...options, info];
}

// ─── Modal de creación / edición ─────────────────────
function AssetFormModal({ open, onClose, onSaved, asset, meta, accounts }) {
  const toast = useToast();
  const isEdit = Boolean(asset?._id);
  const categories = useMemo(() => meta?.categories || [], [meta]);
  const [form, setForm] = useState({
    code: '', name: '', description: '', category: 'otro',
    location: '', responsible: '', serialNumber: '', supplierName: '', invoiceReference: '',
    acquisitionDate: todayISO(), inServiceDate: todayISO(),
    acquisitionCost: '', residualValue: '0', usefulLifeMonths: 120,
    assetAccount: '', accumulatedAccount: '', expenseAccount: '', notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const locked = isEdit && Number(asset?.depreciationCount || 0) > 0;

  const assetOptions = useMemo(() => {
    const list = (accounts || []).filter((a) => a.type === 'activo' && !a.isContraAccount);
    return withCurrentOption(list, asset?.assetAccountInfo || asset?.assetAccount);
  }, [accounts, asset]);

  const accumulatedOptions = useMemo(() => {
    const activos = (accounts || []).filter((a) => a.type === 'activo');
    const contras = activos.filter((a) => a.isContraAccount);
    const base = contras.length > 0 ? contras : activos;
    return withCurrentOption(base, asset?.accumulatedAccountInfo || asset?.accumulatedAccount);
  }, [accounts, asset]);

  const expenseOptions = useMemo(() => {
    const list = (accounts || []).filter((a) => ['gasto', 'costo'].includes(a.type));
    return withCurrentOption(list, asset?.expenseAccountInfo || asset?.expenseAccount);
  }, [accounts, asset]);

  const findAccountByCode = useCallback(
    (list, code) => (code ? list.find((a) => a.code === code) : null),
    []
  );

  const applyCategoryDefaults = useCallback((category, base) => {
    const cat = categories.find((c) => c.value === category);
    const suggested = meta?.suggestedAccounts || {};
    const next = { ...base };
    if (cat?.defaultUsefulLifeMonths) next.usefulLifeMonths = cat.defaultUsefulLifeMonths;
    const assetAcc = findAccountByCode(assetOptions, cat?.defaultAccountCode);
    if (assetAcc) next.assetAccount = assetAcc._id;
    const accAcc = findAccountByCode(accumulatedOptions, suggested.accumulatedCode);
    if (accAcc) next.accumulatedAccount = accAcc._id;
    const expAcc = findAccountByCode(expenseOptions, suggested.expenseCode);
    if (expAcc) next.expenseAccount = expAcc._id;
    return next;
  }, [categories, meta, assetOptions, accumulatedOptions, expenseOptions, findAccountByCode]);

  const defaultsRef = useRef(applyCategoryDefaults);
  defaultsRef.current = applyCategoryDefaults;
  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;

  useEffect(() => {
    if (!open) return;
    setError('');
    if (asset?._id) {
      setForm({
        code: asset.code || '',
        name: asset.name || '',
        description: asset.description || '',
        category: asset.category || 'otro',
        location: asset.location || '',
        responsible: asset.responsible || '',
        serialNumber: asset.serialNumber || '',
        supplierName: asset.supplierName || '',
        invoiceReference: asset.invoiceReference || '',
        acquisitionDate: dateInput(asset.acquisitionDate) || todayISO(),
        inServiceDate: dateInput(asset.inServiceDate) || dateInput(asset.acquisitionDate) || todayISO(),
        acquisitionCost: asset.acquisitionCost !== undefined ? String(asset.acquisitionCost) : '',
        residualValue: asset.residualValue !== undefined ? String(asset.residualValue) : '0',
        usefulLifeMonths: asset.usefulLifeMonths || 120,
        assetAccount: accountId(asset.assetAccount),
        accumulatedAccount: accountId(asset.accumulatedAccount),
        expenseAccount: accountId(asset.expenseAccount),
        notes: asset.notes || '',
      });
    } else {
      const cats = categoriesRef.current;
      const catValue = cats.some((c) => c.value === 'equipos_computo')
        ? 'equipos_computo'
        : (cats[0]?.value || 'otro');
      setForm(defaultsRef.current(catValue, {
        code: '', name: '', description: '', category: catValue,
        location: '', responsible: '', serialNumber: '', supplierName: '', invoiceReference: '',
        acquisitionDate: todayISO(), inServiceDate: todayISO(),
        acquisitionCost: '', residualValue: '0',
        usefulLifeMonths: 120,
        assetAccount: '', accumulatedAccount: '', expenseAccount: '', notes: '',
      }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, asset]);

  // Si las cuentas se cargan después de abrir el modal, completar sugeridas.
  useEffect(() => {
    if (!open || isEdit || !accounts?.length) return;
    setForm((prev) => {
      if (prev.assetAccount && prev.accumulatedAccount && prev.expenseAccount) return prev;
      const cat = categories.find((c) => c.value === prev.category);
      if (!cat) return prev;
      return applyCategoryDefaults(prev.category, prev);
    });
  }, [open, isEdit, accounts, categories, applyCategoryDefaults]);

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const onCategoryChange = (value) => {
    setForm((prev) => {
      const next = { ...prev, category: value };
      if (!isEdit && !locked) {
        return applyCategoryDefaults(value, next);
      }
      return next;
    });
  };

  const preview = useMemo(() => {
    const cost = Number(form.acquisitionCost || 0);
    const residual = Number(form.residualValue || 0);
    const months = Number(form.usefulLifeMonths || 0);
    const base = Math.max(0, cost - residual);
    const monthly = months > 0 && base > 0 ? base / months : 0;
    const start = dateInput(form.inServiceDate || form.acquisitionDate);
    const startPeriod = start ? start.slice(0, 7) : '';
    const endPeriod = start && months > 0
      ? addMonthsToDateInput(start, months - 1).slice(0, 7)
      : '';
    return { base, monthly, startPeriod, endPeriod };
  }, [form.acquisitionCost, form.residualValue, form.usefulLifeMonths, form.inServiceDate, form.acquisitionDate]);

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setError('');
    if (form.name.trim().length < 2) {
      setError('Escribe un nombre de al menos 2 caracteres.');
      return;
    }
    if (!form.acquisitionDate) {
      setError('Selecciona la fecha de adquisición.');
      return;
    }
    if (!form.inServiceDate) {
      setError('Selecciona la fecha de puesta en servicio.');
      return;
    }
    if (new Date(form.inServiceDate) < new Date(form.acquisitionDate)) {
      setError('La fecha de puesta en servicio no puede ser anterior a la fecha de adquisición.');
      return;
    }
    const cost = Number(form.acquisitionCost);
    if (!Number.isFinite(cost) || cost <= 0) {
      setError('Ingresa un costo de adquisición mayor que cero.');
      return;
    }
    const residual = Number(form.residualValue || 0);
    if (!Number.isFinite(residual) || residual < 0) {
      setError('El valor residual debe ser cero o mayor.');
      return;
    }
    if (residual >= cost) {
      setError('El valor residual debe ser menor que el costo de adquisición.');
      return;
    }
    const months = Number(form.usefulLifeMonths);
    if (!Number.isInteger(months) || months < 1 || months > 1200) {
      setError('La vida útil debe ser un número entero de meses entre 1 y 1200.');
      return;
    }
    if (!isEdit && (!form.assetAccount || !form.accumulatedAccount || !form.expenseAccount)) {
      setError('Selecciona las tres cuentas contables del activo.');
      return;
    }
    if (form.assetAccount && form.assetAccount === form.accumulatedAccount) {
      setError('La cuenta del activo y la de depreciación acumulada deben ser distintas.');
      return;
    }

    const descriptive = {
      code: form.code.trim(),
      name: form.name.trim(),
      description: form.description.trim(),
      category: form.category,
      location: form.location.trim(),
      responsible: form.responsible.trim(),
      serialNumber: form.serialNumber.trim(),
      supplierName: form.supplierName.trim(),
      invoiceReference: form.invoiceReference.trim(),
      notes: form.notes.trim(),
    };
    const accounting = {
      acquisitionDate: form.acquisitionDate,
      inServiceDate: form.inServiceDate,
      acquisitionCost: cost,
      residualValue: residual,
      usefulLifeMonths: months,
      assetAccount: form.assetAccount,
      accumulatedAccount: form.accumulatedAccount,
      expenseAccount: form.expenseAccount,
    };

    setSaving(true);
    try {
      if (isEdit) {
        const payload = locked ? descriptive : { ...descriptive, ...accounting };
        const { data } = await api.patch(`/fixed-assets/${asset._id}`, payload);
        toast.success(`Activo "${data.name}" actualizado.`);
      } else {
        const { data } = await api.post('/fixed-assets', { ...descriptive, ...accounting });
        toast.success(`Activo ${data.code} creado correctamente.`);
      }
      onSaved?.();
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
      title={isEdit ? `Editar activo · ${asset?.code || ''}` : 'Nuevo activo fijo'}
      subtitle={isEdit
        ? 'Actualiza los datos del activo y su configuración contable.'
        : 'Registra un bien para controlar su depreciación mensual y contabilizarla automáticamente.'}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="asset-form" loading={saving}>
            {isEdit ? 'Guardar cambios' : 'Crear activo'}
          </Button>
        </>
      }
    >
      <form id="asset-form" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}
        {locked && (
          <Alert tone="warning" icon={AlertTriangle} title="Valores contables bloqueados" style={{ marginBottom: 14 }}>
            Este activo ya tiene depreciaciones contabilizadas. Puedes editar los datos descriptivos
            (nombre, ubicación, responsable, notas), pero el costo, las fechas, la vida útil y las cuentas
            contables quedan bloqueados para preservar los asientos ya generados.
          </Alert>
        )}
        {!isEdit && meta?.disclaimer && (
          <Alert tone="info" style={{ marginBottom: 14 }}>
            {meta.disclaimer}
          </Alert>
        )}
        {!isEdit && accounts && accounts.length === 0 && (
          <Alert tone="warning" style={{ marginBottom: 14 }}>
            No hay cuentas contables activas. Configura tu plan de cuentas antes de registrar activos.
          </Alert>
        )}

        <div className="form-section-title">Datos generales</div>
        <div className="form-grid">
          <Field label="Nombre del activo" required className="span-2">
            <Input
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Ej. Laptop Dell Latitude 5440"
              maxLength={200}
            />
          </Field>
          <Field label="Código" optional hint="Si lo dejas vacío se asigna el siguiente AF-####.">
            <Input
              value={form.code}
              onChange={(e) => set('code', e.target.value.toUpperCase())}
              placeholder="AF-0001"
              maxLength={30}
            />
          </Field>
          <Field label="Categoría" required>
            <Select value={form.category} onChange={(e) => onCategoryChange(e.target.value)}>
              {categories.length === 0 && <option value="otro">Otros activos</option>}
              {categories.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Descripción" optional className="span-2">
            <Textarea
              rows={2}
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Marca, modelo, características o uso del activo"
              maxLength={1000}
            />
          </Field>
        </div>

        <div className="form-section-title" style={{ marginTop: 18 }}>Adquisición y servicio</div>
        <div className="form-grid-3">
          <Field label="Fecha de adquisición" required>
            <Input
              type="date"
              value={form.acquisitionDate}
              onChange={(e) => {
                const v = e.target.value;
                setForm((prev) => ({
                  ...prev,
                  acquisitionDate: v,
                  inServiceDate: !isEdit && prev.inServiceDate === prev.acquisitionDate ? v : prev.inServiceDate,
                }));
              }}
              disabled={locked}
            />
          </Field>
          <Field label="Fecha de puesta en servicio" required hint="Desde qué mes se deprecia el activo.">
            <Input
              type="date"
              value={form.inServiceDate}
              onChange={(e) => set('inServiceDate', e.target.value)}
              disabled={locked}
            />
          </Field>
          <Field label="Vida útil (meses)" required hint="Referencial según LORTI; editable.">
            <Input
              type="number"
              min="1"
              max="1200"
              step="1"
              value={form.usefulLifeMonths}
              onChange={(e) => set('usefulLifeMonths', e.target.value)}
              disabled={locked}
            />
          </Field>
          <Field label="Costo de adquisición (USD)" required>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={form.acquisitionCost}
              onChange={(e) => set('acquisitionCost', e.target.value)}
              placeholder="0,00"
              disabled={locked}
            />
          </Field>
          <Field label="Valor residual (USD)" optional hint="Valor estimado al final de la vida útil.">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={form.residualValue}
              onChange={(e) => set('residualValue', e.target.value)}
              placeholder="0,00"
              disabled={locked}
            />
          </Field>
          <Field label="Número de serie" optional>
            <Input
              value={form.serialNumber}
              onChange={(e) => set('serialNumber', e.target.value)}
              placeholder="SN-000000"
              maxLength={100}
            />
          </Field>
          <Field label="Ubicación" optional>
            <Input
              value={form.location}
              onChange={(e) => set('location', e.target.value)}
              placeholder="Ej. Oficina matriz"
              maxLength={200}
            />
          </Field>
          <Field label="Responsable" optional>
            <Input
              value={form.responsible}
              onChange={(e) => set('responsible', e.target.value)}
              placeholder="Persona a cargo del activo"
              maxLength={200}
            />
          </Field>
          <Field label="Proveedor" optional>
            <Input
              value={form.supplierName}
              onChange={(e) => set('supplierName', e.target.value)}
              placeholder="Nombre del proveedor"
              maxLength={200}
            />
          </Field>
          <Field label="Referencia de factura" optional className="span-2">
            <Input
              value={form.invoiceReference}
              onChange={(e) => set('invoiceReference', e.target.value)}
              placeholder="Ej. 001-001-000012345"
              maxLength={100}
            />
          </Field>
        </div>

        {preview.monthly > 0 && (
          <div className="summary-box" style={{ marginTop: 14 }}>
            <div className="summary-row">
              <span>Base depreciable</span>
              <strong>{money(preview.base)}</strong>
            </div>
            <div className="summary-row">
              <span>Cuota mensual en línea recta</span>
              <strong>{money(preview.monthly)}</strong>
            </div>
            <div className="summary-row total">
              <span>Período de depreciación</span>
              <strong>{preview.startPeriod} → {preview.endPeriod}</strong>
            </div>
          </div>
        )}

        <div className="form-section-title" style={{ marginTop: 18 }}>Cuentas contables</div>
        <div className="form-grid-3">
          <Field label="Cuenta del activo" required hint="Cuenta de propiedad, planta y equipo.">
            <Select value={form.assetAccount} onChange={(e) => set('assetAccount', e.target.value)} disabled={locked}>
              <option value="">Seleccionar cuenta…</option>
              {assetOptions.map((a) => (
                <option key={a._id} value={a._id}>{a.code} · {a.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Depreciación acumulada" required hint="Cuenta contra-activo de depreciación acumulada.">
            <Select value={form.accumulatedAccount} onChange={(e) => set('accumulatedAccount', e.target.value)} disabled={locked}>
              <option value="">Seleccionar cuenta…</option>
              {accumulatedOptions.map((a) => (
                <option key={a._id} value={a._id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Gasto por depreciación" required hint="Cuenta de gasto o costo para el débito.">
            <Select value={form.expenseAccount} onChange={(e) => set('expenseAccount', e.target.value)} disabled={locked}>
              <option value="">Seleccionar cuenta…</option>
              {expenseOptions.map((a) => (
                <option key={a._id} value={a._id}>{a.code} · {a.name}</option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="form-grid" style={{ marginTop: 12 }}>
          <Field label="Notas" optional className="span-2">
            <Textarea
              rows={2}
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="Observaciones internas, póliza, garantía o detalles adicionales"
              maxLength={2000}
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

// ─── Modal de detalle con tabla de depreciación ──────
function AssetDetailModal({ open, onClose, assetId, refreshToken, canWrite, onRequestDepreciate }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!assetId) return;
    if (!silent) setLoading(true);
    setError('');
    try {
      const { data } = await api.get(`/fixed-assets/${assetId}`);
      setDetail(data);
    } catch (err) {
      setError(errorMessage(err));
      if (!silent) setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [assetId]);

  useEffect(() => {
    if (!open) return;
    setDetail(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, assetId]);

  useEffect(() => {
    if (!open || !refreshToken) return;
    load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);

  const pendingNext = detail
    && detail.status === 'active'
    && detail.nextPendingPeriod
    && detail.nextPendingPeriod <= detail.currentPeriod
    ? detail.nextPendingPeriod
    : null;

  const schedule = detail?.schedule || [];
  const postedCount = schedule.filter((r) => r.status === 'posted').length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={detail ? `${detail.code} · ${detail.name}` : 'Detalle del activo'}
      subtitle={detail ? `${fixedAssetCategoryLabel(detail.category)} · ${detail.status === 'disposed' ? 'Dado de baja' : 'Activo'}` : 'Cargando información del activo…'}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cerrar</Button>
          {canWrite && pendingNext && (
            <Button
              variant="primary"
              icon={Calculator}
              onClick={() => onRequestDepreciate(detail, pendingNext)}
            >
              Depreciar {pendingNext}
            </Button>
          )}
        </>
      }
    >
      {loading && !detail ? (
        <Loading label="Cargando activo y tabla de depreciación…" />
      ) : error ? (
        <Alert tone="danger" title="No se pudo cargar el activo" action={<Button variant="secondary" size="sm" onClick={load}>Reintentar</Button>}>
          {error}
        </Alert>
      ) : detail ? (
        <>
          {detail.status === 'disposed' && (
            <Alert tone="warning" icon={Archive} style={{ marginBottom: 14 }}>
              Activo dado de baja{detail.disposalDate ? ` el ${formatDate(detail.disposalDate)}` : ''}
              {detail.disposalReason ? ` · ${detail.disposalReason}` : ''}. No se puede seguir depreciando.
            </Alert>
          )}
          {detail.fullyDepreciated && (
            <Alert tone="success" icon={CheckCircle2} style={{ marginBottom: 14 }}>
              Este activo completó su vida útil y alcanzó su valor residual.
            </Alert>
          )}

          <div className="summary-box" style={{ marginBottom: 14 }}>
            <div className="summary-row">
              <span>Costo de adquisición</span>
              <strong>{money(detail.acquisitionCost)}</strong>
            </div>
            <div className="summary-row">
              <span>Depreciación acumulada ({postedCount} de {schedule.length} cuotas)</span>
              <strong>{money(detail.accumulatedDepreciation)}</strong>
            </div>
            <div className="summary-row">
              <span>Cuota mensual · Vida útil {detail.usefulLifeMonths} meses</span>
              <strong>{money(detail.monthlyDepreciation)}</strong>
            </div>
            <div className="summary-row total">
              <span>Valor en libros</span>
              <strong>{money(detail.bookValue)}</strong>
            </div>
            <div style={{ marginTop: 10 }}>
              <ProgressBar value={detail.progress} tone={detail.fullyDepreciated ? 'green' : 'blue'} />
            </div>
          </div>

          <div className="form-grid" style={{ marginBottom: 14 }}>
            <div className="info-item">
              <span className="muted xsmall">Período de depreciación</span>
              <div className="strong">{detail.startPeriod} → {detail.endPeriod}</div>
            </div>
            <div className="info-item">
              <span className="muted xsmall">Próximo período pendiente</span>
              <div className="strong">{detail.nextPendingPeriod || '—'}</div>
            </div>
            <div className="info-item">
              <span className="muted xsmall">Cuenta del activo</span>
              <div className="strong">
                {detail.assetAccount?.code ? `${detail.assetAccount.code} · ${detail.assetAccount.name}` : '—'}
              </div>
            </div>
            <div className="info-item">
              <span className="muted xsmall">Depreciación acumulada</span>
              <div className="strong">
                {detail.accumulatedAccount?.code ? `${detail.accumulatedAccount.code} · ${detail.accumulatedAccount.name}` : '—'}
              </div>
            </div>
            <div className="info-item">
              <span className="muted xsmall">Gasto por depreciación</span>
              <div className="strong">
                {detail.expenseAccount?.code ? `${detail.expenseAccount.code} · ${detail.expenseAccount.name}` : '—'}
              </div>
            </div>
            <div className="info-item">
              <span className="muted xsmall">Adquisición / servicio</span>
              <div className="strong">
                {formatDate(detail.acquisitionDate)} · {formatDate(detail.inServiceDate)}
              </div>
            </div>
          </div>

          <div className="row between mb-8 wrap" style={{ gap: 8 }}>
            <span className="form-section-title" style={{ margin: 0 }}>Tabla de depreciación</span>
            <Badge tone={detail.fullyDepreciated ? 'success' : 'info'}>
              {money(detail.accumulatedDepreciation)} de {money(detail.depreciableBase)} depreciados
            </Badge>
          </div>

          <div className="table-wrap" style={{ maxHeight: 380, overflowY: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Período</th>
                  <th className="num">Cuota</th>
                  <th className="num">Acumulada</th>
                  <th className="num">Valor en libros</th>
                  <th>Estado</th>
                  <th>Asiento</th>
                </tr>
              </thead>
              <tbody>
                {schedule.map((row) => {
                  const isFuture = row.period > detail.currentPeriod;
                  const isPosted = row.status === 'posted';
                  return (
                    <tr key={row.period}>
                      <td><span className="strong" style={{ fontVariantNumeric: 'tabular-nums' }}>{row.period}</span></td>
                      <td className="num">{money(row.amount)}</td>
                      <td className="num">{money(row.accumulated)}</td>
                      <td className="num strong">{money(row.bookValue)}</td>
                      <td>
                        {isPosted ? (
                          <Badge tone="success">Contabilizada</Badge>
                        ) : isFuture ? (
                          <Badge tone="neutral">Futura</Badge>
                        ) : (
                          <Badge tone="warning">Pendiente</Badge>
                        )}
                      </td>
                      <td>
                        {row.journalEntry?.number ? (
                          <span className="strong" style={{ fontSize: 12 }}>{row.journalEntry.number}</span>
                        ) : (
                          <span className="tertiary">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </Modal>
  );
}

// ─── Modal de depreciación en lote ───────────────────
function BatchDepreciateModal({ open, onClose, currentPeriod, onDone }) {
  const toast = useToast();
  const [period, setPeriod] = useState(currentPeriod || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!open) return;
    setPeriod(currentPeriod || '');
    setError('');
    setResult(null);
    setBusy(false);
  }, [open, currentPeriod]);

  const submit = async () => {
    if (busy) return;
    if (!/^\d{4}-\d{2}$/.test(period)) {
      setError('Selecciona un período válido (mes y año).');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/fixed-assets/depreciate-batch', { period });
      setResult(data);
      if (data.postedCount > 0) toast.success(data.message);
      else toast.info(data.message);
      onDone?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={result ? `Resultado · período ${result.period}` : 'Depreciar período'}
      subtitle={result
        ? 'Resumen de la depreciación contabilizada en lote.'
        : 'Se contabilizarán todos los activos activos con cuota pendiente en el período seleccionado.'}
      size="lg"
      footer={
        result ? (
          <Button variant="primary" onClick={onClose}>Cerrar</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>Cancelar</Button>
            <Button variant="primary" icon={Calculator} loading={busy} onClick={submit}>
              Contabilizar depreciaciones
            </Button>
          </>
        )
      }
    >
      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      {!result ? (
        <>
          <Alert tone="info" style={{ marginBottom: 14 }}>
            Para cada activo con cuota pendiente se generará un asiento contable (débito a gasto por
            depreciación y crédito a depreciación acumulada). Los activos ya depreciados en el período,
            los futuros o los que completaron su vida útil se omiten automáticamente.
          </Alert>
          <div className="form-grid">
            <Field label="Período a depreciar" required hint={`No puede ser posterior al período actual (${currentPeriod}).`}>
              <Input
                type="month"
                value={period}
                max={currentPeriod}
                onChange={(e) => setPeriod(e.target.value)}
                disabled={busy}
              />
            </Field>
          </div>
        </>
      ) : (
        <>
          <div className="stat-grid" style={{ marginBottom: 14, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <StatCard label="Contabilizados" value={result.postedCount} icon={CheckCircle2} tone="green" />
            <StatCard label="Omitidos" value={result.skippedCount} icon={Clock} tone="orange" />
            <StatCard label="Errores" value={result.errorCount} icon={AlertTriangle} tone="red" />
            <StatCard label="Monto total" value={money(result.totalAmount)} icon={Wallet} tone="blue" featured />
          </div>
          {result.results?.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: 320, overflowY: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Activo</th>
                    <th>Resultado</th>
                    <th className="num">Monto</th>
                    <th>Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {result.results.map((r) => (
                    <tr key={String(r.asset)}>
                      <td>
                        <span className="strong">{r.code}</span>
                        <span className="sub">{r.name}</span>
                      </td>
                      <td>
                        <Badge tone={r.status === 'posted' ? 'success' : r.status === 'error' ? 'danger' : 'neutral'}>
                          {r.status === 'posted' ? 'Contabilizado' : r.status === 'error' ? 'Error' : 'Omitido'}
                        </Badge>
                      </td>
                      <td className="num strong">{r.status === 'posted' ? money(r.amount) : '—'}</td>
                      <td>
                        <span className="small muted">
                          {r.journalEntryNumber
                            ? `Asiento ${r.journalEntryNumber}`
                            : (r.message || '—')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

// ─── Modal de baja ───────────────────────────────────
function DisposeModal({ open, onClose, asset, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ disposalDate: todayISO(), disposalValue: '', disposalReason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setForm({ disposalDate: todayISO(), disposalValue: '', disposalReason: '' });
    setError('');
    setBusy(false);
  }, [open, asset]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy || !asset) return;
    setError('');
    if (!form.disposalDate) {
      setError('Selecciona la fecha de baja.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        disposalDate: form.disposalDate,
        disposalReason: form.disposalReason.trim(),
      };
      if (form.disposalValue !== '') payload.disposalValue = Number(form.disposalValue);
      const { data } = await api.post(`/fixed-assets/${asset._id}/dispose`, payload);
      toast.success(data.message || `Activo ${asset.code} dado de baja.`);
      onSaved?.();
      onClose?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title="Dar de baja activo"
      subtitle={asset ? `${asset.code} · ${asset.name}` : ''}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancelar</Button>
          <Button variant="danger" type="submit" form="dispose-form" loading={busy}>
            Dar de baja
          </Button>
        </>
      }
    >
      <form id="dispose-form" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}
        <Alert tone="info" style={{ marginBottom: 14 }}>
          La baja no genera un asiento contable automático ni elimina las depreciaciones ya
          contabilizadas. El activo dejará de depreciarse y podrás reactivarlo si fue un error.
        </Alert>
        <div className="form-grid">
          <Field label="Fecha de baja" required>
            <Input
              type="date"
              value={form.disposalDate}
              onChange={(e) => setForm((p) => ({ ...p, disposalDate: e.target.value }))}
              disabled={busy}
            />
          </Field>
          <Field label="Valor de desecho o venta (USD)" optional>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={form.disposalValue}
              onChange={(e) => setForm((p) => ({ ...p, disposalValue: e.target.value }))}
              placeholder="0,00"
              disabled={busy}
            />
          </Field>
          <Field label="Motivo de la baja" optional className="span-2">
            <Textarea
              rows={2}
              value={form.disposalReason}
              onChange={(e) => setForm((p) => ({ ...p, disposalReason: e.target.value }))}
              placeholder="Ej. Venta, obsolescencia, pérdida o donación"
              maxLength={500}
              disabled={busy}
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

// ─── Página principal ────────────────────────────────
export default function FixedAssets() {
  const { activeCompany, canWrite } = useCompany();
  const toast = useToast();

  const [meta, setMeta] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [batchOpen, setBatchOpen] = useState(false);
  const [depreciating, setDepreciating] = useState(null);
  const [depreciateBusy, setDepreciateBusy] = useState(false);
  const [disposeTarget, setDisposeTarget] = useState(null);
  const [reactivateTarget, setReactivateTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const searchTimer = useRef(null);
  useEffect(() => {
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 280);
    return () => clearTimeout(searchTimer.current);
  }, [search]);

  const loadLookups = useCallback(async () => {
    if (!activeCompany?._id) return;
    try {
      const [metaRes, accountsRes] = await Promise.all([
        api.get('/fixed-assets/meta'),
        api.get('/accounts', { params: { active: true } }),
      ]);
      setMeta(metaRes.data);
      setAccounts(Array.isArray(accountsRes.data) ? accountsRes.data : (accountsRes.data?.data || []));
    } catch {
      /* el listado mostrará el error si falla la carga principal */
    }
  }, [activeCompany?._id]);

  useEffect(() => { loadLookups(); }, [loadLookups]);

  const load = useCallback(async (silent = false) => {
    if (!activeCompany?._id) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const params = cleanParams({
        page,
        limit,
        search: debouncedSearch,
        category: categoryFilter,
        status: statusFilter,
      });
      const { data: res } = await api.get('/fixed-assets', { params });
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
      if (!silent) setData(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeCompany?._id, page, limit, debouncedSearch, categoryFilter, statusFilter]);

  useEffect(() => { load(); }, [load]);

  const summary = data?.summary;
  const currentPeriod = data?.currentPeriod || meta?.currentPeriod || '';
  const assets = data?.data || [];
  const categories = meta?.categories || data?.categories || [];
  const hasFilters = Boolean(search || categoryFilter || statusFilter);

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setCategoryFilter('');
    setStatusFilter('');
    setPage(1);
  };

  const refreshAll = () => load(true);

  const openCreate = () => { setEditing(null); setFormOpen(true); };
  const openEdit = (asset) => { setEditing(asset); setFormOpen(true); };
  const openDetail = (asset) => { setDetailId(asset._id); setDetailOpen(true); };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await downloadFile('/fixed-assets/export/excel', {
        params: cleanParams({
          search: debouncedSearch,
          category: categoryFilter,
          status: statusFilter,
        }),
        fallbackName: 'activos-fijos.xlsx',
      });
      if (res?.error) toast.error(res.error);
      else toast.success('Excel de activos fijos descargado.');
    } finally {
      setExporting(false);
    }
  };

  const confirmDepreciate = async () => {
    if (!depreciating || depreciateBusy) return;
    const { asset, period } = depreciating;
    setDepreciateBusy(true);
    try {
      const { data: res } = await api.post(`/fixed-assets/${asset._id}/depreciate`, { period });
      toast.success(`Depreciación ${period} contabilizada · asiento ${res.journalEntry?.number || ''}.`);
      setDepreciating(null);
      await refreshAll();
      if (detailOpen && detailId === asset._id) {
        setDetailRefresh((n) => n + 1);
      }
    } catch (err) {
      toast.error(errorMessage(err));
      setDepreciating(null);
    } finally {
      setDepreciateBusy(false);
    }
  };

  const confirmReactivate = async () => {
    if (!reactivateTarget || actionBusy) return;
    setActionBusy(true);
    try {
      const { data: res } = await api.post(`/fixed-assets/${reactivateTarget._id}/reactivate`, {});
      toast.success(res.message || `Activo ${reactivateTarget.code} reactivado.`);
      setReactivateTarget(null);
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setActionBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || actionBusy) return;
    setActionBusy(true);
    try {
      const { data: res } = await api.delete(`/fixed-assets/${deleteTarget._id}`);
      toast.success(res.message || 'Activo fijo eliminado.');
      setDeleteTarget(null);
      await refreshAll();
    } catch (err) {
      toast.error(errorMessage(err));
      setDeleteTarget(null);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Activos fijos y depreciación"
        subtitle="Controla el costo, la depreciación acumulada y el valor en libros de tus bienes. Contabiliza la depreciación mensual en línea recta con asientos automáticos."
        actions={
          <>
            <Button variant="secondary" icon={Download} loading={exporting} onClick={handleExport}>
              Exportar Excel
            </Button>
            <Button variant="secondary" icon={RefreshCw} loading={refreshing} onClick={() => load(true)}>
              Actualizar
            </Button>
            {canWrite && (
              <>
                <Button variant="secondary" icon={Calculator} onClick={() => setBatchOpen(true)}>
                  Depreciar período
                </Button>
                <Button variant="primary" icon={Plus} onClick={openCreate}>
                  Nuevo activo
                </Button>
              </>
            )}
          </>
        }
      />

      {error && (
        <Alert
          tone="danger"
          title="No se pudo cargar la cartera de activos"
          style={{ marginBottom: 14 }}
          action={<Button variant="secondary" size="sm" onClick={() => load()}>Reintentar</Button>}
        >
          {error}
        </Alert>
      )}

      {loading && !data ? (
        <Card>
          <CardBody>
            <Loading label="Cargando activos fijos…" />
          </CardBody>
        </Card>
      ) : data ? (
        <>
          <div className="stat-grid" style={{ marginBottom: 14 }}>
            <StatCard
              label="Valor en libros"
              value={money(summary?.totalBookValue)}
              icon={Wallet}
              tone="blue"
              featured
              meta={<><Building2 size={12} /> {plural(summary?.activeCount, 'activo en uso', 'activos en uso')} · {plural(summary?.disposedCount, 'baja', 'bajas')}</>}
            />
            <StatCard
              label="Costo de adquisición"
              value={money(summary?.totalCost)}
              icon={Building2}
              tone="purple"
              meta={`Valor residual estimado: ${money(summary?.totalResidual)}`}
            />
            <StatCard
              label="Depreciación acumulada"
              value={money(summary?.totalAccumulated)}
              icon={TrendingDown}
              tone="orange"
              meta={`Cuota mensual activa: ${money(summary?.monthlyDepreciation)}`}
            />
            <StatCard
              label="Pendiente del período"
              value={money(summary?.pendingThisPeriodAmount)}
              icon={CalendarDays}
              tone={summary?.pendingThisPeriod > 0 ? 'red' : 'green'}
              meta={summary?.pendingThisPeriod > 0
                ? `${currentPeriod ? `Período ${currentPeriod} · ` : ''}${plural(summary.pendingThisPeriod, 'activo por depreciar', 'activos por depreciar')}`
                : `Sin cuotas pendientes${currentPeriod ? ` en ${currentPeriod}` : ''}`}
              onClick={canWrite && summary?.pendingThisPeriod > 0 ? () => setBatchOpen(true) : undefined}
            />
          </div>

          <Card>
            <CardBody>
              <div className="toolbar assets-toolbar">
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  onClear={() => setSearch('')}
                  placeholder="Buscar por código, nombre, serie, ubicación o responsable…"
                />
                <Select
                  value={categoryFilter}
                  onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }}
                  aria-label="Filtrar por categoría"
                >
                  <option value="">Todas las categorías</option>
                  {categories.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </Select>
                <Select
                  value={statusFilter}
                  onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
                  aria-label="Filtrar por estado"
                >
                  <option value="">Todos los estados</option>
                  <option value="active">Activos</option>
                  <option value="disposed">Dados de baja</option>
                </Select>
                {hasFilters && (
                  <Button variant="ghost" onClick={clearFilters}>Limpiar filtros</Button>
                )}
              </div>

              {assets.length === 0 ? (
                <EmptyState
                  icon={Building2}
                  title={hasFilters ? 'Sin activos con estos filtros' : 'Aún no hay activos fijos'}
                  description={hasFilters
                    ? 'Prueba con otra categoría, estado o término de búsqueda.'
                    : 'Registra tus equipos, vehículos, muebles o inmuebles para controlar su depreciación y contabilizarla.'}
                  action={canWrite && !hasFilters ? (
                    <Button variant="primary" size="sm" icon={Plus} onClick={openCreate}>
                      Nuevo activo
                    </Button>
                  ) : undefined}
                />
              ) : (
                <div className="table-wrap">
                  <table className="table assets-table">
                    <thead>
                      <tr>
                        <th>Activo</th>
                        <th className="num">Costo</th>
                        <th className="num">Dep. acumulada</th>
                        <th className="num">Valor en libros</th>
                        <th>Avance</th>
                        <th>Próx. período</th>
                        <th>Estado</th>
                        <th className="actions-cell">Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {assets.map((a) => {
                        const disposed = a.status === 'disposed';
                        const pendingNow = !disposed
                          && a.nextPendingPeriod
                          && a.nextPendingPeriod <= currentPeriod;
                        const statusBadge = disposed
                          ? { label: 'Dado de baja', tone: 'neutral' }
                          : a.fullyDepreciated
                            ? { label: 'Totalmente depreciado', tone: 'info' }
                            : { label: 'Activo', tone: 'success' };
                        return (
                          <tr key={a._id}>
                            <td>
                              <span className="strong">{a.name}</span>
                              <span className="sub">
                                {a.code} · {fixedAssetCategoryLabel(a.category)}
                              </span>
                              {(a.location || a.responsible) && (
                                <span className="sub">
                                  {[a.location, a.responsible].filter(Boolean).join(' · ')}
                                </span>
                              )}
                            </td>
                            <td className="num strong">{money(a.acquisitionCost)}</td>
                            <td className="num">{money(a.accumulatedDepreciation)}</td>
                            <td className="num strong">{money(a.bookValue)}</td>
                            <td style={{ minWidth: 110 }}>
                              <div className="row between" style={{ gap: 6, marginBottom: 4 }}>
                                <span className="xsmall muted">{Math.round(Number(a.progress || 0))}%</span>
                                <span className="xsmall muted">{a.usefulLifeMonths} m</span>
                              </div>
                              <ProgressBar
                                value={a.progress}
                                tone={a.fullyDepreciated ? 'green' : disposed ? 'red' : 'blue'}
                              />
                            </td>
                            <td>
                              {disposed || !a.nextPendingPeriod ? (
                                <span className="tertiary">—</span>
                              ) : (
                                <>
                                  <span className="strong" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                    {a.nextPendingPeriod}
                                  </span>
                                  <span className="sub">
                                    {pendingNow ? 'Pendiente' : 'Futura'}
                                  </span>
                                </>
                              )}
                            </td>
                            <td><Badge tone={statusBadge.tone}>{statusBadge.label}</Badge></td>
                            <td className="actions-cell">
                              <div className="row gap-4" style={{ justifyContent: 'flex-end' }}>
                                <IconButton
                                  icon={Eye}
                                  label="Ver detalle y tabla de depreciación"
                                  onClick={() => openDetail(a)}
                                />
                                {canWrite && pendingNow && (
                                  <IconButton
                                    icon={Calculator}
                                    label={`Depreciar período ${a.nextPendingPeriod}`}
                                    onClick={() => setDepreciating({ asset: a, period: a.nextPendingPeriod })}
                                  />
                                )}
                                {canWrite && (
                                  <IconButton
                                    icon={Pencil}
                                    label="Editar activo"
                                    onClick={() => openEdit(a)}
                                  />
                                )}
                                {canWrite && !disposed && (
                                  <IconButton
                                    icon={Archive}
                                    label="Dar de baja"
                                    onClick={() => setDisposeTarget(a)}
                                  />
                                )}
                                {canWrite && disposed && (
                                  <IconButton
                                    icon={RotateCcw}
                                    label="Reactivar activo"
                                    onClick={() => setReactivateTarget(a)}
                                  />
                                )}
                                {canWrite && Number(a.depreciationCount || 0) === 0 && (
                                  <IconButton
                                    icon={Trash2}
                                    label="Eliminar activo"
                                    onClick={() => setDeleteTarget(a)}
                                  />
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {data.total > 0 && (
                <Pagination
                  page={data.page}
                  pages={data.pages}
                  total={data.total}
                  limit={data.limit}
                  onChange={setPage}
                  onLimitChange={(n) => { setLimit(n); setPage(1); }}
                />
              )}
            </CardBody>
          </Card>
        </>
      ) : null}

      <AssetFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={refreshAll}
        asset={editing}
        meta={meta}
        accounts={accounts}
      />

      <AssetDetailModal
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        assetId={detailId}
        refreshToken={detailRefresh}
        canWrite={canWrite}
        onRequestDepreciate={(asset, period) => setDepreciating({ asset, period })}
      />

      {canWrite && (
        <BatchDepreciateModal
          open={batchOpen}
          onClose={() => setBatchOpen(false)}
          currentPeriod={currentPeriod}
          onDone={refreshAll}
        />
      )}

      <DisposeModal
        open={Boolean(disposeTarget)}
        onClose={() => setDisposeTarget(null)}
        asset={disposeTarget}
        onSaved={refreshAll}
      />

      <ConfirmModal
        open={Boolean(depreciating)}
        onClose={() => !depreciateBusy && setDepreciating(null)}
        onConfirm={confirmDepreciate}
        title="¿Contabilizar depreciación?"
        message={depreciating
          ? `Se registrará la depreciación de "${depreciating.asset.name}" (${depreciating.asset.code}) para el período ${depreciating.period} y se generará el asiento contable automático.`
          : ''}
        confirmLabel="Contabilizar"
        tone="info"
        loading={depreciateBusy}
      />

      <ConfirmModal
        open={Boolean(reactivateTarget)}
        onClose={() => !actionBusy && setReactivateTarget(null)}
        onConfirm={confirmReactivate}
        title="¿Reactivar activo?"
        message={reactivateTarget
          ? `El activo "${reactivateTarget.name}" (${reactivateTarget.code}) volverá a estar activo y podrá seguir depreciándose en los períodos pendientes.`
          : ''}
        confirmLabel="Reactivar"
        tone="info"
        loading={actionBusy}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => !actionBusy && setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="¿Eliminar activo fijo?"
        message={deleteTarget
          ? `Se eliminará "${deleteTarget.name}" (${deleteTarget.code}). Esta acción solo está disponible porque aún no tiene depreciaciones contabilizadas.`
          : ''}
        confirmLabel="Eliminar"
        loading={actionBusy}
      />
    </>
  );
}
