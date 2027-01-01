import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, Building2, CheckCircle2, DatabaseBackup, Download,
  HardDriveDownload, RefreshCw, ShieldAlert, Trash2, Users,
} from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, ConfirmModal, EmptyState, Field, Input,
  Spinner, StatCard,
} from '../components/ui';
import { formatDateTime, number as fmtNumber } from '../lib/format';

const ALL_SCOPE = '__all__';

function scopeKeyOf(selectedIds, allIds) {
  if (!allIds.length) return ALL_SCOPE;
  if (selectedIds.length === allIds.length) return ALL_SCOPE;
  return [...selectedIds].sort().join(',');
}

export default function AdminData() {
  const { user } = useAuth();
  const { refreshCompanies } = useCompany();
  const toast = useToast();
  const navigate = useNavigate();
  const isAdmin = user?.role === 'admin';

  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState([]);
  const [backup, setBackup] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [purging, setPurging] = useState(false);
  const [result, setResult] = useState(null);

  const loadOverview = useCallback(async ({ keepSelection = false } = {}) => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/admin/data/overview');
      setOverview(data);
      const ids = (data.companies || []).map((c) => c._id);
      setSelected((prev) => {
        if (!keepSelection) return ids;
        const kept = prev.filter((id) => ids.includes(id));
        return kept.length ? kept : ids;
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) loadOverview();
  }, [isAdmin, loadOverview]);

  const companies = overview?.companies || [];
  const allIds = useMemo(() => companies.map((c) => c._id), [companies]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const allSelected = allIds.length > 0 && selected.length === allIds.length;
  const scopeKey = scopeKeyOf(selected, allIds);
  const includesOrphans = scopeKey === ALL_SCOPE && (overview?.totals?.orphanRecords || 0) > 0;

  const selectedRecords = useMemo(
    () => companies
      .filter((c) => selectedSet.has(c._id))
      .reduce((sum, c) => sum + (c.totalRecords || 0), 0),
    [companies, selectedSet]
  );

  const selectedCompanies = companies.filter((c) => selectedSet.has(c._id));
  const backupValid = Boolean(backup && backup.scopeKey === scopeKey);

  const toggleCompany = (id) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setBackup(null);
    setResult(null);
  };

  const toggleAll = () => {
    setSelected(allSelected ? [] : allIds);
    setBackup(null);
    setResult(null);
  };

  const downloadBackup = async () => {
    if (!overview) return;
    setDownloading(true);
    setError('');
    try {
      const params = {};
      if (scopeKey !== ALL_SCOPE) {
        if (!selected.length) {
          setError('Selecciona al menos una empresa o elige todas para generar el respaldo.');
          setDownloading(false);
          return;
        }
        params.companyIds = selected.join(',');
      }
      const response = await api.get('/admin/data/backup', { params, responseType: 'blob' });
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: 'application/json' });
      let checksum = response.headers?.['x-backup-checksum'] || '';
      let meta = null;
      try {
        meta = JSON.parse(await blob.text());
        if (!checksum && meta?.checksum) checksum = meta.checksum;
      } catch { /* el checksum viene en el encabezado */ }

      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const scopeLabel = scopeKey === ALL_SCOPE ? 'completo' : 'seleccion';
      const fileName = `contadorapp-respaldo-${scopeLabel}-${stamp}.json`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);

      if (!checksum) {
        setError('El respaldo se descargó, pero el servidor no devolvió su verificación. No se puede continuar con la eliminación.');
        setBackup(null);
        return;
      }
      setBackup({
        checksum,
        fileName,
        generatedAt: meta?.generatedAt || new Date().toISOString(),
        scopeKey,
        companies: meta?.companies?.length ?? selectedCompanies.length,
        records: meta
          ? meta.companies.reduce(
            (sum, c) => sum + Object.values(c.counts || {}).reduce((a, b) => a + b, 0),
            0
          )
          : selectedRecords,
      });
      toast.success('Respaldo JSON descargado. Ya puedes eliminar si lo necesitas.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  const openPurge = () => {
    setPhrase('');
    setConfirmOpen(true);
  };

  const confirmPurge = async () => {
    if (!backup || !backupValid) return;
    setPurging(true);
    setError('');
    try {
      const payload = {
        confirm: phrase.trim().toUpperCase(),
        checksum: backup.checksum,
      };
      if (scopeKey !== ALL_SCOPE) payload.companyIds = selected;
      const { data } = await api.post('/admin/data/purge', payload);
      setResult(data);
      setConfirmOpen(false);
      setPhrase('');
      setBackup(null);
      toast.success(data.message);
      await refreshCompanies();
      await loadOverview({ keepSelection: false });
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      setConfirmOpen(false);
      toast.error(message);
    } finally {
      setPurging(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="admin-data-page">
        <Alert tone="danger" title="Acceso restringido" icon={ShieldAlert}>
          Esta sección solo está disponible para administradores globales del sistema.
        </Alert>
        <Button variant="secondary" icon={ArrowLeft} onClick={() => navigate('/')} style={{ marginTop: 14 }}>
          Volver al panel
        </Button>
      </div>
    );
  }

  if (loading && !overview) {
    return (
      <div className="admin-data-page">
        <div className="admin-data-header">
          <div>
            <h1 className="page-title">Datos y respaldo</h1>
            <p className="page-subtitle">Administra las empresas y sus datos con respaldo previo obligatorio.</p>
          </div>
        </div>
        <Card><CardBody><div className="loading-inline"><Spinner /> Cargando empresas y registros…</div></CardBody></Card>
      </div>
    );
  }

  const purgePhrase = overview?.purgePhrase || 'ELIMINAR TODO';
  const phraseOk = phrase.trim().toUpperCase() === purgePhrase;
  const totalCompaniesToDelete = scopeKey === ALL_SCOPE ? companies.length : selectedCompanies.length;
  const totalRecordsToDelete = scopeKey === ALL_SCOPE
    ? (overview?.totals?.records || 0) + (overview?.totals?.orphanRecords || 0)
    : selectedRecords;

  return (
    <div className="admin-data-page">
      <div className="admin-data-header">
        <div>
          <span className="admin-data-eyebrow"><ShieldAlert size={13} /> Administración global</span>
          <h1 className="page-title">Datos y respaldo</h1>
          <p className="page-subtitle">
            Respalda y elimina empresas con todos sus registros de forma controlada. Las cuentas de usuario siempre se conservan.
          </p>
        </div>
        <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
          <Button variant="secondary" icon={ArrowLeft} onClick={() => navigate('/')}>Volver al panel</Button>
          <Button variant="secondary" icon={RefreshCw} onClick={() => loadOverview({ keepSelection: true })} loading={loading}>
            Actualizar
          </Button>
        </div>
      </div>

      {error && <Alert tone="danger" style={{ marginBottom: 16 }}>{error}</Alert>}

      {result && (
        <Card className="admin-result-card import-reveal" style={{ marginBottom: 16 }}>
          <CardBody>
            <div className="row gap-10" style={{ alignItems: 'flex-start' }}>
              <span className="admin-result-icon"><CheckCircle2 size={22} /></span>
              <div className="grow">
                <h2 className="card-title">Eliminación completada</h2>
                <p className="card-subtitle">{result.message}</p>
                <div className="admin-result-chips">
                  <span className="import-chip is-error"><Trash2 size={13} /> {result.companiesDeleted} empresa(s) eliminada(s)</span>
                  <span className="import-chip is-dup"><AlertTriangle size={13} /> {fmtNumber(result.totalDeleted, 0)} registro(s) eliminados</span>
                  <span className="import-chip is-valid"><Users size={13} /> {result.usersRemaining} usuario(s) conservados</span>
                </div>
              </div>
            </div>
          </CardBody>
        </Card>
      )}

      <div className="admin-stat-grid">
        <StatCard
          label="Empresas registradas"
          value={fmtNumber(overview?.totals?.companies || 0, 0)}
          icon={Building2}
          tone="blue"
          meta={overview?.totals?.orphanRecords > 0 ? `${overview.totals.orphanRecords} registro(s) huérfano(s)` : 'Sin registros huérfanos'}
        />
        <StatCard
          label="Registros de empresas"
          value={fmtNumber(overview?.totals?.records || 0, 0)}
          icon={DatabaseBackup}
          tone="orange"
          meta="Facturas, contactos, productos, contabilidad y más"
        />
        <StatCard
          label="Usuarios del sistema"
          value={fmtNumber(overview?.users?.total || 0, 0)}
          icon={Users}
          tone="green"
          meta={`${fmtNumber(overview?.users?.active || 0, 0)} activo(s) · se conservan al eliminar`}
        />
      </div>

      <Alert tone="warning" icon={AlertTriangle} title="Eliminación irreversible" style={{ marginBottom: 16 }}>
        Para eliminar una empresa o todas, primero debes descargar el respaldo JSON vigente.
        La eliminación borra también registros dados de baja lógicamente y limpia la empresa predeterminada de los usuarios,
        pero conserva todas las cuentas. Si los datos cambian después del respaldo, deberás generar uno nuevo.
      </Alert>

      <Card>
        <div className="card-header bordered">
          <div>
            <h2 className="card-title">Empresas y volumen de datos</h2>
            <p className="card-subtitle">
              {selected.length} de {companies.length} empresa(s) seleccionada(s)
              {includesOrphans ? ' · incluye registros huérfanos al eliminar todo' : ''}
            </p>
          </div>
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <Button variant="secondary" size="sm" onClick={toggleAll} disabled={!companies.length}>
              {allSelected ? 'Quitar selección' : 'Seleccionar todas'}
            </Button>
          </div>
        </div>
        <CardBody flush>
          {companies.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No hay empresas registradas"
              description={
                overview?.totals?.orphanRecords > 0
                  ? `Hay ${overview.totals.orphanRecords} registro(s) huérfano(s) de empresas inexistentes que puedes limpiar descargando el respaldo completo.`
                  : 'Crea una empresa desde el panel para comenzar a registrar datos.'
              }
            />
          ) : (
            <div className="table-wrap">
              <table className="table admin-companies-table">
                <thead>
                  <tr>
                    <th style={{ width: 44 }}>
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleAll}
                        aria-label="Seleccionar todas las empresas"
                      />
                    </th>
                    <th>Empresa</th>
                    <th>Plan</th>
                    <th>Estado</th>
                    <th style={{ textAlign: 'right' }}>Registros</th>
                  </tr>
                </thead>
                <tbody>
                  {companies.map((company) => {
                    const checked = selectedSet.has(company._id);
                    const nonZero = Object.entries(company.counts || {}).filter(([, n]) => n > 0);
                    return (
                      <tr key={company._id} className={checked ? 'is-selected' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCompany(company._id)}
                            aria-label={`Seleccionar ${company.razonSocial}`}
                          />
                        </td>
                        <td>
                          <strong>{company.razonSocial}</strong>
                          {company.nombreComercial && company.nombreComercial !== company.razonSocial && (
                            <div className="small muted">{company.nombreComercial}</div>
                          )}
                          <div className="small tertiary">RUC {company.ruc}</div>
                          {nonZero.length > 0 && (
                            <div className="admin-count-chips">
                              {nonZero.map(([key, n]) => (
                                <span key={key} className="admin-count-chip">{key}: {fmtNumber(n, 0)}</span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td>
                          <Badge tone={company.plan === 'business' ? 'purple' : 'info'}>
                            {company.plan ? String(company.plan).toUpperCase() : 'SIN PLAN'}
                          </Badge>
                        </td>
                        <td>
                          {company.deletedAt ? (
                            <Badge tone="warning">Dada de baja</Badge>
                          ) : company.active ? (
                            <Badge tone="success">Activa</Badge>
                          ) : (
                            <Badge tone="neutral">Inactiva</Badge>
                          )}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <strong>{fmtNumber(company.totalRecords, 0)}</strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      <div className="admin-actions-grid">
        <Card className="admin-action-card">
          <CardBody>
            <div className="admin-action-head">
              <span className="import-step-number">1</span>
              <div>
                <h2 className="card-title">Descargar respaldo JSON</h2>
                <p className="card-subtitle">
                  Incluye empresas, todas las colecciones (incluidas las dadas de baja) y un extracto seguro de usuarios sin contraseñas.
                </p>
              </div>
            </div>
            <div className="admin-scope-box">
              <strong>
                {scopeKey === ALL_SCOPE
                  ? `Respaldo completo (${companies.length} empresa(s))`
                  : `Respaldo de ${selectedCompanies.length} empresa(s)`}
              </strong>
              <span>
                {scopeKey === ALL_SCOPE
                  ? 'Incluye todos los registros, también los huérfanos.'
                  : selectedCompanies.map((c) => c.razonSocial).join(', ') || 'Ninguna empresa seleccionada'}
              </span>
            </div>
            <Button
              variant="primary"
              icon={Download}
              onClick={downloadBackup}
              loading={downloading}
              disabled={downloading || (!allSelected && selected.length === 0)}
            >
              Descargar respaldo
            </Button>
            {backup && backupValid && (
              <div className="admin-backup-ok">
                <CheckCircle2 size={15} />
                <div>
                  <strong>Respaldo verificado y vigente</strong>
                  <span>
                    {backup.records} registro(s) · {formatDateTime(backup.generatedAt)}
                  </span>
                  <code title={backup.checksum}>{backup.checksum.slice(0, 16)}…</code>
                </div>
              </div>
            )}
            {backup && !backupValid && (
              <Alert tone="warning" style={{ marginTop: 12 }}>
                Cambiaste la selección. Descarga un respaldo nuevo para la selección actual antes de eliminar.
              </Alert>
            )}
          </CardBody>
        </Card>

        <Card className="admin-action-card admin-danger-card">
          <CardBody>
            <div className="admin-action-head">
              <span className="import-step-number is-danger">2</span>
              <div>
                <h2 className="card-title">Eliminar datos definitivamente</h2>
                <p className="card-subtitle">
                  Borra las empresas seleccionadas y todos sus registros asociados. No se puede deshacer.
                </p>
              </div>
            </div>
            <div className="admin-scope-box is-danger">
              <strong>
                {totalCompaniesToDelete} empresa(s) · {fmtNumber(totalRecordsToDelete, 0)} registro(s)
              </strong>
              <span>
                Se conservarán {fmtNumber(overview?.users?.total || 0, 0)} usuario(s). Esta acción es permanente.
              </span>
            </div>
            <Button
              variant="danger"
              icon={Trash2}
              onClick={openPurge}
              disabled={!backupValid || purging || (!allSelected && selected.length === 0)}
            >
              Eliminar empresas y datos
            </Button>
            {!backupValid && (
              <p className="admin-action-hint">
                <HardDriveDownload size={13} /> Descarga primero el respaldo JSON vigente para habilitar la eliminación.
              </p>
            )}
          </CardBody>
        </Card>
      </div>

      <ConfirmModal
        open={confirmOpen}
        onClose={() => { if (!purging) setConfirmOpen(false); }}
        onConfirm={confirmPurge}
        title="¿Eliminar empresas y todos sus datos?"
        message={
          `Se eliminarán ${totalCompaniesToDelete} empresa(s) y ${fmtNumber(totalRecordsToDelete, 0)} registro(s) de forma irreversible, ` +
          `incluidos registros dados de baja. Se conservarán las cuentas de usuario.`
        }
        confirmLabel={purging ? 'Eliminando…' : 'Sí, eliminar definitivamente'}
        loading={purging}
        confirmDisabled={!phraseOk || !backupValid}
      >
        <div style={{ marginTop: 14 }}>
          <Field
            label={`Escribe "${purgePhrase}" para confirmar`}
            required
            hint="La confirmación distingue mayúsculas solo en la escritura; se valida sin distinguir espacios externos."
          >
            <Input
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder={purgePhrase}
              autoFocus
              autoComplete="off"
            />
          </Field>
          {backupValid && (
            <p className="small muted" style={{ margin: '8px 0 0' }}>
              Respaldo verificado: {backup.records} registro(s), checksum {backup.checksum.slice(0, 12)}…
            </p>
          )}
        </div>
      </ConfirmModal>
    </div>
  );
}
