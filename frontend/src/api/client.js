import axios from 'axios';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api'
).replace(/\/+$/, '');

const KEYS = {
  token: 'contador_token',
  company: 'contador_active_company',
  theme: 'contador_theme',
};

const storage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* almacenamiento no disponible (modo privado) */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* noop */
    }
  },
};

export const session = {
  getToken: () => storage.get(KEYS.token),
  setToken: (token) => (token ? storage.set(KEYS.token, token) : storage.remove(KEYS.token)),
  getCompany: () => {
    const raw = storage.get(KEYS.company);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },
  setCompany: (company) => {
    if (!company) storage.remove(KEYS.company);
    else storage.set(KEYS.company, JSON.stringify(company));
  },
  getTheme: () => storage.get(KEYS.theme),
  setTheme: (theme) => storage.set(KEYS.theme, theme),
  clear: () => {
    storage.remove(KEYS.token);
    storage.remove(KEYS.company);
  },
};

export const cleanParams = (params = {}) => {
  const out = {};
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '' || value === false) return;
    out[key] = value;
  });
  return out;
};

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 45000,
  headers: { Accept: 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = session.getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  const company = session.getCompany();
  if (company?._id) config.headers['X-Company-Id'] = company._id;
  if (config.data instanceof FormData) {
    delete config.headers['Content-Type'];
    config.timeout = 120000;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const code = error.response?.data?.code;
    if (status === 401 && session.getToken()) {
      const hadToken = Boolean(session.getToken());
      if (hadToken) {
        session.clear();
        window.dispatchEvent(new CustomEvent('auth:expired', { detail: { code } }));
      }
    }
    if (status === 403 && code === 'COMPANY_DISABLED') {
      session.setCompany(null);
      window.dispatchEvent(new CustomEvent('company:cleared'));
    }
    return Promise.reject(error);
  }
);

export const errorMessage = (error) => {
  if (!error) return 'Ocurrió un error inesperado.';
  const data = error.response?.data;
  if (data?.message) return data.message;
  if (Array.isArray(data?.errors) && data.errors.length) {
    return data.errors.map((e) => (typeof e === 'string' ? e : e.message)).join(' | ');
  }
  const status = error.response?.status;
  if (status === 401) return 'Tu sesión expiró. Inicia sesión nuevamente.';
  if (status === 403) return 'No tienes permisos para realizar esta acción.';
  if (status === 404) return 'El recurso solicitado no existe.';
  if (status === 429) return 'Demasiadas solicitudes. Espera un momento antes de reintentar.';
  if (status >= 500) return 'El servidor no está disponible o tuvo un problema. Intenta de nuevo.';
  if (error.code === 'ECONNABORTED') return 'La solicitud tardó demasiado. Revisa tu conexión.';
  if (!error.response) {
    return 'No se pudo conectar con el servidor. Verifica tu conexión y que el backend esté activo.';
  }
  return error.message || 'Error de red.';
};

export const isForbidden = (error) => error?.response?.status === 403;

const parseFilename = (contentDisposition, fallback) => {
  if (!contentDisposition) return fallback;
  const utf8 = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      /* noop */
    }
  }
  const match = contentDisposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/i);
  if (match?.[1]) return match[1].replace(/['"]/g, '').trim();
  return fallback;
};

/**
 * Descarga un archivo autenticado (PDF, XML, Excel).
 * Devuelve { blob, filename, error }.
 */
export const fetchFile = async (path, { params, fallbackName = 'archivo' } = {}) => {
  try {
    const token = session.getToken();
    const company = session.getCompany();
    const qs = new URLSearchParams(cleanParams(params)).toString();
    const url = `${API_BASE_URL}${path}${qs ? `?${qs}` : ''}`;
    const response = await fetch(url, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(company?._id ? { 'X-Company-Id': company._id } : {}),
      },
    });
    if (!response.ok) {
      let data = null;
      try {
        data = await response.json();
      } catch {
        /* respuesta binaria de error */
      }
      const err = new Error(data?.message || `No se pudo descargar el archivo (HTTP ${response.status}).`);
      err.response = { status: response.status, data };
      if (response.status === 401 && session.getToken()) {
        session.clear();
        window.dispatchEvent(new CustomEvent('auth:expired'));
      }
      return { blob: null, filename: null, error: err };
    }
    const blob = await response.blob();
    const filename = parseFilename(response.headers.get('Content-Disposition'), fallbackName);
    return { blob, filename, error: null };
  } catch (error) {
    return { blob: null, filename: null, error };
  }
};

export const saveBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'archivo';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

export const downloadFile = async (path, opts = {}) => {
  const { blob, filename, error } = await fetchFile(path, opts);
  if (error) return { error };
  saveBlob(blob, filename);
  return { filename, error: null };
};

export const openFile = async (path, opts = {}) => {
  const { blob, error } = await fetchFile(path, opts);
  if (error) return { error };
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (!win) {
    saveBlob(blob, opts.fallbackName || 'documento.pdf');
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return { error: null };
};

export const getPaged = async (url, params) => {
  const { data } = await api.get(url, { params: cleanParams(params) });
  if (Array.isArray(data)) {
    return { data, total: data.length, page: 1, limit: data.length, pages: 1 };
  }
  return {
    data: data?.data || [],
    total: data?.total ?? data?.data?.length ?? 0,
    page: data?.page ?? 1,
    limit: data?.limit ?? 20,
    pages: data?.pages ?? 1,
    raw: data,
  };
};

export default api;
