// Utilidades de imagen para fotos de perfil y logotipos de empresa.
// - Optimiza imágenes del dispositivo en el navegador antes de subirlas.
// - Define avatares y logos de sistema (sin depender de archivos externos).
// - Resuelve la URL/Data URL final para mostrar en la interfaz y en el RIDE.

const MAX_DATA_URL_LENGTH = 420000;
const MAX_INPUT_BYTES = 15 * 1024 * 1024;

const svgToDataUrl = (svg) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

const wrapGradient = (id, from, to) => `
  <defs>
    <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${from}"/>
      <stop offset="1" stop-color="${to}"/>
    </linearGradient>
  </defs>`;

/* ═══════════════════════════ AVATARES DE SISTEMA ═══════════════════════════ */

const AVATAR_PRESET_DEFS = [
  {
    id: 'aurora',
    label: 'Aurora',
    from: '#0a84ff',
    to: '#5e5ce6',
    art: `
      <circle cx="102" cy="26" r="34" fill="#fff" opacity=".10"/>
      <circle cx="22" cy="106" r="30" fill="#fff" opacity=".08"/>
      <path d="M64 25l10 24 24 10-24 10-10 24-10-24-24-10 24-10z" fill="#fff"/>
      <circle cx="96" cy="94" r="6" fill="#fff" opacity=".85"/>`,
  },
  {
    id: 'sunset',
    label: 'Atardecer',
    from: '#ff9f0a',
    to: '#ff375f',
    art: `
      <circle cx="102" cy="26" r="34" fill="#fff" opacity=".12"/>
      <circle cx="64" cy="64" r="20" fill="#fff"/>
      <g stroke="#fff" stroke-width="6" stroke-linecap="round">
        <path d="M64 25v10M64 93v10M25 64h10M93 64h10M36 36l7 7M85 85l7 7M92 36l-7 7M43 85l-7 7"/>
      </g>`,
  },
  {
    id: 'forest',
    label: 'Bosque',
    from: '#30d158',
    to: '#0a84ff',
    art: `
      <circle cx="102" cy="26" r="34" fill="#fff" opacity=".10"/>
      <path d="M64 100c0-34 18-54 50-58 0 34-18 56-50 58z" fill="#fff"/>
      <path d="M36 98c10-14 24-22 40-24" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>`,
  },
  {
    id: 'violet',
    label: 'Violeta',
    from: '#bf5af2',
    to: '#5e5ce6',
    art: `
      <circle cx="102" cy="26" r="34" fill="#fff" opacity=".10"/>
      <path d="M64 27l37 37-37 37-37-37z" fill="#fff" opacity=".95"/>
      <path d="M64 49l15 15-15 15-15-15z" fill="#bf5af2" opacity=".55"/>`,
  },
  {
    id: 'ocean',
    label: 'Océano',
    from: '#64d2ff',
    to: '#0a84ff',
    art: `
      <circle cx="102" cy="26" r="34" fill="#fff" opacity=".12"/>
      <g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round">
        <path d="M32 52c10-9 20-9 30 0s20 9 30 0 20-9 30 0"/>
        <path d="M32 72c10-9 20-9 30 0s20 9 30 0 20-9 30 0"/>
        <path d="M32 92c10-9 20-9 30 0s20 9 30 0 20-9 30 0"/>
      </g>`,
  },
  {
    id: 'rose',
    label: 'Rosa',
    from: '#ff375f',
    to: '#ff6482',
    art: `
      <circle cx="102" cy="26" r="34" fill="#fff" opacity=".12"/>
      <path d="M64 94S35 77 35 55a17 17 0 0 1 29-12 17 17 0 0 1 29 12c0 22-29 39-29 39z" fill="#fff"/>`,
  },
  {
    id: 'gold',
    label: 'Dorado',
    from: '#ffd60a',
    to: '#ff9f0a',
    art: `
      <circle cx="102" cy="26" r="34" fill="#fff" opacity=".16"/>
      <path d="M34 88l5-42 25 18V36v28l25-18 5 42z" fill="#fff" opacity=".95"/>
      <path d="M35 92h58" stroke="#fff" stroke-width="7" stroke-linecap="round"/>`,
  },
  {
    id: 'graphite',
    label: 'Grafito',
    from: '#636366',
    to: '#1c1c1e',
    art: `
      <circle cx="102" cy="26" r="34" fill="#fff" opacity=".08"/>
      <path d="M64 27l33 19v38L64 103 31 84V46z" fill="none" stroke="#fff" stroke-width="7" stroke-linejoin="round"/>
      <path d="M64 48l15 9v17l-15 9-15-9V57z" fill="#fff" opacity=".9"/>`,
  },
];

