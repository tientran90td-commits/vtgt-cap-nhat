package com.caro.helper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** Nhận kết quả cài đặt từ Android: hiện hộp xác nhận "Cập nhật" cho người dùng, hoặc báo lỗi về trang. */
public class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1);
        Updater u = Updater.current;
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            try {
                Intent confirm = (Intent) intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) {
                    confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(confirm);
                    if (u != null) u.event("confirm", "");
                }
            } catch (Exception e) {
                if (u != null) u.event("err", "Không mở được hộp xác nhận cài đặt: " + e.getMessage());
            }
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            if (u != null) u.event("done", "");
        } else if (u != null) {
            String m = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            u.event("err", "Cài không được (mã " + status + (m == null ? "" : ": " + m) + ")");
        }
    }
}
