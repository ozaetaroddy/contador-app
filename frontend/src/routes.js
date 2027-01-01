import { lazyRoute } from './lib/lazyRoute';

// Rutas cargadas bajo demanda. Cada pantalla se descarga solo cuando se necesita
// y puede precargarse antes de navegar para evitar parpadeos.
export const Landing = lazyRoute(() => import('./pages/Landing'), { fullScreen: true });
export const Register = lazyRoute(() => import('./pages/Register'), { fullScreen: true });
export const Legal = lazyRoute(() => import('./pages/Legal'), { fullScreen: true });
export const Login = lazyRoute(() => import('./pages/Login'), { fullScreen: true });
export const ForgotPassword = lazyRoute(() => import('./pages/ForgotPassword'), { fullScreen: true });
export const ResetPassword = lazyRoute(() => import('./pages/ResetPassword'), { fullScreen: true });
export const CompanySelect = lazyRoute(() => import('./pages/CompanySelect'), { fullScreen: true });

export const Dashboard = lazyRoute(() => import('./pages/Dashboard'));
export const Invoices = lazyRoute(() => import('./pages/Invoices'));
export const InvoiceForm = lazyRoute(() => import('./pages/InvoiceForm'));
export const InvoiceDetail = lazyRoute(() => import('./pages/InvoiceDetail'));
export const NotesList = lazyRoute(() => import('./pages/NotesList'));
export const NoteForm = lazyRoute(() => import('./pages/NoteForm'));
export const NoteDetail = lazyRoute(() => import('./pages/NoteDetail'));
export const RemissionGuides = lazyRoute(() => import('./pages/RemissionGuides'));
export const RemissionGuideForm = lazyRoute(() => import('./pages/RemissionGuideForm'));
export const RemissionGuideDetail = lazyRoute(() => import('./pages/RemissionGuideDetail'));
export const Retentions = lazyRoute(() => import('./pages/Retentions'));
export const RetentionForm = lazyRoute(() => import('./pages/RetentionForm'));
export const RetentionDetail = lazyRoute(() => import('./pages/RetentionDetail'));
export const Contacts = lazyRoute(() => import('./pages/Contacts'));
export const ContactDetail = lazyRoute(() => import('./pages/ContactDetail'));
export const Products = lazyRoute(() => import('./pages/Products'));
export const ChartOfAccounts = lazyRoute(() => import('./pages/ChartOfAccounts'));
export const Journal = lazyRoute(() => import('./pages/Journal'));
export const Bank = lazyRoute(() => import('./pages/Bank'));
export const TaxCalendar = lazyRoute(() => import('./pages/TaxCalendar'));
export const FixedAssets = lazyRoute(() => import('./pages/FixedAssets'));
export const ImportCenter = lazyRoute(() => import('./pages/ImportCenter'));
export const AdminData = lazyRoute(() => import('./pages/AdminData'), { fullScreen: true });
export const Reports = lazyRoute(() => import('./pages/Reports'));
export const Certificate = lazyRoute(() => import('./pages/Certificate'));
export const Settings = lazyRoute(() => import('./pages/Settings'));

// Patrones ordenados de más específico a más general.
const ROUTE_MATCHERS = [
  [/^\/$/, Dashboard],
  [/^\/inicio$/, Landing],
  [/^\/registro$/, Register],
  [/^\/terminos$/, Legal],
  [/^\/privacidad$/, Legal],
  [/^\/cookies$/, Legal],
  [/^\/login$/, Login],
  [/^\/forgot-password$/, ForgotPassword],
  [/^\/reset-password\/[^/]+$/, ResetPassword],
  [/^\/empresas$/, CompanySelect],
  [/^\/facturas\/nueva$/, InvoiceForm],
  [/^\/facturas\/[^/]+\/editar$/, InvoiceForm],
  [/^\/facturas\/[^/]+$/, InvoiceDetail],
  [/^\/facturas$/, Invoices],
  [/^\/compras\/nueva$/, InvoiceForm],
  [/^\/compras\/[^/]+\/editar$/, InvoiceForm],
  [/^\/compras\/[^/]+$/, InvoiceDetail],
  [/^\/compras$/, Invoices],
  [/^\/notas-credito\/nueva$/, NoteForm],
  [/^\/notas-credito\/[^/]+$/, NoteDetail],
  [/^\/notas-credito$/, NotesList],
  [/^\/notas-debito\/nueva$/, NoteForm],
  [/^\/notas-debito\/[^/]+\/editar$/, NoteForm],
  [/^\/notas-debito\/[^/]+$/, NoteDetail],
  [/^\/notas-debito$/, NotesList],
  [/^\/guias-remision\/nueva$/, RemissionGuideForm],
  [/^\/guias-remision\/[^/]+\/editar$/, RemissionGuideForm],
  [/^\/guias-remision\/[^/]+$/, RemissionGuideDetail],
  [/^\/guias-remision$/, RemissionGuides],
  [/^\/retenciones\/nueva$/, RetentionForm],
  [/^\/retenciones\/[^/]+\/editar$/, RetentionForm],
  [/^\/retenciones\/[^/]+$/, RetentionDetail],
  [/^\/retenciones$/, Retentions],
  [/^\/contactos\/[^/]+$/, ContactDetail],
  [/^\/contactos$/, Contacts],
  [/^\/productos$/, Products],
  [/^\/plan-cuentas$/, ChartOfAccounts],
  [/^\/asientos$/, Journal],
  [/^\/bancos$/, Bank],
  [/^\/calendario-tributario$/, TaxCalendar],
  [/^\/activos-fijos$/, FixedAssets],
  [/^\/importar$/, ImportCenter],
  [/^\/admin\/datos$/, AdminData],
  [/^\/reportes$/, Reports],
  [/^\/configuracion$/, Settings],
  [/^\/certificado$/, Certificate],
];

export function routePathOf(to) {
  if (typeof to === 'string') {
    const clean = to.split('?')[0].split('#')[0];
    if (!clean.startsWith('/')) return null;
    return clean.replace(/\/+$/, '') || '/';
  }
  if (to && typeof to === 'object' && typeof to.pathname === 'string') {
    const clean = to.pathname.replace(/\/+$/, '') || '/';
    return clean;
  }
  return null;
}

export function preloadRoute(to) {
  const path = routePathOf(to);
  if (!path) return Promise.resolve();
  const match = ROUTE_MATCHERS.find(([pattern]) => pattern.test(path));
  if (!match) return Promise.resolve();
  return match[1].preload().catch(() => {});
}
