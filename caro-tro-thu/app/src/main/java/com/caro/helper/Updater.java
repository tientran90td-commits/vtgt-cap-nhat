package com.caro.helper;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * TỰ CẬP NHẬT TRONG APP: tải CaroTroThu.apk mới (link cố định trên GitHub) rồi nhờ Android cài đè.
 * Trang web gọi: AndroidUpdate.versionCode() / versionName() / canInstall() / start(url).
 * Tiến độ gửi về trang bằng window.__updEvt(loại, giá-trị): prog (số %), installing, err (chữ báo lỗi).
 * Chỉ sửa chức năng cập nhật thì chỉ cần sửa file này (+ UpdateReceiver.java, www/update.js).
 */
public class Updater {
    public interface Sink {
        void js(String code);
    }

    /** Đối tượng đang chạy, để UpdateReceiver báo kết quả về trang. */
    static volatile Updater current;

    private final Activity act;
    private final Sink sink;
    private volatile boolean busy = false;

    public Updater(Activity act, Sink sink) {
        this.act = act;
        this.sink = sink;
        current = this;
    }

    void event(String kind, String value) {
        sink.js("window.__updEvt && window.__updEvt(" + org.json.JSONObject.quote(kind) + "," + org.json.JSONObject.quote(value == null ? "" : value) + ")");
    }

    @JavascriptInterface
    public int versionCode() {
        try {
            return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    @JavascriptInterface
    public String versionName() {
        try {
            return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "";
        }
    }

    /** "ok" = được phép cài; "need_perm" = chưa cho phép "cài ứng dụng từ nguồn này" (đã mở màn hình cấp quyền). */
    @JavascriptInterface
    public String canInstall() {
        if (Build.VERSION.SDK_INT >= 26 && !act.getPackageManager().canRequestPackageInstalls()) {
            act.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        act.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.getPackageName())));
                    } catch (Exception e) { /* bỏ qua */ }
                }
            });
            return "need_perm";
        }
        return "ok";
    }

    @JavascriptInterface
    public void start(final String url) {
        if (busy) return;
        busy = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    File f = download(url);
                    event("installing", "");
                    install(f);
                } catch (Exception e) {
                    event("err", e.getMessage() == null ? e.toString() : e.getMessage());
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private File download(String url) throws Exception {
        if (url == null || !url.startsWith("https://")) throw new Exception("Địa chỉ tải không hợp lệ");
        File f = new File(act.getCacheDir(), "CaroTroThu-update.apk");
        if (f.exists()) f.delete();
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "CaroTroThu");
        int status = c.getResponseCode();
        if (status != 200) throw new Exception("Tải không được (mã " + status + ")");
        long total = c.getContentLengthLong();
        InputStream in = c.getInputStream();
        OutputStream out = new FileOutputStream(f);
        byte[] buf = new byte[65536];
        long got = 0;
        int last = -1;
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            got += n;
            if (total > 0) {
                int pct = (int) (got * 100 / total);
                if (pct != last) {
                    last = pct;
                    event("prog", String.valueOf(pct));
                }
            }
        }
        out.close();
        in.close();
        c.disconnect();
        if (f.length() < 1000000) throw new Exception("File tải về quá nhỏ (" + f.length() + " byte), có thể bị lỗi mạng");
        return f;
    }

    private void install(File f) throws Exception {
        PackageInstaller pi = act.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        int id = pi.createSession(sp);
        PackageInstaller.Session s = pi.openSession(id);
        try {
            OutputStream o = s.openWrite("CaroTroThu.apk", 0, f.length());
            InputStream in = new FileInputStream(f);
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
            in.close();
            s.fsync(o);
            o.close();
            Intent i = new Intent(act, UpdateReceiver.class);
            i.setAction("com.caro.helper.UPDATE_RESULT");
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent pend = PendingIntent.getBroadcast(act, id, i, flags);
            s.commit(pend.getIntentSender());
        } finally {
            s.close();
        }
    }
}
