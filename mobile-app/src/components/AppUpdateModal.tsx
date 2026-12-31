import { useEffect, useState } from 'react';
import { ArrowDownToLine, CheckCircle2, RefreshCw, Rocket, X } from 'lucide-react';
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

/** 对齐 Stitch v2 21 · #04 应用更新弹窗 */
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
      className="fixed inset-0 z-[90] bg-[#1E293B]/35 backdrop-blur-[2px] flex items-center justify-center p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-3xl bg-white border border-[#E8ECF2] shadow-2xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-[#FEF7DC] text-[#A56A07] flex items-center justify-center shrink-0">
              <Rocket className="w-5 h-5 stroke-[2.2]" />
            </span>
            <div>
              <div className="text-[16px] font-bold text-[#1E293B] leading-tight">
                {hasNewVersion ? '发现新版本' : '应用更新'}
              </div>
              <div className="text-[11px] text-[#5B677B] tabular-nums mt-0.5">
                {hasNewVersion && remote
                  ? `v${remote.versionName}${remote.sizeBytes ? ` · ${formatBytes(remote.sizeBytes)}` : ''}`
                  : localInfo
                    ? `当前 v${localInfo.versionName} (build ${localInfo.versionCode})`
                    : 'Web 自动同步最新版'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#F1F4F9] hover:bg-[#E2E8F0] flex items-center justify-center text-[#5B677B]"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl bg-[#F8F9FB] border border-[#E8ECF2] p-4 text-xs space-y-1.5">
          {checking ? (
            <div className="flex items-center justify-center gap-2 py-3 text-[#5B677B]">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>正在检查最新版本…</span>
            </div>
          ) : error ? (
            <div className="text-[#D83D3D] py-1">{error}</div>
          ) : !remote?.available ? (
            <div className="text-[#5B677B] py-1 space-y-1">
              <div className="font-bold text-[#1E293B]">前端已自动保持最新</div>
              <div>{remote?.notes || '当前暂无可直连下载的新版 APK 安装包。'}</div>
            </div>
          ) : hasNewVersion ? (
            <div className="text-[#5B677B] leading-relaxed whitespace-pre-wrap">
              {remote.notes || '包含新图标、习惯更名与最新交互体验优化。'}
            </div>
          ) : (
            <div className="flex items-center gap-2 py-1 text-[#0C875E] font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>已是最新版本（build {localInfo?.versionCode || remote.versionCode}）</span>
            </div>
          )}
        </div>

        {downloading && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#5B677B] tabular-nums">
              <span>正在下载安装包…</span>
              <span>{progress}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#F1F4F9] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#F5C431] transition-all"
                style={{ width: `${Math.max(4, progress)}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={checking || downloading}
            onClick={hasNewVersion ? onClose : runCheck}
            className="flex-1 py-2.5 rounded-full bg-[#F1F4F9] hover:bg-[#E2E8F0] text-[#1E293B] text-xs font-bold inline-flex items-center justify-center gap-1 disabled:opacity-50"
          >
            {!hasNewVersion && <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />}
            {hasNewVersion ? '稍后' : '重新检查'}
          </button>
          {hasNewVersion && (
            <button
              type="button"
              disabled={downloading}
              onClick={handleInstall}
              className="flex-1 py-2.5 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-xs font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition disabled:opacity-60"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              {downloading ? `下载中 ${progress}%` : '立即更新'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
