import React, { useRef, useState } from 'react';
import { ImagePlus, Loader2, Trash2, Upload } from 'lucide-react';
import { Button } from './ui';
import { cn, initials } from '../lib/format';
import {
  AVATAR_PRESETS,
  COMPANY_LOGO_PRESETS,
  companyLogoPngDataUrl,
  processImageFile,
  resolveAvatarUrl,
  resolveCompanyLogo,
  resolveImageValue,
} from '../lib/images';

/* ═══════════════════════════ AVATAR DE USUARIO ═══════════════════════════ */

export function UserAvatar({ user, size = 32, className, style }) {
  const name = user?.name || user?.email || '';
  const src = resolveAvatarUrl(user);
  return (
    <span
      className={cn('avatar', src && 'has-image', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.36)),
        ...style,
      }}
      title={name || undefined}
    >
      {src ? (
        <img
          src={src}
          alt={name ? `Foto de perfil de ${name}` : 'Foto de perfil'}
          loading="lazy"
        />
      ) : (
        initials(name || '?')
      )}
    </span>
  );
}

/* ═══════════════════════════ LOGO DE EMPRESA ═══════════════════════════ */

export function CompanyLogo({ company, size = 30, className, style }) {
  const src = resolveCompanyLogo(company);
  const label = initials(company?.nombreComercial || company?.razonSocial || '?');
  return (
    <span
      className={cn('company-dot', src && 'has-logo', className)}
      style={{
        width: size,
        height: size,
        borderRadius: Math.max(7, Math.round(size * 0.28)),
        background: src ? '#ffffff' : company?.color || '#0071e3',
        color: '#ffffff',
        fontSize: Math.max(10, Math.round(size * 0.34)),
        padding: src ? Math.max(2, Math.round(size * 0.06)) : 0,
        flexShrink: 0,
        ...style,
      }}
    >
      {src ? (
        <img
          src={src}
          alt={`Logotipo de ${company?.nombreComercial || company?.razonSocial || 'la empresa'}`}
          loading="lazy"
        />
      ) : (
        label
      )}
    </span>
  );
}

/* ═══════════════════════════ SELECTOR DE IMAGEN ═══════════════════════════ */

export default function ImagePicker({
  kind = 'avatar',
  value = {},
  onChange,
  disabled = false,
  fallback = '',
  title,
  description,
  className,
}) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [activePreset, setActivePreset] = useState('');

  const src = resolveImageValue(value, kind);
  const isAvatar = kind === 'avatar';
  const presets = isAvatar ? AVATAR_PRESETS : COMPANY_LOGO_PRESETS;
  const selectedPreset = activePreset || (
    isAvatar && typeof value?.url === 'string' && value.url.startsWith('preset:')
      ? value.url.slice(7)
      : ''
  );

  const emit = (next) => {
    onChange?.(next);
  };

  const pickFile = async (file) => {
    if (!file || disabled || busy) return;
    setError('');
    setBusy(true);
    try {
      const dataUrl = await processImageFile(file, isAvatar ? 'avatar' : 'logo');
      setActivePreset('');
      emit({ url: '', base64: dataUrl });
    } catch (err) {
      setError(err?.message || 'No se pudo procesar la imagen.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const pickPreset = async (preset) => {
    if (disabled || busy) return;
    setError('');
    setBusy(true);
    try {
      if (isAvatar) {
        setActivePreset(preset.id);
        emit({ url: `preset:${preset.id}`, base64: '' });
      } else {
        const dataUrl = await companyLogoPngDataUrl(preset.id);
        setActivePreset(preset.id);
        emit({ url: '', base64: dataUrl });
      }
    } catch (err) {
      setError(err?.message || 'No se pudo preparar la opción seleccionada.');
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (disabled || busy) return;
    setError('');
    setActivePreset('');
    emit({ url: '', base64: '' });
  };

  const onDrop = (e) => {
    e.preventDefault();
    if (disabled || busy) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) pickFile(file);
  };

  return (
    <div className={cn('image-picker', `image-picker-${kind}`, className)}>
      {title && <div className="image-picker-title">{title}</div>}
      <div className="image-picker-top">
        <div
          className={cn(
            'image-picker-preview',
            isAvatar ? 'is-avatar' : 'is-logo',
            disabled && 'is-disabled'
          )}
          onDragOver={(e) => {
            if (!disabled) e.preventDefault();
          }}
          onDrop={onDrop}
          aria-label={isAvatar ? 'Vista previa de foto de perfil' : 'Vista previa del logotipo'}
        >
          {busy ? (
            <Loader2 size={22} className="spin" />
          ) : src ? (
            <img src={src} alt={isAvatar ? 'Foto de perfil' : 'Logotipo de la empresa'} />
          ) : (
            <span>{fallback || <ImagePlus size={22} />}</span>
          )}
        </div>

        <div className="image-picker-actions">
          <div className="image-picker-buttons">
            <Button
              variant="secondary"
              size="sm"
              icon={Upload}
              onClick={() => inputRef.current?.click()}
              disabled={disabled || busy}
            >
              Subir desde dispositivo
            </Button>
            {src && (
              <Button
                variant="ghost"
                size="sm"
                icon={Trash2}
                onClick={remove}
                disabled={disabled || busy}
              >
                Quitar
              </Button>
            )}
          </div>
          {description && <p className="image-picker-desc">{description}</p>}
          <p className="image-picker-drop-hint">
            También puedes arrastrar y soltar una imagen aquí. Se optimiza automáticamente.
          </p>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) pickFile(file);
            }}
            disabled={disabled || busy}
          />
        </div>
      </div>

      {error && (
        <div className="image-picker-error" role="alert">
          {error}
        </div>
      )}

      <div className="image-picker-presets-label">
        {isAvatar
          ? 'O elige un avatar del sistema'
          : 'O elige un logotipo o icono del sistema'}
      </div>
      <div className="image-picker-presets">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={cn(
              'image-picker-preset',
              selectedPreset === preset.id && 'active'
            )}
            onClick={() => pickPreset(preset)}
            disabled={disabled || busy}
            title={preset.label}
            aria-label={preset.label}
            aria-pressed={selectedPreset === preset.id}
          >
            <img src={preset.preview} alt={preset.label} loading="lazy" />
            <span className="image-picker-preset-label">{preset.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
