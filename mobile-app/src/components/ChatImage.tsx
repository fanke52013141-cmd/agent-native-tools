import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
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
      data: encode(2560, file.size > 10 * 1024 * 1024 ? 0.82 : 0.9, 2400000),
      preview: encode(800, 0.78, 128000),
    };
  } finally {
    canvas.width = canvas.height = 0;
    photo.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

const src = (data: string) => 'data:image/jpeg;base64,' + data;

export function PhotoStack({ photos, remove, draft = false }: {
  photos: string[]; remove?: (index: number) => void; draft?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const gesture = useRef({x: 0, y: 0, moved: false});
  const current = index % photos.length;
  const change = (step: number) => setIndex((current + step + photos.length) % photos.length);
  const swipe = {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      gesture.current = {x: e.clientX, y: e.clientY, moved: false};
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      const dx = e.clientX - gesture.current.x;
      const dy = e.clientY - gesture.current.y;
      if (Math.abs(dx) > 20 && Math.abs(dx) > Math.abs(dy)) {
        gesture.current.moved = true;
        change(dx < 0 ? 1 : -1);
      }
    },
  };
  return <div className={draft ? 'relative pointer-events-auto z-20 ml-3 w-[76px] h-[54px]' : 'relative w-fit mb-2 mt-1'}>
    <button type="button" {...swipe} aria-label={'预览图片 ' + (current+1) + '/' + photos.length}
      onClick={e => { if (!gesture.current.moved || e.detail === 0) dialog.current?.showModal(); }}
      className={`relative block touch-pan-y ${draft ? 'size-[54px]' : 'size-[116px]'}`}>
      {photos.map((photo,i) => {
        const depth = (i - current + photos.length) % photos.length;
        return <img key={i} draggable={false} alt={depth ? '' : draft ? '待发送图片' : '图片缩略图'} src={src(photo)}
          className="absolute inset-0 size-full object-cover rounded-xl border-2 border-white shadow-sm transition-transform duration-200"
          style={{zIndex:photos.length-depth, transform: photos.length === 1 ? 'none' :
            'translate(' + depth*5 + 'px,' + -depth*2 + 'px) rotate(' + (depth*6-5) + 'deg)'}} />;
      })}
      {photos.length > 1 && <span className="absolute z-10 bottom-0 right-0 rounded-lg bg-black/60 text-white px-1 text-[10px]">{current+1}/{photos.length}</span>}
    </button>
    {remove && <button type="button" aria-label="移除图片" className="absolute z-20 -left-2 -top-2 rounded-full bg-slate-700 text-white size-5 leading-4 border border-white"
      onClick={() => { remove(current); setIndex(0); }}>×</button>}
    {createPortal(<dialog ref={dialog} aria-label="图片预览" className="fixed inset-0 m-0 w-screen max-w-none h-dvh max-h-none bg-black/95 text-white backdrop:bg-black"
      onClick={e => e.stopPropagation()} onKeyDown={e => {
        if (e.key === 'ArrowLeft') change(-1);
        if (e.key === 'ArrowRight') change(1);
      }}>
      <button type="button" aria-label="关闭图片预览" {...swipe} className="w-full h-full flex items-center justify-center touch-pan-y"
        onClick={e => { if (!gesture.current.moved || e.detail === 0) dialog.current?.close(); }}>
        <img draggable={false} alt="大图" src={src(photos[current])} className="max-w-full max-h-full object-contain" />
      </button>
      {photos.length > 1 && <div className="absolute bottom-[8%] inset-x-0 flex items-center justify-center gap-4">
        <button type="button" aria-label="上一张" className="size-10 bg-black/50 rounded-full" onClick={() => change(-1)}>‹</button>
        <span>{current+1} / {photos.length}</span>
        <button type="button" aria-label="下一张" className="size-10 bg-black/50 rounded-full" onClick={() => change(1)}>›</button>
      </div>}
    </dialog>,document.body)}
  </div>;
}

export function ChatPreview({ api, id, local }: {api: ApiClient; id: number; local?: string[]}) {
  const [photos, setPhotos] = useState<string[] | null>(local || null);
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    let deadline = 0;
    const clearExpired = () => { if (deadline && Date.now() >= deadline) setPhotos([]); };
    if (id > 1e12) {
      timer = window.setTimeout(() => setPhotos([]), 120000);
    } else {
      api.getPreview(id).then(res => {
        if (!active) return;
        if (!res.preview || res.ttl <= 0) { setPhotos([]); return; }
        deadline = Date.now() + res.ttl;
        setPhotos(res.previews || [res.preview]);
        timer = window.setTimeout(() => setPhotos([]), res.ttl);
      }).catch(() => { if (active) setPhotos([]); });
    }
    document.addEventListener('visibilitychange', clearExpired);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', clearExpired);
    };
  }, [api, id]);
  if (!photos) return <span className="block size-[116px] bg-white/30 animate-pulse rounded-xl" />;
  return photos.length ? <PhotoStack photos={photos} /> : <span role="img" aria-label="图片" className="mr-1">🖼️</span>;
}
