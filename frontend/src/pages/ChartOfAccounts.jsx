import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, BookOpen, CheckCircle2, ChevronDown, ChevronRight, ListTree,
  Pencil, Plus, RefreshCw, Search, Trash2, Wallet,
} from 'lucide-react';
import api, { cleanParams, errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, Checkbox, ConfirmModal, EmptyState, Field,
  Input, Loading, Modal, PageHeader, Pagination, SearchInput, Select, Spinner,
  StatCard, Tabs, Textarea,
} from '../components/ui';
import {
  ACCOUNT_TYPES, accountTypeLabel, dateInput, formatDate, money, number as fmtNumber, plural,
} from '../lib/format';

const TYPE_TONES = {
  activo: 'info',
  pasivo: 'warning',
  patrimonio: 'purple',
  ingreso: 'success',
  gasto: 'danger',
  costo: 'teal',
};

const EMPTY_ACCOUNT = {
  code: '',
  name: '',
  type: 'activo',
  description: '',
  notes: '',
  isContraAccount: false,
  active: true,
};

function yearStart() {
  return `${new Date().getFullYear()}-01-01`;
}

function flattenTree(nodes = []) {
  const out = [];
  const walk = (list, depth = 0) => {
    (list || []).forEach((n) => {
      out.push({ ...n, _depth: depth });
      walk(n.children || [], depth + 1);
    });
  };
  walk(nodes);
  return out;
}

