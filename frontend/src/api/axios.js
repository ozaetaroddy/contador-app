import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;

  const company = localStorage.getItem('activeCompany');
  if (company) {
    try {
      const { _id } = JSON.parse(company);
      if (_id) config.headers['X-Company-Id'] = _id;
    } catch {}
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('activeCompany');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export default api;