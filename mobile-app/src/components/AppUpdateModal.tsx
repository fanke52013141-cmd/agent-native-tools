import { useEffect, useState } from 'react';
import { ArrowDownToLine, CheckCircle2, RefreshCw, X } from 'lucide-react';
import {
  AppUpdater,
  fetchLatestAppVersion,
  getLocalAppInfo,
  isUpdaterSupported,
  LocalAppInfo,
  RemoteVersionInfo,
} from '../lib/appUpdater';

interface Props {
  open: boolean;
  apiBase: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function AppUpdateModal({ open, apiBase, onClose, onToast }: Props) {
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [localInfo, setLocalInfo] = useState<LocalAppInfo | null>(null);
  const [remote, setRemote] = useState<RemoteVersionInfo | null>(null);
  const [error, setError] = useState('');

  const nativeAndroid = isUpdaterSupported();

  const runCheck = async () => {
    setChecking(true);
    setError('');
    try {
      const [local, latest] = await Promise.all([
        getLocalAppInfo(),
        fetchLatestAppVersion(apiBase),
      ]);
      setLocalInfo(local);
      setRemote(latest);
    } catch (err) {
      setError(err instanceof Error ? err.message : '检查更新失败');
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setProgress(0);
    setDownloading(false);
    runCheck();
  }, [open, apiBase]);

  useEffect(() => {
    if (!open || !nativeAndroid) return;
    let handle: { remove: () => Promise<void> } | null = null;
    AppUpdater.addListener('downloadProgress', (ev) => {
      setProgress(ev.percent);
    })
      .then((h) => {
        handle = h;
      })
      .catch(() => undefined);
    return () => {
      handle?.remove().catch(() => undefined);
    };
  }, [open, nativeAndroid]);

  if (!open) return null;

  const hasNewVersion = Boolean(
    remote?.available &&
      remote.downloadUrl &&
      (!localInfo || remote.versionCode > localInfo.versionCode),
  );

  const handleInstall = async () => {
    if (!remote?.downloadUrl || downloading) return;
    if (!nativeAndroid) {
      window.open(remote.downloadUrl, '_blank', 'noopener,noreferrer');
      onToast('已打开安装包下载');
      return;
    }
    setDownloading(true);
    setProgress(0);
    try {
      const res = await AppUpdater.downloadAndInstall({
        url: remote.downloadUrl,
        fileName: `ai-life-agent-${remote.versionCode || 'latest'}.apk`,
      });
      if (res.status === 'permission_required') {
        onToast(res.message || '请先允许安装未知应用权限');
      } else {
        onToast(res.message || '正在拉起安装界面');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '下载安装失败');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#0f172a]/35 backdrop-blur-[2px] flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-white border border-[#e2e8f0] shadow-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-full bg-[#fff3bf] text-[#d97706] flex items-center justify-center">
              <ArrowDownToLine className="w-4 h-4 stroke-[2.2]" />
            </span>
            <div>
              <div className="text-base font-bold text-[#0f172a] leading-tight">应用更新</div>
              {localInfo && (
                <div className="text-[11px] text-[#64748b] tabular-nums">
                  当前 v{localInfo.versionName} (build {localInfo.versionCode})
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#f8fafc] flex items-center justify-center text-[#475569]"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-xl bg-[#f8fafc] border border-[#f1f5f9] p-3.5 text-xs space-y-1.5">
          {checking ? (
            <div className="flex items-center justify-center gap-2 py-3 text-[#64748b]">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>正在检查最新版本…</span>
            </div>
          ) : error ? (
            <div className="text-[#dc2626] py-2">{error}</div>
          ) : !remote?.available ? (
            <div className="text-[#64748b] py-1 space-y-1">
              <div className="font-medium text-[#0f172a]">前端已自动保持最新</div>
              <div>{remote?.notes || '当前暂无可直连下载的新版 APK 安装包。'}</div>
            </div>
          ) : hasNewVersion ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#0f172a] tabular-nums">
                  发现新版 v{remote.versionName} (build {remote.versionCode})
                </span>
                {remote.sizeBytes ? (
                  <span className="text-[11px] text-[#64748b] tabular-nums">{formatBytes(remote.sizeBytes)}</span>
                ) : null}
              </div>
              {remote.notes && (
                <div className="text-[#475569] leading-relaxed whitespace-pre-wrap">{remote.notes}</div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 py-1 text-[#059669] font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>已是最新版本（build {localInfo?.versionCode || remote.versionCode}）</span>
            </div>
          )}
        </div>

        {downloading && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[#475569] tabular-nums">
              <span>正在下载安装包…</span>
              <span>{progress}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#f1f5f9] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#ffd84d] transition-all"
                style={{ width: `${Math.max(4, progress)}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={checking || downloading}
            onClick={runCheck}
            className="px-4 py-2.5 rounded-full bg-[#f1f5f9] text-[#475569] text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            重新检查
          </button>
          {hasNewVersion && (
            <button
              type="button"
              disabled={downloading}
              onClick={handleInstall}
              className="flex-1 py-2.5 rounded-full bg-[#ffd84d] hover:bg-[#facc15] text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition disabled:opacity-60"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              {downloading ? `下载中 ${progress}%` : nativeAndroid ? '立即更新' : '下载 APK'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