const avatarSvg = (preset) => `
<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
  ${wrapGradient('av', preset.from, preset.to)}
  <rect width="128" height="128" rx="64" fill="url(#av)"/>
  ${preset.art}
</svg>`;

export const AVATAR_PRESETS = AVATAR_PRESET_DEFS.map((preset) => ({
  id: preset.id,
  label: preset.label,
  preview: svgToDataUrl(avatarSvg(preset)),
}));

const avatarPresetMap = new Map(AVATAR_PRESET_DEFS.map((p) => [p.id, p]));

export function avatarPresetUrl(id) {
  const preset = avatarPresetMap.get(id);
  if (!preset) return '';
  return svgToDataUrl(avatarSvg(preset));
}

/* ═══════════════════════════ LOGOS DE EMPRESA ═══════════════════════════ */

const LOGO_PRESET_DEFS = [
  {
    id: 'corporativo',
    label: 'Corporativo',
    from: '#0a84ff',
    to: '#1d4ed8',
    icon: `
      <g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">
        <path d="M64 198V76a8 8 0 0 1 8-8h64a8 8 0 0 1 8 8v122"/>
        <path d="M144 108h36a8 8 0 0 1 8 8v82"/>
        <path d="M50 198h156"/>
        <path d="M88 98h32M88 126h32M88 154h32"/>
        <path d="M156 136h16M156 164h16"/>
      </g>`,
  },
  {
    id: 'comercio',
    label: 'Comercio',
    from: '#ff9f0a',
    to: '#dc2626',
    icon: `
      <g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">
        <path d="M78 104h100l-9 91a10 10 0 0 1-10 9H97a10 10 0 0 1-10-9z"/>
        <path d="M100 108V86a28 28 0 0 1 56 0v22"/>
        <path d="M100 146h56"/>
      </g>`,
  },
  {
    id: 'tecnologia',
    label: 'Tecnología',
    from: '#22d3ee',
    to: '#2563eb',
    icon: `
      <g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">
        <rect x="46" y="64" width="164" height="112" rx="14"/>
        <path d="M128 176v26M96 202h64"/>
        <path d="M100 104l-20 18 20 18M156 104l20 18-20 18M138 96l-20 52"/>
      </g>`,
  },
  {
    id: 'servicios',
    label: 'Servicios',
    from: '#10b981',
    to: '#0d9488',
    icon: `
      <g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">
        <rect x="46" y="82" width="164" height="116" rx="16"/>
        <path d="M96 82V68a12 12 0 0 1 12-12h40a12 12 0 0 1 12 12v14"/>
        <path d="M46 130h164"/>
        <path d="M112 130v16h32v-16"/>
      </g>`,
  },
  {
    id: 'natural',
    label: 'Natural',
    from: '#84cc16',
    to: '#15803d',
    icon: `
      <g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">
        <path d="M68 190C68 112 114 66 190 66c0 78-46 124-122 124z"/>
        <path d="M68 190c26-48 58-80 104-106"/>
      </g>`,
  },
  {
    id: 'tienda',
    label: 'Tienda',
    from: '#ff375f',
    to: '#c026d3',
    icon: `
      <g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round">
        <path d="M58 108V198h140V108"/>
        <path d="M44 108l16-40h136l16 40a22 22 0 0 1-42 0 22 22 0 0 1-42 0 22 22 0 0 1-42 0 22 22 0 0 1-42 0z"/>
        <path d="M104 198v-50h48v50"/>
      </g>`,
  },
  {
    id: 'estrella',
    label: 'Estrella',
    from: '#fbbf24',
    to: '#ea580c',
    icon: `
      <path d="M128 52l20 50 54 4-42 34 14 52-46-29-46 29 14-52-42-34 54-4z" fill="#fff" opacity=".96"/>`,
  },
  {
    id: 'minimal',
    label: 'Minimal',
    from: '#64748b',
    to: '#0f172a',
    icon: `
      <g fill="none" stroke="#fff" stroke-width="12" stroke-linejoin="round">
        <path d="M128 44l72 42v96l-72 42-72-42V86z"/>
        <path d="M128 88l36 21v42l-36 21-36-21v-42z"/>
      </g>`,
  },
];

const logoSvg = (preset) => `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  ${wrapGradient('lg', preset.from, preset.to)}
  <rect width="256" height="256" rx="58" fill="url(#lg)"/>
  ${preset.icon}
</svg>`;

export const COMPANY_LOGO_PRESETS = LOGO_PRESET_DEFS.map((preset) => ({
  id: preset.id,
  label: preset.label,
  preview: svgToDataUrl(logoSvg(preset)),
}));

