import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, BookOpen, Building2, CheckCircle2, Download, Eye, FileSpreadsheet,
  FileText, Info, Landmark, ListTree, Package, RefreshCw, Sparkles, Upload, Users,
  X, XCircle,
} from 'lucide-react';
import api, { errorMessage } from '../api/client';
import { useCompany } from '../context/CompanyContext';
import { useToast } from '../context/ToastContext';
import {
  Alert, Badge, Button, Card, CardBody, EmptyState, PageHeader, Spinner,
} from '../components/ui';

const ENTITY_ICONS = {
  products: Package,
  contacts: Users,
  fixed_assets: Building2,
  accounts: ListTree,
  invoices: FileText,
  bank_movements: Landmark,
  journal_entries: BookOpen,
};

const STATUS_META = {
  valid: { label: 'Lista', tone: 'success' },
  duplicate: { label: 'Duplicada', tone: 'warning' },
  error: { label: 'Con error', tone: 'danger' },
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function cellText(value) {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

export default function ImportCenter() {
  const { activeCompany, canWrite } = useCompany();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [entities, setEntities] = useState([]);
  const [loadingEntities, setLoadingEntities] = useState(true);
  const [loadError, setLoadError] = useState('');
  const entityKey = searchParams.get('entidad') || 'products';
  const entity = useMemo(
    () => entities.find((e) => e.key === entityKey) || entities[0] || null,
    [entities, entityKey]
  );

  const [file, setFile] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const inputRef = useRef(null);

  const loadEntities = useCallback(async () => {
    setLoadingEntities(true);
    setLoadError('');
    try {
      const { data } = await api.get('/import/entities');
      const list = data?.entities || [];
      setEntities(list);
      if (list.length && !list.some((e) => e.key === entityKey)) {
        setSearchParams({ entidad: list[0].key }, { replace: true });
      }
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoadingEntities(false);
    }
  }, [entityKey, setSearchParams]);

  useEffect(() => {
    loadEntities();
    // Solo al montar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectEntity = (key) => {
    if (key === entityKey) return;
    setSearchParams({ entidad: key }, { replace: true });
    setFile(null);
    setPreview(null);
    setResult(null);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  };

  const pickFile = (nextFile) => {
    if (!nextFile) return;
    setError('');
    setResult(null);
    setPreview(null);
    const name = String(nextFile.name || '').toLowerCase();
    if (!/\.(xlsx|xls|csv)$/.test(name)) {
      setError('Formato no admitido. Usa un archivo Excel (.xlsx/.xls) o CSV.');
      setFile(null);
      return;
    }
    if (nextFile.size > MAX_FILE_BYTES) {
      setError('El archivo supera el tamaño máximo permitido (10 MB).');
      setFile(null);
      return;
    }
    setFile(nextFile);
  };

  const clearFile = () => {
    setFile(null);
    setPreview(null);
    setResult(null);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setDragOver(false);
    const dropped = event.dataTransfer?.files?.[0];
    if (dropped) pickFile(dropped);
  };

  const downloadTemplate = async () => {
    if (!entity) return;
    setDownloading(true);
    setError('');
    try {
      const response = await api.get(`/import/entities/${entity.key}/template`, {
        responseType: 'blob',
      });
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `plantilla-${entity.key}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast.success(`Plantilla de ${entity.label} descargada.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  const analyzeFile = async () => {
    if (!file || !entity) return;
    setPreviewing(true);
    setError('');
    setResult(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post(`/import/entities/${entity.key}/preview`, form);
      setPreview(data);
    } catch (err) {
      setError(errorMessage(err));
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  };

  const commitImport = async () => {
    if (!file || !entity) return;
    setCommitting(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const { data } = await api.post(`/import/entities/${entity.key}/commit`, form);
      setResult(data);
      setPreview(null);
      if (data.created > 0) toast.success(data.message);
      else toast.info(data.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCommitting(false);
    }
  };

  const resetAll = () => {
    setFile(null);
    setPreview(null);
    setResult(null);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  };

  if (loadingEntities) {
    return (
      <div className="import-page">
        <PageHeader
          title="Centro de importación"
          subtitle="Carga productos, contactos, activos fijos, cuentas contables, facturas, movimientos bancarios y asientos desde Excel o CSV."
        />
        <Card className="import-loading-card"><CardBody><div className="loading-inline"><Spinner /> Cargando catálogo de importación…</div></CardBody></Card>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="import-page">
        <PageHeader title="Centro de importación" subtitle="Carga tus datos desde Excel o CSV con vista previa y validación." />
        <Alert
          tone="danger"
          title="No se pudo cargar el importador"
          action={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={loadEntities}>Reintentar</Button>}
        >
          {loadError}
        </Alert>
      </div>
    );
  }

  const columns = entity?.columns || [];
  const previewRows = preview?.rows || [];
  const previewColumns = columns.slice(0, 4);
  const summary = preview?.summary;
  const canCommit = Boolean(preview && summary && (summary.toCreate > 0 || summary.validRows > 0)) && canWrite && !committing;

  return (
    <div className="import-page">
      <PageHeader
        title="Centro de importación"
        subtitle="Carga productos, contactos, activos fijos, cuentas contables, facturas, movimientos bancarios y asientos desde Excel o CSV."
        actions={(
          <Button variant="secondary" icon={RefreshCw} onClick={loadEntities} loading={loadingEntities}>
            Actualizar catálogo
          </Button>
        )}
      />

      <Alert tone="info" icon={Sparkles} title="Importa con tranquilidad" style={{ marginBottom: 16 }}>
        Descarga la plantilla, completa tus datos, previsualiza la validación fila por fila y confirma la importación.
        Solo se guardan las filas válidas; las duplicadas y con errores se omiten y se listan para que las corrijas.
      </Alert>

      {entity && (
        <div className="import-entity-grid" role="group" aria-label="Tipo de datos a importar">
          {entities.map((item, idx) => {
            const Icon = ENTITY_ICONS[item.key] || FileSpreadsheet;
            const active = item.key === entity.key;
            return (
              <button
                key={item.key}
                type="button"
                className={`import-entity-card${active ? ' is-active' : ''}`}
                onClick={() => selectEntity(item.key)}
                aria-pressed={active}
                style={{ animationDelay: `${idx * 45}ms` }}
              >
                <span className="import-entity-icon"><Icon size={19} /></span>
                <span className="import-entity-body">
                  <strong>{item.label}</strong>
                  <span>{item.description}</span>
                </span>
                <span className="import-entity-check" aria-hidden="true">
                  {active ? <CheckCircle2 size={18} /> : <span className="import-entity-dot" />}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {entity && (
        <div className="import-layout">
          <div className="import-main">
            {error && (
              <Alert tone="danger" title="Revisa el archivo" style={{ marginBottom: 14 }}>{error}</Alert>
            )}

            <Card className="import-step-card">
              <CardBody>
                <div className="import-step-head">
                  <span className="import-step-number">1</span>
                  <div>
                    <h2 className="card-title">Descarga la plantilla de {entity.label}</h2>
                    <p className="card-subtitle">
                      Incluye encabezados exactos, una fila de ejemplo y una hoja de instrucciones.
                    </p>
                  </div>
                  <Button variant="secondary" icon={Download} onClick={downloadTemplate} loading={downloading}>
                    Descargar plantilla
                  </Button>
                </div>
              </CardBody>
            </Card>

            <Card className="import-step-card">
              <CardBody>
                <div className="import-step-head">
                  <span className="import-step-number">2</span>
                  <div>
                    <h2 className="card-title">Sube tu archivo completado</h2>
                    <p className="card-subtitle">
                      Formatos admitidos: .xlsx, .xls y .csv · máximo 10 MB · hasta {entity.maxRows} filas.
                    </p>
                  </div>
                </div>

                <input
                  ref={inputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="sr-only-input"
                  id="import-file-input"
                  onChange={(e) => pickFile(e.target.files?.[0] || null)}
                />

                {file ? (
                  <div className="import-file-chip">
                    <span className="import-file-icon"><FileSpreadsheet size={22} /></span>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <strong title={file.name}>{file.name}</strong>
                      <span>{formatBytes(file.size)} · listo para analizar</span>
                    </div>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={clearFile} aria-label="Quitar archivo">
                      <X size={16} />
                    </button>
                  </div>
                ) : (
                  <div
                    className={`import-dropzone${dragOver ? ' is-dragover' : ''}`}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={handleDrop}
                    onClick={() => inputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); }
                    }}
                    role="button"
                    tabIndex={0}
                    aria-label="Seleccionar archivo para importar"
                  >
                    <span className="import-dropzone-icon"><Upload size={24} /></span>
                    <strong>Arrastra tu archivo aquí o haz clic para seleccionarlo</strong>
                    <span>Excel (.xlsx, .xls) o CSV con los encabezados de la plantilla</span>
                  </div>
                )}

                <div className="import-actions">
                  <Button
                    variant="secondary"
                    icon={Eye}
                    onClick={analyzeFile}
                    loading={previewing}
                    disabled={!file || previewing || committing}
                  >
                    Previsualizar validación
                  </Button>
                  <Button
                    variant="primary"
                    icon={Upload}
                    onClick={commitImport}
                    loading={committing}
                    disabled={!canCommit}
                  >
                    Importar filas válidas
                  </Button>
                  {!canWrite && (
                    <span className="import-hint-inline">
                      Tu rol en esta empresa es de solo lectura: puedes previsualizar, pero no importar.
                    </span>
                  )}
                  {canWrite && preview && !canCommit && !committing && (
                    <span className="import-hint-inline">
                      No hay filas válidas para importar en este archivo.
                    </span>
                  )}
                </div>
              </CardBody>
            </Card>

            {preview && summary && (
              <Card className="import-preview-card import-reveal">
                <div className="card-header bordered">
                  <div>
                    <h2 className="card-title">Vista previa · {preview.label}</h2>
                    <p className="card-subtitle">
                      {preview.fileName} · {summary.totalRows} fila(s) analizadas. Aún no se ha guardado nada.
                    </p>
                  </div>
                  <div className="import-summary-chips">
                    <span className="import-chip is-valid"><CheckCircle2 size={13} /> {summary.validRows} válida(s)</span>
                    <span className="import-chip is-dup"><AlertTriangle size={13} /> {summary.duplicateRows} duplicada(s)</span>
                    <span className="import-chip is-error"><XCircle size={13} /> {summary.errorRows} con error</span>
                  </div>
                </div>
                <CardBody flush>
                  {previewRows.length === 0 ? (
                    <EmptyState
                      icon={FileText}
                      title="Sin filas para mostrar"
                      description="El archivo no contiene filas de datos."
                    />
                  ) : (
                    <div className="table-wrap import-table-wrap">
                      <table className="table import-preview-table">
                        <thead>
                          <tr>
                            <th style={{ width: 64 }}>Fila</th>
                            <th style={{ width: 112 }}>Estado</th>
                            {previewColumns.map((col) => (
                              <th key={col.key}>{col.header}</th>
                            ))}
                            <th>Detalle / errores</th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewRows.map((row, idx) => {
                            const meta = STATUS_META[row.status] || STATUS_META.error;
                            return (
                              <tr
                                key={`${row.rowNumber}-${idx}`}
                                className={`import-row status-${row.status} import-row-in`}
                                style={{ animationDelay: `${Math.min(idx, 20) * 18}ms` }}
                              >
                                <td className="mono-cell">{row.rowNumber}</td>
                                <td><Badge tone={meta.tone}>{meta.label}</Badge></td>
                                {previewColumns.map((col) => (
                                  <td key={col.key} title={cellText(row.data?.[col.key])}>
                                    {cellText(row.data?.[col.key])}
                                  </td>
                                ))}
                                <td className="import-row-detail">
                                  {row.errors?.length ? (
                                    <ul className="import-error-list">
                                      {row.errors.map((msg, i) => <li key={i}>{msg}</li>)}
                                    </ul>
                                  ) : (
                                    <span className="import-ok-text"><CheckCircle2 size={13} /> Lista para importar</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {preview.truncated && (
                    <div className="import-truncated-note">
                      Mostrando las primeras {previewRows.length} de {preview.total} filas. La importación procesará todas las filas del archivo.
                    </div>
                  )}
                </CardBody>
              </Card>
            )}

            {result && (
              <Card className="import-result-card import-reveal">
                <CardBody>
                  <div className="import-result-head">
                    <span className={`import-result-icon ${result.created > 0 ? 'is-success' : 'is-warn'}`}>
                      {result.created > 0 ? <CheckCircle2 size={24} /> : <Info size={24} />}
                    </span>
                    <div className="grow">
                      <h2 className="card-title">Resultado de la importación</h2>
                      <p className="card-subtitle">{result.message}</p>
                    </div>
                    <Button variant="secondary" icon={RefreshCw} onClick={resetAll}>
                      Importar otro archivo
                    </Button>
                  </div>
                  <div className="import-summary-chips import-result-chips">
                    <span className="import-chip is-valid"><CheckCircle2 size={13} /> {result.created} creado(s)</span>
                    <span className="import-chip is-dup"><AlertTriangle size={13} /> {result.skipped} duplicado(s) omitido(s)</span>
                    <span className="import-chip is-error"><XCircle size={13} /> {result.failed} con error</span>
                  </div>
                  {result.limitReached && (
                    <Alert tone="warning" style={{ marginTop: 14 }} title="Límite del plan alcanzado">
                      Se importaron los registros permitidos por tu plan. Mejora tu plan para importar el resto.
                    </Alert>
                  )}
                  {result.errors?.length > 0 && (
                    <div className="import-result-errors">
                      <strong>Filas que no se pudieron guardar:</strong>
                      <ul className="import-error-list">
                        {result.errors.slice(0, 50).map((item, idx) => (
                          <li key={idx}>Fila {item.rowNumber}: {(item.errors || []).join(' ')}</li>
                        ))}
                      </ul>
                      {result.errors.length > 50 && (
                        <span className="tertiary xsmall">y {result.errors.length - 50} más…</span>
                      )}
                    </div>
                  )}
                </CardBody>
              </Card>
            )}
          </div>

          <aside className="import-guide">
            <Card className="import-guide-card">
              <CardBody>
                <div className="row gap-8" style={{ marginBottom: 10 }}>
                  <span className="import-guide-icon"><Info size={16} /></span>
                  <h2 className="card-title">Columnas de la plantilla</h2>
                </div>
                <p className="card-subtitle" style={{ marginBottom: 12 }}>
                  {entity.label} · {columns.length} columna(s). Los encabezados deben coincidir con la plantilla.
                </p>
                <div className="import-guide-table-wrap">
                  <table className="table import-guide-table">
                    <thead>
                      <tr>
                        <th>Columna</th>
                        <th>Oblig.</th>
                        <th>Indicación</th>
                      </tr>
                    </thead>
                    <tbody>
                      {columns.map((col) => (
                        <tr key={col.key}>
                          <td>
                            <strong>{col.header}</strong>
                            {col.example !== '' && <span className="import-guide-example">Ej.: {col.example}</span>}
                          </td>
                          <td>{col.required ? <Badge tone="danger">Sí</Badge> : <span className="tertiary">No</span>}</td>
                          <td>{col.hint}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {entity.notes?.length > 0 && (
                  <div className="import-guide-notes">
                    <strong>Ten en cuenta</strong>
                    <ul>
                      {entity.notes.map((note, i) => <li key={i}>{note}</li>)}
                    </ul>
                  </div>
                )}
              </CardBody>
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}
