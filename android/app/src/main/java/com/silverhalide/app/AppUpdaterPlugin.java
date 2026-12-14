package com.silverhalide.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;
import androidx.lifecycle.Lifecycle;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.Closeable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * 应用内更新：下载 Release 里的 APK → sha256 校验 → 装前预检（包名 / 签名证书 / 版本号）
 * → 「安装未知应用」授权 → 系统安装器。
 *
 * 与前端 {@code src/lib/update/androidBridge.ts} 的约定：
 * <ul>
 *   <li>{@code download({url, sha256, fileName})}：进度走 {@code progress} 事件；成功 resolve {@code {ok:true}}；
 *       失败 reject(message, kind)，kind 取 network / hash / disk / unknown / cancelled</li>
 *   <li>{@code install()}：预检不过 reject(message, "precheck")；应用不在前台时挂起到用户回来；
 *       未授权先跳系统设置，用户返回后继续；拉起系统安装器后 resolve {@code {started:true}}</li>
 *   <li>{@code cancel()}：叫停仍在进行的下载或安装准备</li>
 *   <li>{@code openExternal({url})}：用系统浏览器打开 GitHub 发布页（Capacitor 默认也会把外链交给
 *       系统浏览器，这里是显式加固）</li>
 * </ul>
 *
 * 线程：插件方法都跑在 Bridge 的单线程 Handler 上。下载可能持续几分钟，放到自己的线程里；
 * 需要界面的步骤（跳设置、拉起安装器、打开浏览器）回到主线程，并且只在应用处于前台时做
 * （Android 10 起后台启动界面会被系统拦下）。
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final String TAG = "AppUpdater";

    /** 缓存里的更新目录：只放 APK，系统可随时清理 */
    private static final String UPDATE_DIR = "update";

    private static final int CONNECT_TIMEOUT_MS = 15_000;

    /** 读空闲看门狗：比前端的 30 秒无进度略长，给前端发来的 cancel 留出送达时间 */
    private static final int READ_TIMEOUT_MS = 35_000;

    /** 进度回推阈值：百分比变化、累计 512KB、或距上次回推满 10 秒（慢速链路下也持续重置前端计时） */
    private static final long PROGRESS_MIN_BYTES = 512L * 1024;
    private static final long PROGRESS_HEARTBEAT_MS = 10_000;

    private static final int MAX_FILE_NAME_LENGTH = 120;
    private static final String APK_EXTENSION = ".apk";
    private static final String USER_CONTENT_DOMAIN = ".githubusercontent.com";

    private static final String DISK_MESSAGE = "写入安装包失败，请检查存储空间。";
    private static final String SETTINGS_FAILED_MESSAGE =
        "无法打开系统设置，请手动前往设置允许「安装未知应用」后重试。";
    private static final String BROWSER_FAILED_MESSAGE = "无法打开系统浏览器，请手动前往发布页下载。";

    private final Object lock = new Object();

    /** 当前下载任务；新的下载会取代并取消旧的 */
    private DownloadTask currentDownload;

    /** 最近一次校验通过、等待安装的 APK */
    private File readyApk;

    /** 正在等用户从系统设置返回的 install 调用，以及它发起时的取消代号 */
    private PluginCall pendingInstallCall;
    private int pendingInstallGeneration;

    /** 应用不在前台、正在等用户回来的 install 调用，以及它发起时的取消代号 */
    private PluginCall pendingForegroundCall;
    private int pendingForegroundGeneration;

    /** 每次 cancel 递增：之后才走到「跳设置 / 拉起安装器」的 install 调用一律作废 */
    private int installGeneration;

    /** 一次下载：cancelled 与 connection 由别的线程写、自己的线程读 */
    private static final class DownloadTask {
        volatile boolean cancelled;
        volatile HttpURLConnection connection;

        /** 取消：置标记并断开连接，让阻塞中的读尽快返回（不中断线程） */
        void abort() {
            cancelled = true;
            HttpURLConnection active = connection;
            if (active != null) active.disconnect();
        }
    }

    /** 带失败类别的业务异常（类别原样交给前端） */
    private static final class UpdateFailure extends Exception {
        final String kind;

        UpdateFailure(String kind, String message) {
            super(message);
            this.kind = kind;
        }

        UpdateFailure(String kind, String message, Throwable cause) {
            super(message, cause);
            this.kind = kind;
        }
    }

    /** 下载被取消（前端超时、关闭或发起了新的下载） */
    private static final class Cancelled extends Exception {}

    @Override
    public void load() {
        // 每次启动清空缓存里的旧安装包（草案 §3.3）；放后台线程，不在主线程做文件 IO
        execute(this::clearUpdateDir);
    }

    // ------------------------------------------------------------------ 插件方法

    @PluginMethod
    public void download(PluginCall call) {
        String rawUrl = call.getString("url");
        String url = rawUrl == null ? null : rawUrl.trim();
        String sha256 = normalizeSha256(call.getString("sha256"));
        String fileName = sanitizeFileName(call.getString("fileName"));
        if (!isAllowedDownloadUrl(url) || sha256 == null || fileName == null) {
            // 参数不合法重试也不会成功，不给可重试类别
            call.reject("更新参数不合法，请打开发布页手动下载。", "unknown");
            return;
        }

        DownloadTask task = new DownloadTask();
        DownloadTask previous;
        synchronized (lock) {
            previous = currentDownload;
            currentDownload = task;
            readyApk = null;
        }
        if (previous != null) previous.abort();

        final String downloadUrl = url;
        final String expectedSha256 = sha256;
        final String targetName = fileName;
        new Thread(() -> runDownload(call, task, downloadUrl, expectedSha256, targetName), "app-updater-download").start();
    }

    @PluginMethod
    public void install(PluginCall call) {
        final int generation;
        File apk;
        boolean busy;
        synchronized (lock) {
            busy = pendingInstallCall != null || pendingForegroundCall != null;
            generation = installGeneration;
            apk = readyApk;
        }
        if (busy) {
            call.reject("安装已在进行中，请稍候。", "unknown");
            return;
        }
        if (apk == null || !apk.isFile()) {
            call.reject("没有可安装的更新包，请关闭后重新下载。", "precheck");
            return;
        }

        // 预检要解析整个 APK，留在插件线程上做（不是主线程，不会卡界面）
        String problem = precheck(apk);
        if (problem != null) {
            call.reject(problem, "precheck");
            return;
        }

        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.reject(SETTINGS_FAILED_MESSAGE, "permission");
            return;
        }
        final int callGeneration = generation;
        activity.runOnUiThread(() -> continueInstall(call, callGeneration, false));
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        DownloadTask download;
        PluginCall pendingSettings;
        PluginCall pendingForeground;
        synchronized (lock) {
            installGeneration += 1;
            download = currentDownload;
            pendingSettings = pendingInstallCall;
            pendingInstallCall = null;
            pendingForeground = pendingForegroundCall;
            pendingForegroundCall = null;
        }
        if (download != null) download.abort();
        // 等待授权或等待回到前台期间被取消：拒绝挂起的调用，之后的回调发现已不是同一个调用就不再继续
        if (pendingSettings != null) pendingSettings.reject("安装已取消", "cancelled");
        if (pendingForeground != null) pendingForeground.reject("安装已取消", "cancelled");
        JSObject result = new JSObject();
        result.put("cancelled", download != null || pendingSettings != null || pendingForeground != null);
        call.resolve(result);
    }

    @PluginMethod
    public void openExternal(PluginCall call) {
        String rawUrl = call.getString("url");
        String url = rawUrl == null ? null : rawUrl.trim();
        if (!isAllowedExternalUrl(url)) {
            call.reject("不支持的链接。", "unknown");
            return;
        }
        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.reject(BROWSER_FAILED_MESSAGE, "unknown");
            return;
        }
        Uri uri = Uri.parse(url);
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(new Intent(Intent.ACTION_VIEW, uri));
                JSObject result = new JSObject();
                result.put("opened", true);
                call.resolve(result);
            } catch (Exception e) {
                Log.e(TAG, "打开系统浏览器失败", e);
                call.reject(BROWSER_FAILED_MESSAGE, "unknown");
            }
        });
    }

    // ------------------------------------------------------------------ 下载

    private void runDownload(
        PluginCall call,
        DownloadTask task,
        String url,
        String expectedSha256,
        String fileName
    ) {
        File dir = updateDir();
        // 临时文件名带任务唯一后缀：被取代的旧任务清理自己的临时文件时，不会误删新任务的
        File part = new File(dir, fileName + "." + System.nanoTime() + ".part");
        File target = new File(dir, fileName);
        HttpURLConnection connection = null;
        OutputStream out = null;
        InputStream input = null;
        try {
            clearUpdateDir();
            if (!dir.isDirectory() && !dir.mkdirs()) {
                throw new UpdateFailure("disk", "无法创建更新目录，请检查存储空间。");
            }

            MessageDigest digest = MessageDigest.getInstance("SHA-256");

            connection = (HttpURLConnection) new URL(url).openConnection();
            task.connection = connection;
            connection.setInstanceFollowRedirects(true);
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setRequestProperty("User-Agent", "Silverhalide-Updater/" + appVersionName());
            // 不要压缩：进度与完整性都按 Content-Length 算
            connection.setRequestProperty("Accept-Encoding", "identity");
            int status = connection.getResponseCode();
            if (status != HttpURLConnection.HTTP_OK) {
                throw new UpdateFailure("network", "更新包下载失败（服务器返回 " + status + "）。");
            }
            long total = connection.getContentLength();

            try {
                out = new FileOutputStream(part);
            } catch (IOException e) {
                throw new UpdateFailure("disk", DISK_MESSAGE, e);
            }

            long received = 0;
            input = connection.getInputStream();
            byte[] buffer = new byte[64 * 1024];
            int lastPercent = -1;
            long lastNotifyBytes = 0;
            long lastNotifyAt = System.currentTimeMillis();
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (task.cancelled) throw new Cancelled();
                try {
                    out.write(buffer, 0, read);
                } catch (IOException e) {
                    throw new UpdateFailure("disk", DISK_MESSAGE, e);
                }
                digest.update(buffer, 0, read);
                received += read;

                long now = System.currentTimeMillis();
                int percent = total > 0 ? (int) Math.min(100, received * 100 / total) : 0;
                if (
                    percent != lastPercent ||
                    received - lastNotifyBytes >= PROGRESS_MIN_BYTES ||
                    now - lastNotifyAt >= PROGRESS_HEARTBEAT_MS
                ) {
                    lastPercent = percent;
                    lastNotifyBytes = received;
                    lastNotifyAt = now;
                    notifyProgress(percent);
                }
            }
            // 落盘失败（磁盘写满）常在最后才暴露，必须按磁盘错误归类，不能落到网络错误分支
            try {
                out.flush();
                out.close();
                out = null;
            } catch (IOException e) {
                throw new UpdateFailure("disk", DISK_MESSAGE, e);
            }

            if (task.cancelled) throw new Cancelled();
            if (total > 0 && received != total) {
                throw new UpdateFailure("network", "更新包下载不完整，请检查网络后重试。");
            }
            if (!toHex(digest.digest()).equals(expectedSha256)) {
                throw new UpdateFailure("hash", "安装包校验失败，文件可能已损坏。");
            }
            if (!part.renameTo(target)) {
                // 临时文件被新任务的清理删掉了：这是被取代，不是磁盘问题
                if (isSuperseded(task)) throw new Cancelled();
                throw new UpdateFailure("disk", DISK_MESSAGE);
            }

            boolean superseded;
            boolean keepTarget;
            synchronized (lock) {
                // 校验通过到改名之间才到的取消：不再交给安装
                superseded = currentDownload != task || task.cancelled;
                // 新任务已经完成并登记了同名包时，磁盘上的是新任务的包，不能删
                keepTarget = superseded && currentDownload == null;
                if (!superseded) {
                    currentDownload = null;
                    readyApk = target;
                }
            }
            if (superseded) {
                if (!keepTarget) deleteQuietly(target);
                call.reject("下载已取消", "cancelled");
                return;
            }
            notifyProgress(100);
            JSObject result = new JSObject();
            result.put("ok", true);
            call.resolve(result);
        } catch (Cancelled e) {
            deleteQuietly(part);
            call.reject("下载已取消", "cancelled");
        } catch (UpdateFailure e) {
            deleteQuietly(part);
            call.reject(e.getMessage(), e.kind);
        } catch (IOException e) {
            // 读输入流失败（断网、超时、连接被重置）；如果是取消时主动断开的连接，按取消算
            deleteQuietly(part);
            if (task.cancelled) call.reject("下载已取消", "cancelled");
            else call.reject("网络连接失败，更新包下载未完成。", "network");
        } catch (Exception e) {
            deleteQuietly(part);
            Log.e(TAG, "下载更新包失败", e);
            call.reject("更新失败，请打开发布页手动下载安装。", "unknown");
        } finally {
            closeQuietly(out);
            closeQuietly(input);
            if (connection != null) connection.disconnect();
        }
    }

    private boolean isSuperseded(DownloadTask task) {
        synchronized (lock) {
            return task.cancelled || currentDownload != task;
        }
    }

    private void notifyProgress(int percent) {
        JSObject data = new JSObject();
        data.put("percent", percent);
        // 监听表不是线程安全的：回到 Bridge 的插件线程再通知，与 addListener / removeListener 串行
        execute(() -> notifyListeners("progress", data));
    }

    // ------------------------------------------------------------------ 安装

    /** 装前预检：返回人话原因；通过返回 null */
    @SuppressWarnings("deprecation")
    private String precheck(File apk) {
        try {
            Context context = getContext();
            PackageManager pm = context.getPackageManager();
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
            PackageInfo installed = pm.getPackageInfo(context.getPackageName(), flags);
            PackageInfo archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
            if (archive == null) {
                return "下载的安装包无法解析，请打开发布页手动下载。";
            }
            if (!context.getPackageName().equals(archive.packageName)) {
                return "下载的安装包不是 Silverhalide，无法安装。";
            }
            if (versionCode(archive) <= versionCode(installed)) {
                return "下载的安装包版本不比当前版本新，已取消安装。";
            }
            Set<String> installedSigners = signerDigests(installed);
            if (installedSigners.isEmpty() || !installedSigners.equals(signerDigests(archive))) {
                return "安装包签名与当前应用不一致，无法覆盖安装，请手动下载。";
            }
            return null;
        } catch (Exception e) {
            Log.e(TAG, "装前预检失败", e);
            return "无法检查安装包，请打开发布页手动下载。";
        }
    }

    /**
     * 继续安装流程（主线程）：跳「安装未知应用」设置或拉起系统安装器。
     * 应用不在前台时挂起，等用户回来（{@link #handleOnResume()}）再继续 —— 后台启动界面会被系统拦下。
     *
     * @param resumed 由 onResume 调用时为 true：应用此刻正在回到前台，不必再判生命周期状态
     */
    private void continueInstall(PluginCall call, int generation, boolean resumed) {
        AppCompatActivity activity = getActivity();
        if (activity == null) {
            call.reject("无法启动系统安装器，请打开发布页手动安装。", "installer");
            return;
        }
        boolean foreground = resumed ||
            activity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
        if (!foreground) {
            boolean cancelled;
            synchronized (lock) {
                cancelled = installGeneration != generation;
                if (!cancelled) {
                    pendingForegroundCall = call;
                    pendingForegroundGeneration = generation;
                }
            }
            if (cancelled) call.reject("安装已取消", "cancelled");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !canRequestPackageInstalls()) {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            boolean cancelled = false;
            Exception failure = null;
            // 登记与拉起必须在同一把锁里：否则 cancel 可能正好插在中间，
            // 设置页照样弹出，而调用已经被释放
            synchronized (lock) {
                if (installGeneration != generation) {
                    cancelled = true;
                } else {
                    pendingInstallCall = call;
                    pendingInstallGeneration = generation;
                    try {
                        // ActivityResultLauncher 只能在主线程上 launch（这里就是）
                        startActivityForResult(call, intent, "installPermissionCallback");
                    } catch (Exception e) {
                        pendingInstallCall = null;
                        failure = e;
                    }
                }
            }
            if (cancelled) {
                call.reject("安装已取消", "cancelled");
            } else if (failure != null) {
                Log.e(TAG, "打开未知来源设置失败", failure);
                // 用户可能已手动开好权限再回来，所以给可重试的权限类别
                call.reject(SETTINGS_FAILED_MESSAGE, "permission");
            }
            return;
        }

        launchInstaller(call, generation);
    }

    /** 用户回到应用：继续之前因不在前台而挂起的安装 */
    @Override
    protected void handleOnResume() {
        PluginCall call;
        int generation;
        synchronized (lock) {
            call = pendingForegroundCall;
            generation = pendingForegroundGeneration;
            pendingForegroundCall = null;
        }
        if (call != null) continueInstall(call, generation, true);
    }

    /** 用户从「安装未知应用」设置页返回：已授权就继续拉起安装器，没授权就报可重试的权限失败 */
    @ActivityCallback
    private void installPermissionCallback(PluginCall call, ActivityResult result) {
        PluginCall pending;
        int generation;
        synchronized (lock) {
            pending = pendingInstallCall;
            generation = pendingInstallGeneration;
            pendingInstallCall = null;
        }
        // 等待期间已被取消（或进程重建后调用已失效）：不能再拉起安装器
        if (pending == null || call == null || pending != call) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !canRequestPackageInstalls()) {
            call.reject("未开启「安装未知应用」权限，无法安装更新。", "permission");
            return;
        }
        launchInstaller(call, generation);
    }

    private void launchInstaller(PluginCall call, int generation) {
        File apk;
        boolean cancelled;
        synchronized (lock) {
            cancelled = installGeneration != generation;
            apk = readyApk;
        }
        if (cancelled) {
            call.reject("安装已取消", "cancelled");
            return;
        }
        if (apk == null || !apk.isFile()) {
            call.reject("没有可安装的更新包，请关闭后重新下载。", "precheck");
            return;
        }
        try {
            Context context = getContext();
            // 复用清单里已有的 FileProvider（file_paths.xml 的 cache-path 覆盖整个缓存目录）
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(intent);
            JSObject result = new JSObject();
            result.put("started", true);
            call.resolve(result);
        } catch (Exception e) {
            Log.e(TAG, "拉起系统安装器失败", e);
            call.reject("无法启动系统安装器，请打开发布页手动安装。", "installer");
        }
    }

    private boolean canRequestPackageInstalls() {
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    // ------------------------------------------------------------------ 目录与版本

    private File updateDir() {
        return new File(getContext().getCacheDir(), UPDATE_DIR);
    }

    private void clearUpdateDir() {
        File[] files = updateDir().listFiles();
        if (files == null) return;
        for (File file : files) deleteQuietly(file);
    }

    private static void deleteQuietly(File file) {
        if (file != null && file.exists() && !file.delete()) {
            Log.w(TAG, "无法删除 " + file.getName());
        }
    }

    private static void closeQuietly(Closeable stream) {
        if (stream == null) return;
        try {
            stream.close();
        } catch (IOException ignored) {
            // 关闭失败不影响已经做出的判定
        }
    }

    @SuppressWarnings("deprecation")
    private String appVersionName() {
        try {
            Context context = getContext();
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "unknown";
        }
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
    }

    /** 签名证书的 SHA-256 指纹集合：安装包与本机应用必须完全一致才允许覆盖安装 */
    @SuppressWarnings("deprecation")
    private static Set<String> signerDigests(PackageInfo info) {
        Signature[] signatures = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            SigningInfo signingInfo = info.signingInfo;
            if (signingInfo != null) signatures = signingInfo.getApkContentsSigners();
        } else {
            signatures = info.signatures;
        }
        Set<String> digests = new HashSet<>();
        if (signatures != null) {
            for (Signature signature : signatures) digests.add(sha256Hex(signature.toByteArray()));
        }
        return digests;
    }

    // ------------------------------------------------------------------ 纯函数（单测覆盖）

    /** 只取最后一段并剔除非法字符；必须是 .apk、不以点开头、长度不超过 120，非法返回 null */
    static String sanitizeFileName(String raw) {
        if (raw == null) return null;
        int slash = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
        String base = slash >= 0 ? raw.substring(slash + 1) : raw;
        String cleaned = base.replaceAll("[/\\\\:*?\"<>|\\r\\n\\t]", "_").trim();
        if (cleaned.isEmpty() || cleaned.length() > MAX_FILE_NAME_LENGTH) return null;
        if (cleaned.startsWith(".")) return null;
        if (!cleaned.toLowerCase(Locale.US).endsWith(APK_EXTENSION)) return null;
        return cleaned;
    }

    /** 下载地址白名单：https + github.com / www.github.com / *.githubusercontent.com */
    static boolean isAllowedDownloadUrl(String raw) {
        return isHttpsUrl(raw, true);
    }

    /** 外链白名单：https + github.com / www.github.com */
    static boolean isAllowedExternalUrl(String raw) {
        return isHttpsUrl(raw, false);
    }

    private static boolean isHttpsUrl(String raw, boolean allowUserContent) {
        if (raw == null) return false;
        URI uri;
        try {
            uri = new URI(raw.trim());
        } catch (URISyntaxException e) {
            return false;
        }
        if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
        // https://github.com@evil.com/ 这类带用户信息的地址不能当 GitHub
        if (uri.getUserInfo() != null) return false;
        String host = uri.getHost();
        if (host == null) return false;
        host = host.toLowerCase(Locale.US);
        if ("github.com".equals(host) || "www.github.com".equals(host)) return true;
        return allowUserContent && host.endsWith(USER_CONTENT_DOMAIN) && host.length() > USER_CONTENT_DOMAIN.length();
    }

    /** 接受带 sha256: 前缀的摘要并统一转小写；不是 64 位十六进制返回 null */
    static String normalizeSha256(String raw) {
        if (raw == null) return null;
        String text = raw.trim().toLowerCase(Locale.US);
        if (text.startsWith("sha256:")) text = text.substring("sha256:".length());
        return text.matches("[0-9a-f]{64}") ? text : null;
    }

    static String sha256Hex(byte[] data) {
        try {
            return toHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (Exception e) {
            throw new IllegalStateException("设备不支持 SHA-256", e);
        }
    }

    static String toHex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            builder.append(Character.forDigit((b >> 4) & 0x0f, 16));
            builder.append(Character.forDigit(b & 0x0f, 16));
        }
        return builder.toString();
    }
}
