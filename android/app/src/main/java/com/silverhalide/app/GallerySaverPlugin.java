package com.silverhalide.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * 把导出成品直接写入系统相册（Pictures/Silverhalide），不再经分享面板中转。
 *
 * - Android 10（API 29）起走 MediaStore 插入，应用写自己的图片无需任何权限
 * - Android 9 及以下需要 WRITE_EXTERNAL_STORAGE 运行时权限，写入公共 Pictures 目录后通知媒体扫描
 */
@CapacitorPlugin(
    name = "GallerySaver",
    permissions = { @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }) }
)
public class GallerySaverPlugin extends Plugin {

    /** 相册内的子目录，便于用户在系统相册里找到成品 */
    private static final String ALBUM = "Silverhalide";

    @PluginMethod
    public void saveImage(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("缺少图片数据");
            return;
        }
        // Android 10 起无需存储权限；更低版本先申请（Bridge 会保留本次 call 供回调继续）
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storagePermissionCallback");
            return;
        }
        doSave(call);
    }

    @PermissionCallback
    private void storagePermissionCallback(PluginCall call) {
        if (getPermissionState("storage") != PermissionState.GRANTED) {
            call.reject("未授予存储权限，无法保存到相册", "PERMISSION_DENIED");
            return;
        }
        doSave(call);
    }

    /** 插件方法跑在 Bridge 的后台线程上，可直接做写盘 IO */
    private void doSave(PluginCall call) {
        String data = call.getString("data");
        String mime = call.getString("mime", "image/jpeg");
        String name = sanitizeName(call.getString("name", "silverhalide_" + System.currentTimeMillis() + ".jpg"));
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                writeWithMediaStore(bytes, name, mime);
            } else {
                writeLegacy(bytes, name, mime);
            }
            JSObject ret = new JSObject();
            ret.put("saved", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("保存到相册失败：" + e.getMessage(), e);
        }
    }

    /** Android 10+：先插入 IS_PENDING 占位条目，写完再发布，避免相册中出现半张图 */
    private void writeWithMediaStore(byte[] bytes, String name, String mime) throws IOException {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
        values.put(MediaStore.Images.Media.MIME_TYPE, mime);
        values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/" + ALBUM);
        values.put(MediaStore.Images.Media.IS_PENDING, 1);

        Uri target = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (target == null) throw new IOException("无法创建相册条目");
        try {
            OutputStream out = resolver.openOutputStream(target);
            if (out == null) throw new IOException("无法写入相册");
            try {
                out.write(bytes);
                out.flush();
            } finally {
                out.close();
            }
        } catch (IOException e) {
            // 写入失败时清掉占位条目，避免相册里留下 0 字节文件
            resolver.delete(target, null, null);
            throw e;
        }

        values.clear();
        values.put(MediaStore.Images.Media.IS_PENDING, 0);
        resolver.update(target, values, null, null);
    }

    /** Android 9 及以下：直接写公共 Pictures 目录，再通知媒体扫描让相册收录 */
    private void writeLegacy(byte[] bytes, String name, String mime) throws IOException {
        File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), ALBUM);
        if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建相册目录");
        File target = uniqueFile(dir, name);
        try {
            OutputStream out = new FileOutputStream(target);
            try {
                out.write(bytes);
                out.flush();
            } finally {
                out.close();
            }
        } catch (IOException e) {
            // 半截文件不留在相册目录
            target.delete();
            throw e;
        }
        MediaScannerConnection.scanFile(getContext(), new String[] { target.getAbsolutePath() }, new String[] { mime }, null);
    }

    /** 文件名只保留最后一段并剔除非法字符，避免任何路径注入 */
    private static String sanitizeName(String name) {
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        String base = slash >= 0 ? name.substring(slash + 1) : name;
        String cleaned = base.replaceAll("[:*?\"<>|]", "_").trim();
        return cleaned.isEmpty() ? "silverhalide_" + System.currentTimeMillis() + ".jpg" : cleaned;
    }

    /** 同名文件已存在时追加序号，避免覆盖之前导出的成品 */
    private static File uniqueFile(File dir, String name) {
        File file = new File(dir, name);
        if (!file.exists()) return file;
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int n = 2; ; n++) {
            File candidate = new File(dir, base + "_" + n + ext);
            if (!candidate.exists()) return candidate;
        }
    }
}
