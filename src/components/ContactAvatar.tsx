import React, { useEffect, useState } from 'react';

const AVATAR_TONES = [
  'bg-sky-600 text-white',
  'bg-emerald-600 text-white',
  'bg-amber-600 text-white',
  'bg-indigo-600 text-white',
  'bg-rose-600 text-white',
  'bg-teal-600 text-white',
];

export function getContactAvatarTone(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash);
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function getContactInitials(name: string): string {
  const clean = String(name || '').trim();
  if (!clean) return '??';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export interface ContactAvatarProps {
  id: string;
  name: string;
  avatarUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isSelected?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ContactAvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-[11px]',
  md: 'w-9 h-9 text-xs',
  lg: 'w-11 h-11 text-sm',
  xl: 'w-16 h-16 text-xl',
};

export const ContactAvatar: React.FC<ContactAvatarProps> = ({
  id,
  name,
  avatarUrl,
  size = 'md',
  isSelected = false,
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  // Reset error state whenever a new avatar URL arrives in real time
  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const cleanUrl = typeof avatarUrl === 'string' ? avatarUrl.trim() : '';
  const showImage =
    Boolean(cleanUrl) &&
    !imgFailed &&
    (cleanUrl.startsWith('/api/media/') ||
      cleanUrl.startsWith('https://') ||
      cleanUrl.startsWith('http://') ||
      cleanUrl.startsWith('data:image/'));

  const sizeClass = SIZE_CLASSES[size];
  const toneClass = isSelected ? 'bg-white/20 text-white' : getContactAvatarTone(id || name);

  return (
    <div
      className={`relative rounded-full font-semibold flex items-center justify-center flex-shrink-0 overflow-hidden select-none ${sizeClass} ${
        showImage ? 'bg-neutral-200 dark:bg-neutral-800' : toneClass
      } ${className}`}
      title={name}
    >
      {showImage ? (
        <img
          src={cleanUrl}
          alt={name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover object-center"
        />
      ) : (
        <span>{getContactInitials(name)}</span>
      )}
    </div>
  );
};
