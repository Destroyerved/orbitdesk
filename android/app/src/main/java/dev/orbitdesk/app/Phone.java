package dev.orbitdesk.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.HapticFeedbackConstants;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;

import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;
import java.util.concurrent.FutureTask;

/** What a web page can't do on a phone. The web app finds it as window.phone, see web/device.js. */
class Phone {
    private final MainActivity activity;
    private Uri saving;
    private OutputStream out;

    Phone(MainActivity activity) {
        this.activity = activity;
    }

    /** The app's version, such as 1.3.0. */
    @JavascriptInterface
    public String version() {
        try {
            return activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) { // this app is always there
            return "";
        }
    }

    /** A remote screen or shell is open. */
    @JavascriptInterface
    public void inSession(boolean on) {
        activity.runOnUiThread(() -> {
            if (on) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            if (!on) activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            activity.colorBars(on);
        });
    }

    /** Since Android 16, apps can't choose how a tablet shows them. */
    @JavascriptInterface
    public boolean canRotate() {
        return Build.VERSION.SDK_INT < 36 || activity.getResources().getConfiguration().smallestScreenWidthDp < 600;
    }

    /** Upright to sideways, or back, also on a phone that is locked to upright. It ends with the session. */
    @JavascriptInterface
    public void rotate() {
        activity.runOnUiThread(() -> {
            boolean upright = activity.getResources().getConfiguration().orientation == Configuration.ORIENTATION_PORTRAIT;
            activity.setRequestedOrientation(upright ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        });
    }

    /** A short buzz: a finger was held long enough, or the QR code was read. */
    @JavascriptInterface
    public void buzz() {
        activity.runOnUiThread(() -> activity.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.LONG_PRESS));
    }

    @JavascriptInterface
    public String readClipboard() {
        FutureTask<String> read = new FutureTask<>(() -> {
            ClipData clip = activity.getSystemService(ClipboardManager.class).getPrimaryClip();
            CharSequence text = clip == null || clip.getItemCount() == 0 ? null : clip.getItemAt(0).coerceToText(activity);
            return text == null ? "" : text.toString();
        });
        activity.runOnUiThread(read);
        try {
            return read.get();
        } catch (Exception e) {
            return "";
        }
    }

    @JavascriptInterface
    public void writeClipboard(String text) {
        activity.runOnUiThread(() -> activity.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("OrbitDesk", text)));
    }

    /** Starts a file in Downloads. Android picks another name if that one is taken. */
    @JavascriptInterface
    public synchronized boolean saveStart(String name) {
        saveEnd(false);
        int dot = name.lastIndexOf('.');
        String type = dot < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(dot + 1).toLowerCase(Locale.ROOT));
        ContentValues about = new ContentValues();
        about.put(MediaStore.Downloads.DISPLAY_NAME, name);
        about.put(MediaStore.Downloads.MIME_TYPE, type == null ? "application/octet-stream" : type);
        about.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        about.put(MediaStore.Downloads.IS_PENDING, 1); // other apps see it once it is whole
        try {
            ContentResolver files = activity.getContentResolver();
            saving = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, about);
            out = saving == null ? null : files.openOutputStream(saving);
        } catch (IOException | RuntimeException e) {
            out = null;
        }
        if (out == null) saveEnd(false);
        return out != null;
    }

    @JavascriptInterface
    public synchronized boolean saveMore(String base64) {
        if (out == null) return false;
        try {
            out.write(Base64.decode(base64, Base64.DEFAULT));
            return true;
        } catch (IOException | IllegalArgumentException e) { // the phone is full
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean saveEnd(boolean keep) {
        if (saving == null) return false;
        boolean whole = keep && out != null;
        try {
            if (out != null) out.close();
        } catch (IOException e) {
            whole = false;
        }
        if (whole) {
            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            activity.getContentResolver().update(saving, done, null, null);
        } else {
            activity.getContentResolver().delete(saving, null, null);
        }
        saving = null;
        out = null;
        return whole;
    }
}
