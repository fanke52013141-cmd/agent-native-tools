package com.ailife.agent.updater;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            JSObject ret = new JSObject();
            ret.put("versionCode", versionCode);
            ret.put("installedAt", info.lastUpdateTime);
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
            ret.put("packageName", ctx.getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("获取应用版本失败: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String downloadUrl = call.getString("url", "");
        String fileName = call.getString("fileName", "ai-life-agent.apk");
        if (downloadUrl == null || downloadUrl.trim().isEmpty()) {
            call.reject("缺少安装包下载地址");
            return;
        }

        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(permIntent);
            } catch (Exception ignored) {
            }
            JSObject ret = new JSObject();
            ret.put("status", "permission_required");
            ret.put("message", "请先允许「安装未知应用」权限，然后再次点击立即更新");
            call.resolve(ret);
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            InputStream in = null;
            FileOutputStream out = null;
            try {
                File updatesDir = new File(ctx.getCacheDir(), "updates");
                if (!updatesDir.exists()) {
                    updatesDir.mkdirs();
                }
                String safeName = fileName.replaceAll("[^a-zA-Z0-9._-]", "_");
                if (!safeName.toLowerCase().endsWith(".apk")) {
                    safeName = safeName + ".apk";
                }
                File apkFile = new File(updatesDir, safeName);
                if (apkFile.exists()) {
                    apkFile.delete();
                }

                // 处理 302 跳转（GitHub Releases 直链会跳转到 CDN）
                String currentUrl = downloadUrl;
                for (int i = 0; i < 6; i++) {
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(60000);
                    conn.setRequestProperty("User-Agent", "AI-Life-Agent-Updater");
                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307
                        || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) {
                            throw new RuntimeException("下载重定向地址为空");
                        }
                        currentUrl = loc;
                        continue;
                    }
                    break;
                }

                if (conn == null) {
                    throw new RuntimeException("无法建立下载连接");
                }
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new RuntimeException("下载失败 HTTP " + code);
                }

                long total = conn.getContentLengthLong();
                long received = 0;
                int lastPercent = -1;

                in = conn.getInputStream();
                out = new FileOutputStream(apkFile);
                byte[] buffer = new byte[16384];
                int len;
                while ((len = in.read(buffer)) != -1) {
                    out.write(buffer, 0, len);
                    received += len;
                    if (total > 0) {
                        int percent = (int) Math.min(100, (received * 100L) / total);
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject ev = new JSObject();
                            ev.put("percent", percent);
                            ev.put("receivedBytes", received);
                            ev.put("totalBytes", total);
                            notifyListeners("downloadProgress", ev);
                        }
                    }
                }
                out.flush();

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                ctx.startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("status", "installing");
                ret.put("message", "下载完成，正在拉起系统安装界面");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("下载安装失败: " + e.getMessage(), e);
            } finally {
                try { if (out != null) out.close(); } catch (Exception ignored) {}
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                if (conn != null) conn.disconnect();
            }
        });
    }
}
