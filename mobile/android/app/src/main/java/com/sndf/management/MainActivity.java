package com.sndf.management;

import android.Manifest;
import android.content.ContentValues;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import android.util.Base64;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends BridgeActivity {

    private static final int REQUEST_NOTIFICATIONS = 4102;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestNotificationPermissionIfNeeded();
    }

    @Override
    public void onStart() {
        super.onStart();
        WebView webView = getBridge().getWebView();
        webView.addJavascriptInterface(new AndroidDownloadBridge(), "AndroidDownload");
        webView.addJavascriptInterface(new AndroidAlarmBridge(), "AndroidAlarm");
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33
                && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQUEST_NOTIFICATIONS
            );
        }
    }

    private class AndroidAlarmBridge {
        @JavascriptInterface
        public void startHourlyAlarm() {
            runOnUiThread(() -> {
                PointAlarmScheduler.scheduleNextAlarm(MainActivity.this);
                Toast.makeText(MainActivity.this,
                        "Hourly Alarm Scheduled", Toast.LENGTH_LONG).show();
            });
        }

        @JavascriptInterface
        public void stopHourlyAlarm() {
            runOnUiThread(() -> {
                PointAlarmScheduler.cancelAlarm(MainActivity.this);
                Toast.makeText(MainActivity.this,
                        "Alarm Cancelled", Toast.LENGTH_LONG).show();
            });
        }
    }

    private class AndroidDownloadBridge {
        @JavascriptInterface
        public void saveBase64(String base64, String filename, String mimeType) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String safeName = (filename == null || filename.trim().isEmpty())
                        ? "SNDF_document.pdf"
                        : filename.replaceAll("[\\\\/:*?\"<>|]", "_");
                String type = (mimeType == null || mimeType.isEmpty())
                        ? "application/octet-stream" : mimeType;

                OutputStream output;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, type);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                            Environment.DIRECTORY_DOWNLOADS + "/SNDF Management");
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                    Uri uri = getContentResolver().insert(
                            MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new Exception("Could not create download file");
                    output = getContentResolver().openOutputStream(uri);
                    if (output == null) throw new Exception("Could not open file");
                    output.write(data);
                    output.close();

                    ContentValues completed = new ContentValues();
                    completed.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    getContentResolver().update(uri, completed, null, null);
                } else {
                    File folder = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (folder == null) throw new Exception("Download folder unavailable");
                    if (!folder.exists() && !folder.mkdirs()) {
                        throw new Exception("Could not create download folder");
                    }
                    File file = new File(folder, safeName);
                    output = new FileOutputStream(file);
                    output.write(data);
                    output.close();
                }

                runOnUiThread(() -> Toast.makeText(MainActivity.this,
                        "File saved in Downloads", Toast.LENGTH_LONG).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this,
                        "Download failed: " + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }
    }
}
