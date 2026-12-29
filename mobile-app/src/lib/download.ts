import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { ApiClient, TimeQuery } from './api';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/** 清理缓存目录里遗留的旧临时导出文件，防止长期占空间 */
async function cleanupOldCacheExports(): Promise<void> {
  try {
    const dir = await Filesystem.readdir({ path: '', directory: Directory.Cache });
    const xlsxFiles = dir.files
      .filter((f) => f.name.endsWith('.xlsx'))
      .sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    for (const stale of xlsxFiles.slice(4)) {
      await Filesystem.deleteFile({ path: stale.name, directory: Directory.Cache }).catch(() => undefined);
    }
  } catch {
    // 忽略目录读取异常
  }
}

async function saveBufferAsExcel(buffer: ArrayBuffer, filename: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    await cleanupOldCacheExports();
    const safeName = filename.replace(/[\\/:*?"<>|]/g, '_');
    const base64 = arrayBufferToBase64(buffer);
    const saved = await Filesystem.writeFile({
      path: safeName,
      data: base64,
      directory: Directory.Cache,
    });
    try {
      // 仅传 files 数组、移除 text 字段：彻底规避微信等国产 App 同时传 text+url 丢掉 Excel 附件的经典坑！
      await Share.share({
        title: safeName,
        files: [saved.uri],
        dialogTitle: '保存或打开 Excel 报表',
      });
      return `已准备好 ${safeName}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel/i.test(msg)) {
        return ''; // 用户主动取消分享，静默忽略绝不弹英文报错
      }
      throw err;
    }
  }

  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
  return `已下载 ${filename}`;
}

async function fetchExcelBuffer(api: ApiClient, url: string, fallbackName: string, onUnauthorized?: () => void) {
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${api.token}` },
  });
  if (resp.status === 401) {
    onUnauthorized?.();
    throw new Error('登录已过期，请重新登录');
  }
  if (!resp.ok) {
    throw new Error('导出失败，请稍后重试');
  }
  const headerName = resp.headers.get('X-Export-Filename');
  const filename = headerName ? decodeURIComponent(headerName) : fallbackName;
  const buffer = await resp.arrayBuffer();
  return { buffer, filename };
}

export async function downloadExcelFile(
  api: ApiClient,
  exportId: string,
  filename: string,
  onUnauthorized?: () => void,
): Promise<string> {
  const url = api.getExportDownloadUrl(exportId);
  const { buffer, filename: realName } = await fetchExcelBuffer(api, url, filename, onUnauthorized);
  return saveBufferAsExcel(buffer, realName);
}

export async function downloadDirectReportExcel(
  api: ApiClient,
  domain: string,
  tq: TimeQuery,
  fallbackLabel: string,
  onUnauthorized?: () => void,
): Promise<string> {
  const url = api.getDirectExportUrl(domain, tq);
  const { buffer, filename } = await fetchExcelBuffer(api, url, `AI随手记_${fallbackLabel}.xlsx`, onUnauthorized);
  return saveBufferAsExcel(buffer, filename);
}