const logoPresetMap = new Map(LOGO_PRESET_DEFS.map((p) => [p.id, p]));

export function companyLogoSvgDataUrl(id) {
  const preset = logoPresetMap.get(id);
  if (!preset) return '';
  return svgToDataUrl(logoSvg(preset));
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    img.src = src;
  });
}

export async function companyLogoPngDataUrl(id) {
  const preset = logoPresetMap.get(id);
  if (!preset) throw new Error('Logo del sistema no encontrado.');
  const img = await loadImage(svgToDataUrl(logoSvg(preset)));
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Tu navegador no permite procesar imágenes.');
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(img, 0, 0, size, size);
  const dataUrl = canvas.toDataURL('image/png');
  if (!dataUrl.startsWith('data:image/png;base64,')) {
    throw new Error('No se pudo preparar el logo seleccionado.');
  }
  return dataUrl;
}

/* ═══════════════════════════ RESOLUCIÓN DE IMAGEN ═══════════════════════════ */

export function resolveImageValue(value = {}, kind = 'avatar') {
  const base64 = typeof value?.base64 === 'string' ? value.base64.trim() : '';
  if (base64) return base64;
  const url = typeof value?.url === 'string' ? value.url.trim() : '';
  if (!url) return '';
  if (url.startsWith('preset:')) {
    const id = url.slice(7);
    return kind === 'avatar' ? avatarPresetUrl(id) : companyLogoSvgDataUrl(id);
  }
  return url;
}

export function resolveAvatarUrl(user) {
  return resolveImageValue(
    { base64: user?.avatarBase64, url: user?.avatarUrl },
    'avatar'
  );
}

export function resolveCompanyLogo(company) {
  return resolveImageValue(
    { base64: company?.logoBase64, url: company?.logoUrl },
    'logo'
  );
}

/* ═══════════════════════════ PROCESAMIENTO DE ARCHIVOS ═══════════════════════════ */

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Procesa una imagen del dispositivo y devuelve un Data URL optimizado.
 * - avatar: recorte cuadrado 256x256 en JPEG (foto de perfil)
 * - logo: se ajusta a máx. 512px manteniendo proporción, PNG con transparencia
 *         (o JPEG de respaldo si el PNG supera el límite de tamaño)
 */
export async function processImageFile(file, kind = 'avatar') {
  if (!file) throw new Error('Selecciona una imagen.');
  if (!String(file.type || '').startsWith('image/')) {
    throw new Error('El archivo debe ser una imagen (PNG, JPG, WEBP o GIF).');
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error('La imagen no puede superar 15 MB.');
  }

  const source = await readFileAsDataUrl(file);
  const img = await loadImage(source);
  if (!img.naturalWidth || !img.naturalHeight) {
    throw new Error('La imagen seleccionada no es válida.');
  }

  if (kind === 'avatar') {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Tu navegador no permite procesar imágenes.');
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

    let out = canvas.toDataURL('image/jpeg', 0.88);
    let quality = 0.82;
    while (out.length > MAX_DATA_URL_LENGTH && quality >= 0.5) {
      out = canvas.toDataURL('image/jpeg', quality);
      quality -= 0.1;
    }
    if (!out.startsWith('data:image/jpeg;base64,')) {
      throw new Error('No se pudo optimizar la foto de perfil.');
    }
    return out;
  }

  // Logotipo: conservar transparencia en PNG mientras respete el límite.
  let maxDim = 512;
  for (let attempt = 0; attempt < 7; attempt += 1) {
    const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * ratio));
    const height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Tu navegador no permite procesar imágenes.');
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    const out = canvas.toDataURL('image/png');
    if (out.startsWith('data:image/png;base64,') && out.length <= MAX_DATA_URL_LENGTH) {
      return out;
    }
    maxDim = Math.floor(maxDim * 0.72);
    if (maxDim < 64) break;
  }

  // Respaldo JPEG (fondo blanco) para fotografías de logo muy pesadas.
  const ratio = Math.min(1, 384 / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * ratio));
  const height = Math.max(1, Math.round(img.naturalHeight * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Tu navegador no permite procesar imágenes.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.9;
  let out = canvas.toDataURL('image/jpeg', quality);
  while (out.length > MAX_DATA_URL_LENGTH && quality > 0.4) {
    quality -= 0.1;
    out = canvas.toDataURL('image/jpeg', quality);
  }
  if (out.length > MAX_DATA_URL_LENGTH) {
    throw new Error('La imagen es demasiado pesada. Prueba con una más pequeña.');
  }
  return out;
}
