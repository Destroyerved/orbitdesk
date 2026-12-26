package dev.orbitdesk.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

/**
 * The whole app: one window with the web app in it. The pages come from inside the app (see Pages),
 * so the code that encrypts a session is never downloaded from a server.
 */
public class MainActivity extends Activity {
    private static final int PICK_FILES = 1;

    private FrameLayout root;
    private WebView web;
    private View wholeScreen; // the remote screen, while it covers everything
    private boolean inSession;
    private WebChromeClient.CustomViewCallback leaveWholeScreen;
    private ValueCallback<Uri[]> filesPicked;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            keepClear(insets);
            return insets;
        });
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        openWeb(serverFrom(getIntent()));
    }

    @SuppressLint("SetJavaScriptEnabled") // the only pages it opens are the ones inside the app
    private void openWeb(String server) {
        try {
            web = new WebView(this);
        } catch (RuntimeException e) { // it is being updated, or turned off
            Toast.makeText(this, R.string.no_webview, Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        boolean debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debug);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false); // the remote screen is a video
        s.setTextZoom(Math.round(100 * getResources().getConfiguration().fontScale));
        web.setBackgroundColor(getColor(R.color.ground));
        web.addJavascriptInterface(new Phone(this), "phone");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Chrome());
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        web.loadUrl(Pages.START + (server == null ? "" : "?server=" + Uri.encode(server)));
    }

    /** Keeps the page out from under the status bar, the camera and the keyboard. */
    private void keepClear(WindowInsets insets) {
        root.setBackgroundColor(getColor(wholeScreen != null ? android.R.color.black : inSession ? R.color.session : R.color.ground));
        if (Build.VERSION.SDK_INT < 30) {
            root.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return;
        }
        int kinds = WindowInsets.Type.ime();
        if (wholeScreen == null) kinds |= WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout();
        Insets i = insets.getInsets(kinds);
        root.setPadding(i.left, i.top, i.right, i.bottom);
    }

    /** Remote screens and shells are always dark, so the phone's status and navigation bars are too. */
    @SuppressWarnings("deprecation")
    void colorBars(boolean session) {
        inSession = session;
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        boolean darkIcons = !session && !night;
        if (Build.VERSION.SDK_INT >= 30) {
            int both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) bars.setSystemBarsAppearance(darkIcons ? both : 0, both);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(darkIcons
                    ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
        }
        root.requestApplyInsets();
    }

    /** Day turned to night, or back. The activity stays, as starting it again would end the session. */
    @Override
    public void onConfigurationChanged(Configuration now) {
        getTheme().rebase();
        super.onConfigurationChanged(now);
        if (web != null) web.setBackgroundColor(getColor(R.color.ground));
        colorBars(inSession);
    }

    /** orbitdesk://connect?server=https://… */
    private static String serverFrom(Intent intent) {
        Uri link = intent == null ? null : intent.getData();
        return link == null || !"orbitdesk".equals(link.getScheme()) ? null : link.getQueryParameter("server");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String server = serverFrom(intent);
        if (server != null) web.evaluateJavascript("window.offerServer?.(" + JSONObject.quote(server) + ")", null);
    }

    /** Back closes what is open. With nothing open the app goes to the background, still connected. */
    private void goBack() {
        if (wholeScreen != null) {
            leaveWholeScreen.onCustomViewHidden();
            return;
        }
        web.evaluateJavascript("window.goBack?.() === true", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override
    @SuppressLint("GestureBackNavigation") // newer versions call goBack themselves, see onCreate
    @SuppressWarnings("deprecation")
    public void onBackPressed() { // up to Android 12
        goBack();
    }

    void openOutside(Uri link) {
        String scheme = String.valueOf(link.getScheme());
        if (!scheme.equals("https") && !scheme.equals("http") && !scheme.equals("mailto")) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, link).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_app_for_link, Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_FILES || filesPicked == null) return;
        Uri[] files = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                files = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < files.length; i++) files[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                files = new Uri[] {data.getData()};
            }
        }
        filesPicked.onReceiveValue(files);
        filesPicked = null;
    }

    @Override
    protected void onDestroy() {
        root.removeAllViews();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    private class Pages extends AppPages {
        Pages() {
            super(getAssets());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (isOurs(request.getUrl())) return false;
            openOutside(request.getUrl());
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return isOurs(request.getUrl()) ? serve(request.getUrl()) : null;
        }

        /** Android closed the page's process, usually for memory. Open it again instead of crashing. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (wholeScreen != null) leaveWholeScreen.onCustomViewHidden();
            root.removeView(view);
            view.destroy();
            openWeb(null);
            return true;
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> picked, FileChooserParams params) {
            if (filesPicked != null) filesPicked.onReceiveValue(null);
            filesPicked = picked;
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                startActivityForResult(pick, PICK_FILES);
            } catch (ActivityNotFoundException e) {
                filesPicked = null;
                return false;
            }
            return true;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            wholeScreen = view;
            leaveWholeScreen = callback;
            root.addView(view, new FrameLayout.LayoutParams(-1, -1));
            web.setVisibility(View.INVISIBLE);
            showBars(false);
        }

        @Override
        public void onHideCustomView() {
            root.removeView(wholeScreen);
            wholeScreen = null;
            leaveWholeScreen = null;
            web.setVisibility(View.VISIBLE);
            showBars(true);
        }

        @SuppressWarnings("deprecation")
        private void showBars(boolean show) {
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController bars = getWindow().getInsetsController();
                if (bars != null) {
                    bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    if (show) bars.show(WindowInsets.Type.systemBars());
                    else bars.hide(WindowInsets.Type.systemBars());
                }
            } else {
                getWindow().getDecorView().setSystemUiVisibility(show ? View.SYSTEM_UI_FLAG_VISIBLE
                        : View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            }
            root.requestApplyInsets();
        }
    }
}
