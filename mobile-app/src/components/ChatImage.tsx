import { useEffect, useState } from 'react';
import type { ApiClient } from '../lib/api';

export type Picture = { data: string; preview: string };

export async function preparePicture(file: File): Promise<Picture> {
  if (!/^image\/(jpeg|png|webp|avif|heic|heif)$/i.test(file.type)) throw new Error('请选择照片或截图');
  const url = URL.createObjectURL(file);
  const photo = new Image();
  const canvas = document.createElement('canvas');
  try {
    photo.src = url;
    await photo.decode();
    const encode = (edge: number, quality: number, limit: number) => {
      for (let pass = 0; pass < 6; pass++) {
        const scale = Math.min(1, edge / Math.max(photo.naturalWidth, photo.naturalHeight));
        canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) break;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
        const encoded = canvas.toDataURL('image/jpeg', quality).split(',')[1];
        if (encoded && encoded.length <= limit) return encoded;
        edge = Math.floor(edge * 0.75);
        quality *= 0.91;
      }
      throw new Error('无法压缩，请裁剪后重新选择');
    };
    return {
      data: encode(2560, file.size > 10 * 1024 * 1024 ? 0.82 : 0.9, 4 * 1024 * 1024),
      preview: encode(192, 0.68, 24000),
    };
  } finally {
    canvas.width = canvas.height = 0;
    photo.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

export function ChatPreview({ api, id }: {api: ApiClient; id: number}) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (id > 1e12) return;
    let active = true;
    let timer: number | undefined;
    let deadline = 0;
    const clearExpired = () => { if (Date.now() >= deadline) setSrc(''); };
    api.getPreview(id).then(res => {
      if (!active || !res.preview || res.ttl <= 0) return;
      deadline = Date.now() + res.ttl;
      setSrc('data:image/jpeg;base64,' + res.preview);
      timer = window.setTimeout(() => setSrc(''), res.ttl);
    }).catch(() => undefined);
    document.addEventListener('visibilitychange', clearExpired);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', clearExpired);
    };
  }, [api, id]);
  return src ? <img className="rounded-xl max-h-36 max-w-full mb-1.5" src={src} alt="图片缩略图" />
    : <span role="img" aria-label="图片" className="mr-1">🖼️</span>;
}
