package com.yuauxuan.tv;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Android TV shell for the same single-file web player used on desktop and iOS.
 *
 * The player HTML is served from a private HTTPS origin so localStorage and
 * WebCrypto work inside System WebView. Media3 handles supported streams below
 * a transparent WebView control layer, with hls.js/MSE retained as fallback.
 */
public class LocalActivity extends Activity {
    private static final String ENTRY_HOST = "appassets.androidplatform.net";
    private static final String ENTRY_URL = "https://" + ENTRY_HOST + "/index.html";
    private static final int REQUEST_FILE = 4102;
    private static final int REQUEST_IKUUU = 4103;

    private FrameLayout root;
    private FrameLayout fullscreenContainer;
    private WebView webView;
    private TextView errorView;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean backPending;
    private ProxyCore proxyCore;
    private ProxyCore.StateListener proxyListener;
    private LivePlayer live;
    private StreamProbe probe;
    private boolean resumePlaybackOnReturn;
    private boolean resumeHtmlOnReturn;
    private volatile boolean htmlPlaying;
    private final Handler healthHandler = new Handler(Looper.getMainLooper());
    private final Runnable backTimeout = () -> {
        if (!backPending) return;
        backPending = false;
        if (isFinishing() || isDestroyed()) return;
        LocalActivity.super.onBackPressed();
    };
    private final Runnable healthCheck = new Runnable() {
        @Override
        public void run() {
            if (proxyCore != null) proxyCore.checkHealth();
            healthHandler.postDelayed(this, 10_000);
        }
    };

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setFlags(
                WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN
        );
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.TRANSPARENT);
        root.setBackgroundColor(Color.rgb(11, 19, 30));
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        configureWebView(webView);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        fullscreenContainer = new FrameLayout(this);
        fullscreenContainer.setBackgroundColor(Color.BLACK);
        fullscreenContainer.setVisibility(View.GONE);
        root.addView(fullscreenContainer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        errorView = new TextView(this);
        errorView.setTextColor(Color.WHITE);
        errorView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        errorView.setGravity(Gravity.CENTER);
        errorView.setPadding(dp(36), dp(36), dp(36), dp(36));
        errorView.setBackgroundColor(Color.BLACK);
        errorView.setVisibility(View.GONE);
        errorView.setOnClickListener(view -> reloadEntry());
        root.addView(errorView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        setContentView(root);
        webView.addJavascriptInterface(new Bridge(), "AndroidTV");
        proxyCore = ProxyCore.get(this);
        proxyCore.initialize();
        live = new LivePlayer(root, webView, proxyCore);
        probe = new StreamProbe(
                proxyCore::playbackProxy,
                webView.getSettings().getUserAgentString(),
                (id, payload) -> {
                    WebView target = webView;
                    if (target == null) return;
                    target.post(() -> {
                        if (webView != target) return;
                        webView.evaluateJavascript(
                                "window.liveProbeResult?.(" + id + ","
                                        + org.json.JSONObject.quote(payload) + ")",
                                null
                        );
                    });
                }
        );
        proxyListener = (stateJson, proxyChanged) -> {
            if (proxyChanged) {
                if (live != null) live.evictConnections();
                if (probe != null) probe.evictConnections();
            }
            WebView target = webView;
            if (target == null) return;
            target.post(() -> {
                if (webView != target) return;
                webView.evaluateJavascript(
                        "window.onProxyState?.(" + org.json.JSONObject.quote(stateJson) + ")",
                        null
                );
            });
        };
        proxyCore.addListener(proxyListener);
        hideSystemBars();
        reloadEntry();
    }

    private void reloadEntry() {
        if (webView == null) return;
        errorView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(ENTRY_URL);
        webView.requestFocus();
    }

    private void configureWebView(WebView view) {
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setTextZoom(100);
        settings.setUserAgentString(settings.getUserAgentString() + " YuanXuanTVAndroid/" + BuildConfig.VERSION_NAME);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        view.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                Uri uri = request == null ? null : request.getUrl();
                if (uri == null || !ENTRY_HOST.equalsIgnoreCase(uri.getHost())) {
                    return null;
                }
                String path = uri.getPath();
                if (path == null || path.isEmpty() || "/".equals(path) || "/index.html".equals(path)) {
                    try {
                        InputStream stream = getAssets().open(BuildConfig.ENTRY_ASSET);
                        Map<String, String> headers = new HashMap<>();
                        headers.put("Cache-Control", "no-store, max-age=0");
                        headers.put("Access-Control-Allow-Origin", "*");
                        return new WebResourceResponse(
                                "text/html", "utf-8", 200, "OK", headers, stream
                        );
                    } catch (IOException error) {
                        return emptyResponse(500, "Internal Server Error");
                    }
                }
                return emptyResponse(404, "Not Found");
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request == null ? null : request.getUrl();
                return handleNavigation(uri);
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return handleNavigation(Uri.parse(url));
            }

            private boolean handleNavigation(Uri uri) {
                if (uri == null) return true;
                String scheme = uri.getScheme();
                String host = uri.getHost();
                if ("https".equalsIgnoreCase(scheme) && ENTRY_HOST.equalsIgnoreCase(host)) {
                    return false;
                }
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                        Toast.makeText(LocalActivity.this, "此设备没有可打开链接的浏览器", Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) {
                errorView.setVisibility(View.GONE);
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (errorView.getVisibility() != View.VISIBLE) {
                    webView.setVisibility(View.VISIBLE);
                }
                v.evaluateJavascript(
                        "document.documentElement.classList.add('android-tv-shell');" +
                        "document.body&&document.body.classList.add('android-tv-shell');" +
                        "if(window.tvAndroidReady){try{window.tvAndroidReady()}catch(e){}}",
                        null
                );
                v.requestFocus();
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (request == null || !request.isForMainFrame()) return;
                CharSequence description = error != null ? error.getDescription() : "网络错误";
                errorView.setText(
                        "页面加载失败：" + description +
                        "\n\n点击屏幕重试。若持续失败，请在盒子应用商店更新 Android System WebView。"
                );
                errorView.setVisibility(View.VISIBLE);
                webView.setVisibility(View.GONE);
            }
        });

        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public Bitmap getDefaultVideoPoster() {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                fullscreenContainer.removeAllViews();
                if (view.getParent() instanceof ViewGroup) {
                    ((ViewGroup) view.getParent()).removeView(view);
                }
                fullscreenContainer.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                ));
                fullscreenContainer.setVisibility(View.VISIBLE);
                webView.setVisibility(View.INVISIBLE);
                hideSystemBars();
            }

            @Override
            public void onHideCustomView() {
                exitCustomView();
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    startActivityForResult(intent, REQUEST_FILE);
                    return true;
                } catch (Exception error) {
                    filePathCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
            }
        });
    }

    private WebResourceResponse emptyResponse(int status, String reason) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        return new WebResourceResponse(
                "text/plain", "utf-8", status, reason, headers,
                new ByteArrayInputStream(new byte[0])
        );
    }

    private void exitCustomView() {
        if (customView == null) return;
        fullscreenContainer.removeAllViews();
        fullscreenContainer.setVisibility(View.GONE);
        customView = null;
        if (customViewCallback != null) {
            try {
                customViewCallback.onCustomViewHidden();
            } catch (Exception ignored) {
                // Callback may already be released by WebView.
            }
        }
        customViewCallback = null;
        if (errorView.getVisibility() != View.VISIBLE) {
            webView.setVisibility(View.VISIBLE);
        }
        hideSystemBars();
        webView.requestFocus();
    }

    private String remoteActionFor(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_CHANNEL_UP:
                return "channelUp";
            case KeyEvent.KEYCODE_CHANNEL_DOWN:
                return "channelDown";
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                return "playPause";
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                return "play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                return "pause";
            case KeyEvent.KEYCODE_MENU:
                return "menu";
            case KeyEvent.KEYCODE_INFO:
                return "info";
            default:
                return null;
        }
    }

    private void dispatchRemote(String action) {
        if (webView == null || action == null) return;
        webView.evaluateJavascript(
                "if(window.tvRemoteKey){try{window.tvRemoteKey('" + action + "')}catch(e){}}",
                null
        );
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        String action = remoteActionFor(keyCode);
        if (action != null) {
            if (event.getRepeatCount() == 0) dispatchRemote(action);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        return remoteActionFor(keyCode) != null || super.onKeyUp(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        if (customView != null) {
            exitCustomView();
            return;
        }
        if (webView == null || errorView.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
            return;
        }
        if (backPending) return;
        backPending = true;
        healthHandler.removeCallbacks(backTimeout);
        healthHandler.postDelayed(backTimeout, 800);
        webView.evaluateJavascript(
                "(function(){try{return Boolean(window.tvHandleBack&&window.tvHandleBack())}catch(e){return false}})()",
                handled -> {
                    healthHandler.removeCallbacks(backTimeout);
                    if (!backPending) return;
                    backPending = false;
                    if (isFinishing() || isDestroyed()) return;
                    if ("true".equals(handled) || "\"true\"".equals(handled)) return;
                    if (webView != null && webView.canGoBack()) {
                        webView.goBack();
                        return;
                    }
                    LocalActivity.super.onBackPressed();
                }
        );
    }

    private void hideSystemBars() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            hideSystemBarsApi30();
            return;
        }
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    private void hideSystemBarsApi30() {
        getWindow().setDecorFitsSystemWindows(false);
        WindowInsetsController controller = getWindow().getInsetsController();
        if (controller != null) {
            controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
            controller.setSystemBarsBehavior(
                    WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && customView == null) {
            hideSystemBars();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQUEST_FILE) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(result);
                filePathCallback = null;
            }
            return;
        }
        if (requestCode == REQUEST_IKUUU) {
            if (resultCode == RESULT_OK && data != null && proxyCore != null) {
                String subscription = data.getStringExtra(IkuuuActivity.EXTRA_SUBSCRIPTION);
                if (subscription != null) proxyCore.saveSubscription(subscription);
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (proxyCore != null) proxyCore.onActivityResume();
        healthHandler.removeCallbacks(healthCheck);
        healthHandler.postDelayed(healthCheck, 10_000);
        if (webView != null) {
            webView.onResume();
            webView.requestFocus();
        }
        if (resumePlaybackOnReturn && live != null) {
            resumePlaybackOnReturn = false;
            live.resumeAfterBackground();
        }
        if (resumeHtmlOnReturn && webView != null) {
            resumeHtmlOnReturn = false;
            webView.evaluateJavascript(
                    "try{var v=document.querySelector('video');window.__tvResumeHtml=false;"
                            + "if(v&&v.paused)v.play().catch(function(){})}catch(e){}",
                    null
            );
        }
        hideSystemBars();
    }

    @Override
    protected void onPause() {
        super.onPause();
        healthHandler.removeCallbacks(healthCheck);
        resumePlaybackOnReturn = live != null && live.pauseForBackground();
        resumeHtmlOnReturn = !resumePlaybackOnReturn && htmlPlaying;
        if (webView != null) {
            if (resumeHtmlOnReturn) {
                webView.evaluateJavascript(
                        "try{var v=document.querySelector('video');if(v&&!v.paused)v.pause();}catch(e){}",
                        null
                );
            }
            webView.onPause();
        }
    }

    @Override
    protected void onDestroy() {
        healthHandler.removeCallbacksAndMessages(null);
        backPending = false;
        resumePlaybackOnReturn = false;
        resumeHtmlOnReturn = false;
        htmlPlaying = false;
        if (proxyCore != null && proxyListener != null) {
            proxyCore.removeListener(proxyListener);
            proxyListener = null;
        }
        if (probe != null) probe.close();
        probe = null;
        if (live != null) live.close();
        live = null;
        if (proxyCore != null && isFinishing()) proxyCore.onExit();
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidTV");
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private final class Bridge {
        private volatile int brightness = -1;

        private int detectInitialBrightnessPercent() {
            float windowValue = getWindow().getAttributes().screenBrightness;
            if (windowValue >= 0f && windowValue <= 1f) {
                return Math.max(5, Math.min(100, Math.round(windowValue * 100f)));
            }
            int maxSetting = 255;
            try {
                int resId = getResources().getIdentifier("config_screenBrightnessSettingMaximum", "integer", "android");
                if (resId > 0) {
                    int configuredMax = getResources().getInteger(resId);
                    if (configuredMax > 0) maxSetting = configuredMax;
                }
            } catch (Exception ignored) {
                // Fall back to standard 0-255 scale or power-of-two scaling below.
            }
            int current = android.provider.Settings.System.getInt(
                    getContentResolver(), android.provider.Settings.System.SCREEN_BRIGHTNESS, maxSetting / 2);
            if (current > maxSetting) {
                if (current <= 1023) maxSetting = 1023;
                else if (current <= 2047) maxSetting = 2047;
                else if (current <= 4095) maxSetting = 4095;
                else maxSetting = current;
            }
            return Math.max(5, Math.min(100, Math.round(current * 100f / Math.max(1, maxSetting))));
        }

        @JavascriptInterface
        public int liveAdjust(String side, int delta) {
            if ("brightness".equals(side)) {
                if (brightness < 0) brightness = detectInitialBrightnessPercent();
                brightness = Math.max(5, Math.min(100, brightness + delta));
                int level = brightness;
                runOnUiThread(() -> {
                    WindowManager.LayoutParams attributes = getWindow().getAttributes();
                    attributes.screenBrightness = level / 100f;
                    getWindow().setAttributes(attributes);
                });
                return brightness;
            }
            android.media.AudioManager audio = (android.media.AudioManager)getSystemService(AUDIO_SERVICE);
            int stream = android.media.AudioManager.STREAM_MUSIC;
            int maximum = Math.max(1, audio.getStreamMaxVolume(stream));
            int volume = audio.getStreamVolume(stream);
            if (delta != 0 && !audio.isVolumeFixed()) {
                int change = Math.max(1, Math.round(Math.abs(delta) * maximum / 100f));
                try {
                    audio.setStreamVolume(stream, Math.max(0, Math.min(maximum, volume + Integer.signum(delta) * change)), 0);
                } catch (SecurityException denied) {
                    return volume * 100 / maximum;
                }
            }
            return audio.getStreamVolume(stream) * 100 / maximum;
        }

        @JavascriptInterface
        public void liveStart(int token, String url, String kind) {
            runOnUiThread(() -> {
                if (live != null) live.start(token, url, kind);
            });
        }

        @JavascriptInterface
        public void livePosition(int left, int top, int width, int height, boolean fill) {
            runOnUiThread(() -> {
                if (live != null) live.position(left, top, width, height, fill);
            });
        }

        @JavascriptInterface
        public void liveCommand(String action, int value) {
            runOnUiThread(() -> {
                if (live != null) live.command(action, value);
            });
        }

        @JavascriptInterface
        public void liveHtmlState(boolean playing) {
            htmlPlaying = playing;
        }

        @JavascriptInterface
        public void liveProbe(int id, String url) {
            if (probe != null) probe.start(id, url);
        }

        @JavascriptInterface
        public void liveProbeCancel(int id) {
            if (probe != null) probe.cancel(id);
        }

        @JavascriptInterface
        public String proxyState() {
            return proxyCore == null ? "{\"phase\":\"idle\"}" : proxyCore.stateJson();
        }

        @JavascriptInterface
        public void saveProxySubscription(String value) {
            if (proxyCore != null) proxyCore.saveSubscription(value);
        }

        @JavascriptInterface
        public void refreshProxySubscription() {
            if (proxyCore != null) proxyCore.refreshSubscription();
        }

        @JavascriptInterface
        public void disableProxy() {
            if (proxyCore != null) proxyCore.disable();
        }

        @JavascriptInterface
        public void removeProxyProfile() {
            if (proxyCore != null) proxyCore.removeProfile();
        }

        @JavascriptInterface
        public void openIkuuuLogin() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(LocalActivity.this, IkuuuActivity.class), REQUEST_IKUUU);
                } catch (Exception error) {
                    Toast.makeText(LocalActivity.this, "无法打开 iKuuu 登录页", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(() -> finish());
        }

        @JavascriptInterface
        public void openHub() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(LocalActivity.this, MainActivity.class));
                } catch (Exception error) {
                    Toast.makeText(LocalActivity.this, "无法打开局域网 Hub", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void toast(String message) {
            String text = message == null ? "" : message.trim();
            if (text.isEmpty()) return;
            runOnUiThread(() -> Toast.makeText(LocalActivity.this, text, Toast.LENGTH_SHORT).show());
        }

        @JavascriptInterface
        public void setKeepScreenOn(boolean enabled) {
            runOnUiThread(() -> {
                if (enabled) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public boolean isTv() {
            int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_TYPE_MASK;
            return mode == Configuration.UI_MODE_TYPE_TELEVISION
                    || getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        }
    }
}