function AccountFormModal({ open, onClose, account, onSaved }) {
  const toast = useToast();
  const editing = Boolean(account?._id);
  const [form, setForm] = useState(EMPTY_ACCOUNT);
  const [codeCheck, setCodeCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setForm(
      account
        ? {
            code: account.code || '',
            name: account.name || '',
            type: account.type || 'activo',
            description: account.description || '',
            notes: account.notes || '',
            isContraAccount: Boolean(account.isContraAccount),
            active: account.active !== false,
          }
        : EMPTY_ACCOUNT
    );
    setCodeCheck(null);
    setError('');
  }, [open, account]);

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const checkCode = async () => {
    if (editing) return;
    const code = form.code.trim();
    if (!code) {
      setCodeCheck(null);
      return;
    }
    if (!/^[0-9]+(\.[0-9]+)*$/.test(code)) {
      setCodeCheck({ available: false, reason: 'Formato inválido. Usa solo números separados por puntos (ej. 1.1.01).' });
      return;
    }
    setChecking(true);
    try {
      const { data } = await api.get(`/accounts/validate-code/${encodeURIComponent(code)}`);
      setCodeCheck(data);
    } catch (err) {
      setCodeCheck({ available: false, reason: errorMessage(err) });
    } finally {
      setChecking(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const code = form.code.trim();
    if (!editing) {
      if (!/^[0-9]+(\.[0-9]+)*$/.test(code)) {
        setError('El código debe ser numérico separado por puntos (ej. 1.1.01).');
        return;
      }
      if (codeCheck && codeCheck.available === false) {
        setError(codeCheck.reason || `El código ${code} ya está en uso.`);
        return;
      }
    }
    if (form.name.trim().length < 2) {
      setError('Ingresa un nombre de al menos 2 caracteres.');
      return;
    }
    const payload = {
      name: form.name.trim(),
      type: form.type,
      description: form.description.trim(),
      notes: form.notes.trim(),
      isContraAccount: form.isContraAccount,
      active: form.active,
    };
    if (!editing) payload.code = code;
    setSaving(true);
    try {
      if (editing) await api.put(`/accounts/${account._id}`, payload);
      else await api.post('/accounts', payload);
      toast.success(editing ? 'Cuenta actualizada.' : 'Cuenta creada correctamente.');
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
      title={editing ? `Editar cuenta ${account?.code}` : 'Nueva cuenta contable'}
      subtitle="Las cuentas se organizan por código jerárquico. Los niveles 1 y 2 son grupos y los niveles 3 o superiores son cuentas imputables en asientos."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary" type="submit" form="account-form" loading={saving}>
            {editing ? 'Guardar cambios' : 'Crear cuenta'}
          </Button>
        </>
      }
    >
      <form id="account-form" onSubmit={submit} noValidate>
        {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}
        <div className="form-grid">
          <Field
            label="Código"
            required
            hint={
              editing
                ? 'El código no se puede modificar después de crear la cuenta; identifica la jerarquía y los reportes.'
                : 'Código numérico jerárquico con puntos. Ej.: 1 (grupo), 1.1 (subgrupo), 1.1.08 (cuenta imputable). Niveles 1 y 2 no permiten asientos directos.'
            }
            error={codeCheck && codeCheck.available === false ? (codeCheck.reason || `Ya existe: ${codeCheck.existing?.name || 'cuenta existente'}`) : undefined}
          >
            <div className="row gap-8">
              <Input
                value={form.code}
                onChange={(e) => {
                  set('code', e.target.value.replace(/[^0-9.]/g, '').slice(0, 20));
                  setCodeCheck(null);
                }}
                onBlur={checkCode}
                placeholder="Ej. 1.1.08"
                disabled={editing}
                inputMode="decimal"
                maxLength={20}
                error={form.code.length > 0 && !/^[0-9]+(\.[0-9]+)*$/.test(form.code)}
              />
              {!editing && checking && <Spinner />}
              {!editing && !checking && codeCheck?.available && (
                <CheckCircle2 size={18} style={{ color: 'var(--success)', flexShrink: 0 }} />
              )}
            </div>
          </Field>
          <Field
            label="Nombre de la cuenta"
            required
            hint="Nombre claro y descriptivo que aparecerá en asientos, balances y estados financieros."
          >
            <Input
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Ej. Caja chica"
              maxLength={200}
            />
          </Field>
          <Field
            label="Tipo de cuenta"
            required
            hint="Determina dónde se agrupa en los estados financieros: Activo, Pasivo, Patrimonio, Ingreso, Costo o Gasto."
          >
            <Select value={form.type} onChange={(e) => set('type', e.target.value)}>
              {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </Field>
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <Checkbox
              label="Es cuenta contra-naturaleza"
              description="Marca si su saldo resta dentro del grupo (ej. Depreciación acumulada o Descuentos en ventas)."
              checked={form.isContraAccount}
              onChange={(v) => set('isContraAccount', v)}
            />
          </div>
          <Field
            label="Descripción"
            optional
            hint="Breve explicación del uso de la cuenta. Se muestra como ayuda en el plan de cuentas."
            className="span-2"
          >
            <Input
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder="Ej. Efectivo de caja chica para gastos menores"
              maxLength={500}
            />
          </Field>
          <Field
            label="Notas internas"
            optional
            hint="Notas para el equipo contable (políticas, referencias). No se imprimen en reportes."
            className="span-2"
          >
            <Textarea
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              rows={3}
              maxLength={1000}
              placeholder="Observaciones internas…"
            />
          </Field>
        </div>
        {editing && (
          <div style={{ marginTop: 12 }}>
            <Checkbox
              label="Cuenta activa"
              description="Las cuentas inactivas permanecen en el catálogo y en movimientos históricos, pero no se ofrecen al crear nuevos asientos."
              checked={form.active}
              onChange={(v) => set('active', v)}
            />
          </div>
        )}
      </form>
    </Modal>
  );
}

function LedgerModal({ account, from, to, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (!account?.accountId) return;
      setLoading(true);
      setError('');
      try {
        const { data: res } = await api.get(`/journal/ledger/${account.accountId}`, {
          params: cleanParams({ from, to, page, limit: 50 }),
        });
        if (alive) setData(res);
      } catch (err) {
        if (alive) setError(errorMessage(err));
      } finally {
        if (alive) setLoading(false);
      }
    };
    load();
    return () => { alive = false; };
  }, [account?.accountId, from, to, page]);

  return (
    <Modal
      open={Boolean(account)}
      onClose={onClose}
      title={account ? `Libro mayor · ${account.code} ${account.name}` : 'Libro mayor'}
      subtitle={`Movimientos contabilizados del período ${formatDate(from)} al ${formatDate(to)}.`}
      size="xl"
      footer={<Button variant="secondary" onClick={onClose}>Cerrar</Button>}
    >
      {loading ? (
        <Loading label="Cargando libro mayor…" />
      ) : error ? (
        <Alert tone="danger">{error}</Alert>
      ) : !data ? null : (
        <>
          <div className="stat-grid" style={{ marginBottom: 14 }}>
            <StatCard label="Débitos" value={money(data.totals?.debit || 0)} icon={Wallet} tone="blue" />
            <StatCard label="Créditos" value={money(data.totals?.credit || 0)} icon={Wallet} tone="orange" />
            <StatCard
              label={`Saldo ${data.account?.nature === 'debit' ? 'deudor' : 'acreedor'}`}
              value={money(data.totals?.balance || 0)}
              icon={BookOpen}
              tone="green"
              meta={data.movements?.length ? plural(data.pagination?.total, 'movimiento', 'movimientos') : 'Sin movimientos'}
            />
          </div>
          {data.movements?.length === 0 ? (
            <EmptyState icon={BookOpen} title="Sin movimientos" description="Esta cuenta no tiene asientos contabilizados en el período seleccionado." />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Asiento</th>
                      <th>Fecha</th>
                      <th>Descripción</th>
                      <th className="num">Débito</th>
                      <th className="num">Crédito</th>
                      <th className="num">Saldo corrido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.movements.map((m, idx) => (
                      <tr key={`${m.number}-${idx}`}>
                        <td className="mono small">{m.number}</td>
                        <td>{formatDate(m.date)}</td>
                        <td>
                          <span className="strong" style={{ fontWeight: 550 }}>{m.description}</span>
                          {m.memo && <span className="sub">{m.memo}</span>}
                        </td>
                        <td className="num">{money(m.debit || 0)}</td>
                        <td className="num">{money(m.credit || 0)}</td>
                        <td className="num strong">{money(m.runningBalance || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.pagination?.pages > 1 && (
                <Pagination
                  page={data.pagination.page}
                  pages={data.pagination.pages}
                  total={data.pagination.total}
                  limit={data.pagination.limit}
                  onChange={setPage}
                />
              )}
            </>
          )}
        </>
      )}
    </Modal>
  );
}

export default function ChartOfAccounts() {
  const { activeCompany, canWrite, canManage } = useCompany();
  const toast = useToast();

  const [tab, setTab] = useState('plan');
  const [tree, setTree] = useState([]);
  const [allAccounts, setAllAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ type: '', active: '' });
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  const [balances, setBalances] = useState(null);
  const [balancesLoading, setBalancesLoading] = useState(false);
  const [balancesError, setBalancesError] = useState('');
  const [range, setRange] = useState({ from: yearStart(), to: dateInput(new Date()) });
  const [ledgerAccount, setLedgerAccount] = useState(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [seeding, setSeeding] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const loadAccounts = useCallback(async () => {
    if (!activeCompany?._id) return;
    setLoading(true);
    setError('');
    try {
      const [treeRes, allRes] = await Promise.all([
        api.get('/accounts/tree', { params: cleanParams({ type: filters.type, active: filters.active }) }),
        api.get('/accounts'),
      ]);
      setTree(Array.isArray(treeRes.data) ? treeRes.data : []);
      const flat = Array.isArray(allRes.data) ? allRes.data : [];
      setAllAccounts(flat);
    } catch (err) {
      setError(errorMessage(err));
      setTree([]);
      setAllAccounts([]);
    } finally {
      setLoading(false);
    }
  }, [activeCompany?._id, filters.type, filters.active]);

  useEffect(() => { loadAccounts(); }, [loadAccounts]);

  useEffect(() => {
    if (!tree.length) return;
    const next = new Set();
    flattenTree(tree).forEach((n) => {
      if (n.children?.length || (n._depth ?? 0) < 1) next.add(n.code);
    });
    setExpanded(next);
  }, [tree]);

  useEffect(() => {
    if (!query || tab !== 'plan') {
      setSearchResults([]);
      return undefined;
    }
    let alive = true;
    setSearching(true);
    api
      .get('/accounts', {
        params: cleanParams({
          search: query,
          type: filters.type,
          active: filters.active,
        }),
      })
      .then(({ data }) => {
        if (alive) setSearchResults(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (alive) setSearchResults([]);
      })
      .finally(() => {
        if (alive) setSearching(false);
      });
    return () => { alive = false; };
  }, [query, filters.type, filters.active, tab]);

  const loadBalances = useCallback(async () => {
    if (!activeCompany?._id) return;
    if (range.from && range.to && range.from > range.to) {
      setBalancesError('La fecha "desde" debe ser anterior o igual a la fecha "hasta".');
      return;
    }
    setBalancesLoading(true);
    setBalancesError('');
    try {
      const { data } = await api.get('/accounts/balances', {
        params: cleanParams({ from: range.from, to: range.to }),
      });
      setBalances(data);
    } catch (err) {
      setBalancesError(errorMessage(err));
      setBalances(null);
    } finally {
      setBalancesLoading(false);
    }
  }, [activeCompany?._id, range.from, range.to]);

  useEffect(() => {
    if (tab === 'balances') loadBalances();
  }, [tab, loadBalances]);

  const stats = useMemo(() => {
    const total = allAccounts.length;
    const postable = allAccounts.filter((a) => a.isPostable !== false).length;
    const active = allAccounts.filter((a) => a.active !== false).length;
    const system = allAccounts.filter((a) => a.isSystem).length;
    return { total, postable, active, system };
  }, [allAccounts]);

  const toggle = (code) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });

  const expandAll = () => {
    const next = new Set();
    flattenTree(tree).forEach((n) => { if (n.children?.length) next.add(n.code); });
    setExpanded(next);
  };
  const collapseAll = () => setExpanded(new Set());

  const openCreate = () => { setEditing(null); setFormOpen(true); };
  const openEdit = (acc) => { setEditing(acc); setFormOpen(true); };

  const doSeed = async () => {
    setSeeding(true);
    try {
      const { data } = await api.post('/accounts/seed');
      toast.success(data?.message || 'Plan de cuentas NIIF cargado.');
      setConfirm(null);
      await loadAccounts();
      if (tab === 'balances') loadBalances();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    } finally {
      setSeeding(false);
    }
  };

  const doDelete = async () => {
    setDeleting(true);
    try {
      await api.delete(`/accounts/${confirm._id}`);
      toast.success('Cuenta eliminada.');
      setConfirm(null);
      await loadAccounts();
    } catch (err) {
      toast.error(errorMessage(err));
      setConfirm(null);
    } finally {
      setDeleting(false);
    }
  };

  const renderNodes = (nodes, depth = 0) => {
    if (depth > 8) return null;
    return (nodes || []).map((node) => {
      const hasChildren = node.children?.length > 0;
      const isOpen = expanded.has(node.code);
      return (
        <React.Fragment key={node._id || node.code}>
          <div className="tree-row" style={{ paddingLeft: 10 + depth * 22 }}>
            {hasChildren ? (
              <button type="button" className="tree-toggle" onClick={() => toggle(node.code)} aria-label={isOpen ? `Contraer ${node.code}` : `Expandir ${node.code}`}>
                {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              </button>
            ) : (
              <span style={{ width: 22, flexShrink: 0 }} />
            )}
            <span className="mono strong" style={{ minWidth: 82, fontSize: 12 }}>{node.code}</span>
            <span className="grow" style={{ minWidth: 0, fontWeight: node.isPostable === false ? 650 : 500 }}>
              {node.name}
              {node.description && node.isPostable !== false && (
                <span className="sub" style={{ display: 'block', fontWeight: 400 }}>{node.description}</span>
              )}
            </span>
            <span className="row gap-8" style={{ flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {node.isPostable === false && <Badge tone="neutral">Grupo</Badge>}
              {node.isPostable !== false && <Badge tone="info">Imputable</Badge>}
              {node.isContraAccount && <Badge tone="purple">Contra</Badge>}
              {node.isSystem && <Badge tone="neutral">Sistema</Badge>}
              {node.active === false && <Badge tone="warning">Inactiva</Badge>}
              <Badge tone={TYPE_TONES[node.type] || 'neutral'}>{accountTypeLabel(node.type)}</Badge>
              {canWrite && (
                <button type="button" className="btn btn-ghost btn-icon" title="Editar cuenta" aria-label="Editar cuenta" onClick={() => openEdit(node)}>
                  <Pencil size={15} />
                </button>
              )}
              {canManage && !node.isSystem && (
                <button type="button" className="btn btn-ghost btn-icon" title="Eliminar cuenta" aria-label="Eliminar cuenta" onClick={() => setConfirm(node)}>
                  <Trash2 size={15} />
                </button>
              )}
            </span>
          </div>
          {hasChildren && isOpen && renderNodes(node.children, depth + 1)}
        </React.Fragment>
      );
    });
  };

  const natureLabel = (n) => (n === 'debit' ? 'Deudora' : n === 'credit' ? 'Acreedora' : '—');

  return (
    <>
      <PageHeader
        title="Plan de cuentas"
        subtitle="Catálogo contable de la empresa bajo el plan NIIF PYMES: cuentas jerárquicas, naturaleza, cuentas imputables y saldos del período."
        actions={
          <>
            <Button variant="secondary" icon={RefreshCw} onClick={() => { loadAccounts(); if (tab === 'balances') loadBalances(); }} loading={loading}>
              Actualizar
            </Button>
            {canManage && stats.total === 0 && (
              <Button variant="secondary" icon={ListTree} onClick={() => setConfirm({ seed: true })}>
                Cargar plan NIIF
              </Button>
            )}
            {canWrite && (
              <Button variant="primary" icon={Plus} onClick={openCreate}>Nueva cuenta</Button>
            )}
          </>
        }
      />

      {error && <Alert tone="danger" style={{ marginBottom: 14 }}>{error}</Alert>}

      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <StatCard label="Total de cuentas" value={fmtNumber(stats.total, 0)} meta="Plan de cuentas de la empresa" icon={ListTree} tone="blue" />
        <StatCard label="Cuentas imputables" value={fmtNumber(stats.postable, 0)} meta="Nivel 3 o superior; aceptan asientos" icon={BookOpen} tone="green" />
        <StatCard label="Cuentas activas" value={fmtNumber(stats.active, 0)} meta="Disponibles para nuevos movimientos" icon={CheckCircle2} tone="teal" />
        <StatCard label="Cuentas del sistema" value={fmtNumber(stats.system, 0)} meta="Protegidas: no se pueden eliminar" icon={Wallet} tone="purple" />
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'plan', label: 'Estructura del plan', icon: ListTree },
          { value: 'balances', label: 'Saldos por cuenta', icon: Wallet },
        ]}
      />

      {tab === 'plan' && (
        <>
          {stats.total === 0 && !loading && (
            <Alert
              tone="warning"
              icon={AlertTriangle}
              title="Aún no hay cuentas contables"
              style={{ marginBottom: 14 }}
              action={canManage ? <Button variant="primary" size="sm" onClick={() => setConfirm({ seed: true })}>Cargar plan NIIF</Button> : null}
            >
              Carga el plan de cuentas NIIF PYMES por defecto para empezar a contabilizar asientos y generar estados financieros. También puedes crear tus propias cuentas manualmente.
            </Alert>
          )}

          <Card style={{ marginBottom: 14 }}>
            <CardBody>
              <div className="toolbar" style={{ marginBottom: 0 }}>
                <div style={{ minWidth: 240, flex: 1 }}>
                  <SearchInput
                    value={search}
                    onChange={setSearch}
                    onClear={() => setSearch('')}
                    placeholder="Buscar cuenta por código o nombre…"
                  />
                </div>
                <Select
                  value={filters.type}
                  onChange={(e) => setFilters((p) => ({ ...p, type: e.target.value }))}
                  aria-label="Tipo de cuenta"
                >
                  <option value="">Todos los tipos</option>
                  {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </Select>
                <Select
                  value={filters.active}
                  onChange={(e) => setFilters((p) => ({ ...p, active: e.target.value }))}
                  aria-label="Estado"
                >
                  <option value="">Activas e inactivas</option>
                  <option value="true">Solo activas</option>
                  <option value="false">Solo inactivas</option>
                </Select>
                {!query && (
                  <>
                    <Button variant="ghost" size="sm" onClick={expandAll}>Expandir todo</Button>
                    <Button variant="ghost" size="sm" onClick={collapseAll}>Contraer todo</Button>
                  </>
                )}
                {(query || filters.type || filters.active) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setQuery('');
                      setFilters({ type: '', active: '' });
                    }}
                  >
                    Limpiar filtros
                  </Button>
                )}
              </div>
            </CardBody>
          </Card>

          <Card>
            {loading || searching ? (
              <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Cargando plan de cuentas…</div>
            ) : query ? (
              searchResults.length === 0 ? (
                <EmptyState
                  icon={Search}
                  title="Sin resultados"
                  description={`No se encontraron cuentas que coincidan con “${query}”. Prueba con otro código o nombre.`}
                />
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Código</th>
                        <th>Cuenta</th>
                        <th>Tipo</th>
                        <th>Nivel</th>
                        <th>Uso</th>
                        <th>Estado</th>
                        <th style={{ width: 90 }}>Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {searchResults.map((acc) => (
                        <tr key={acc._id}>
                          <td className="mono strong">{acc.code}</td>
                          <td>
                            <span className="strong">{acc.name}</span>
                            {acc.description && <span className="sub">{acc.description}</span>}
                          </td>
                          <td><Badge tone={TYPE_TONES[acc.type] || 'neutral'}>{accountTypeLabel(acc.type)}</Badge></td>
                          <td>{acc.level}</td>
                          <td>
                            {acc.isPostable === false ? <Badge tone="neutral">Grupo</Badge> : <Badge tone="info">Imputable</Badge>}
                            {acc.isContraAccount && <Badge tone="purple" style={{ marginLeft: 4 }}>Contra</Badge>}
                            {acc.isSystem && <Badge tone="neutral" style={{ marginLeft: 4 }}>Sistema</Badge>}
                          </td>
                          <td>
                            <Badge tone={acc.active === false ? 'warning' : 'success'}>
                              {acc.active === false ? 'Inactiva' : 'Activa'}
                            </Badge>
                          </td>
                          <td>
                            <div className="row gap-8">
                              {canWrite && (
                                <button type="button" className="btn btn-ghost btn-icon" title="Editar" aria-label="Editar" onClick={() => openEdit(acc)}>
                                  <Pencil size={15} />
                                </button>
                              )}
                              {canManage && !acc.isSystem && (
                                <button type="button" className="btn btn-ghost btn-icon" title="Eliminar" aria-label="Eliminar" onClick={() => setConfirm(acc)}>
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : tree.length === 0 ? (
              <EmptyState
                icon={ListTree}
                title={filters.type || filters.active ? 'Sin cuentas con estos filtros' : 'Plan de cuentas vacío'}
                description={
                  filters.type || filters.active
                    ? 'Prueba cambiando el tipo o el estado seleccionado.'
                    : 'Carga el plan NIIF PYMES o crea tu primera cuenta contable.'
                }
                action={canManage && stats.total === 0 ? <Button variant="primary" icon={ListTree} onClick={() => setConfirm({ seed: true })}>Cargar plan NIIF</Button> : null}
              />
            ) : (
              <div>{renderNodes(tree)}</div>
            )}
          </Card>
        </>
      )}

      {tab === 'balances' && (
        <>
          <Alert tone="info" style={{ marginBottom: 14 }}>
            Los saldos se calculan únicamente con asientos contabilizados (no anulados) dentro del rango de fechas. Los grupos de nivel 1 y 2 no reciben asientos directos; consulta las cuentas imputables.
          </Alert>

          <Card style={{ marginBottom: 14 }}>
            <CardBody>
              <div className="toolbar" style={{ marginBottom: 0 }}>
                <Field label="Desde" hint="Fecha inicial del período a consultar." style={{ margin: 0 }}>
                  <Input type="date" value={range.from} onChange={(e) => setRange((p) => ({ ...p, from: e.target.value }))} />
                </Field>
                <Field label="Hasta" hint="Fecha final del período a consultar." style={{ margin: 0 }}>
                  <Input type="date" value={range.to} onChange={(e) => setRange((p) => ({ ...p, to: e.target.value }))} />
                </Field>
                <div style={{ alignSelf: 'flex-end' }}>
                  <Button variant="primary" icon={RefreshCw} onClick={loadBalances} loading={balancesLoading}>Consultar saldos</Button>
                </div>
              </div>
            </CardBody>
          </Card>

          {balancesError && <Alert tone="danger" style={{ marginBottom: 14 }}>{balancesError}</Alert>}

          {balancesLoading ? (
            <div className="loading-inline" style={{ padding: 28 }}><Spinner /> Calculando saldos…</div>
          ) : balances && (
            <>
              {balances.accounts?.length === 0 ? (
                <Card>
                  <EmptyState
                    icon={Wallet}
                    title="Sin movimientos en el período"
                    description="No hay saldos porque todavía no existen asientos contabilizados en las fechas seleccionadas."
                  />
                </Card>
              ) : (
                <>
                  <Card style={{ marginBottom: 16 }}>
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Código</th>
                            <th>Cuenta</th>
                            <th>Tipo</th>
                            <th>Naturaleza</th>
                            <th className="num">Débitos</th>
                            <th className="num">Créditos</th>
                            <th className="num">Saldo</th>
                            <th style={{ width: 110 }}>Mayor</th>
                          </tr>
                        </thead>
                        <tbody>
                          {balances.accounts.map((row) => (
                            <tr key={row.accountId}>
                              <td className="mono strong">{row.code}</td>
                              <td>
                                {row.name}
                                {row.isContraAccount && <Badge tone="purple" style={{ marginLeft: 6 }}>Contra</Badge>}
                              </td>
                              <td><Badge tone={TYPE_TONES[row.type] || 'neutral'}>{accountTypeLabel(row.type)}</Badge></td>
                              <td className="small">{natureLabel(row.nature)}</td>
                              <td className="num">{money(row.debit)}</td>
                              <td className="num">{money(row.credit)}</td>
                              <td className="num strong" style={{ color: row.balance < 0 ? 'var(--danger)' : undefined }}>{money(row.balance)}</td>
                              <td>
                                <Button variant="secondary" size="sm" icon={BookOpen} onClick={() => setLedgerAccount(row)}>
                                  Ver
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>

                  <Card>
                    <div className="card-header bordered">
                      <div>
                        <h2 className="card-title">Totales por tipo de cuenta</h2>
                        <p className="card-subtitle">Suma de débitos, créditos y saldo agrupada por naturaleza contable.</p>
                      </div>
                    </div>
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Tipo</th>
                            <th className="num">Débitos</th>
                            <th className="num">Créditos</th>
                            <th className="num">Saldo</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ACCOUNT_TYPES.filter((t) => balances.totals?.[t.value]).map((t) => {
                            const row = balances.totals[t.value];
                            return (
                              <tr key={t.value}>
                                <td><Badge tone={TYPE_TONES[t.value]}>{t.label}</Badge></td>
                                <td className="num">{money(row.debit)}</td>
                                <td className="num">{money(row.credit)}</td>
                                <td className="num strong">{money(row.balance)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                </>
              )}
            </>
          )}
        </>
      )}

      <AccountFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        account={editing}
        onSaved={() => { loadAccounts(); if (tab === 'balances') loadBalances(); }}
      />

      <LedgerModal
        account={ledgerAccount}
        from={range.from}
        to={range.to}
        onClose={() => setLedgerAccount(null)}
      />

      <ConfirmModal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={confirm?.seed ? doSeed : doDelete}
        title={confirm?.seed ? 'Cargar plan de cuentas NIIF' : confirm ? `¿Eliminar cuenta ${confirm.code}?` : '¿Eliminar cuenta?'}
        message={
          confirm?.seed
            ? 'Se crearán las cuentas del plan NIIF PYMES por defecto (activos, pasivos, patrimonio, ingresos, costos y gastos). Solo se puede cargar cuando la empresa aún no tiene cuentas contables.'
            : 'La cuenta se eliminará definitivamente. No se puede eliminar si es del sistema, tiene subcuentas o tiene asientos contables asociados; en ese caso puedes desactivarla.'
        }
        confirmLabel={confirm?.seed ? 'Cargar plan NIIF' : 'Sí, eliminar'}
        tone={confirm?.seed ? 'primary' : 'danger'}
        loading={seeding || deleting}
      />
    </>
  );
}
