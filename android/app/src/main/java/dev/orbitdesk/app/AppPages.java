package dev.orbitdesk.app;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceResponse;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Map;

/**
 * Serves the web app from inside the APK. It gets an https address, because browsers only allow
 * encryption (Web Crypto) on secure pages. Google keeps this host name for exactly this use, so
 * nobody can put a site there.
 */
class AppPages extends WebViewClient {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/index.html";

    private static final Map<String, String> TYPES = Map.of(
            "html", "text/html", "js", "text/javascript", "mjs", "text/javascript", "css", "text/css",
            "svg", "image/svg+xml", "png", "image/png", "webp", "image/webp", "woff2", "font/woff2",
            "webmanifest", "application/manifest+json");
    private static final Map<String, String> HEADERS = Map.of(
            "Cache-Control", "no-cache",
            "X-Content-Type-Options", "nosniff",
            "Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
                    + "media-src 'self' blob:; connect-src 'self' https: wss: http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*; "
                    + "object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'");

    private final AssetManager assets;

    AppPages(AssetManager assets) {
        this.assets = assets;
    }

    static boolean isOurs(Uri address) {
        return "https".equals(address.getScheme()) && HOST.equals(address.getHost());
    }

    WebResourceResponse serve(Uri address) {
        String path = String.valueOf(address.getPath());
        String type = TYPES.get(path.substring(path.lastIndexOf('.') + 1));
        if (type != null && !path.contains("..")) {
            try {
                InputStream file = assets.open("www" + path);
                return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, 200, "OK", HEADERS, file);
            } catch (IOException e) {
                // There is no such file; say so below.
            }
        }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", HEADERS, new ByteArrayInputStream(new byte[0]));
    }
}
