package com.yuauxuan.tv;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;

public class MainActivity extends Activity {
    private static final String PREFS = "yuauxuan_tv";
    private static final String HUB_URL_KEY = "hub_url";
    private static final String SERVICE_TYPE = "_yuauxuantv._tcp.";
    private static final int COLOR_BG = Color.rgb(7, 12, 20);
    private static final int COLOR_SURFACE = Color.rgb(16, 25, 39);
    private static final int COLOR_TEXT = Color.rgb(245, 242, 234);
    private static final int COLOR_MUTED = Color.rgb(156, 169, 186);
    private static final int COLOR_ACCENT = Color.rgb(255, 98, 94);
    private static final int COLOR_OK = Color.rgb(67, 220, 152);

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private FrameLayout root;
    private FrameLayout fullscreenContainer;
    private WebView webView;
    private View setupView;
    private LinearLayout discoveredList;
    private EditText urlInput;
    private Button connectButton;
    private TextView statusView;
    private ProgressBar progressOverlay;
    private NsdManager nsdManager;
    private NsdManager.DiscoveryListener discoveryListener;
    private WifiManager.MulticastLock multicastLock;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private final Set<String> discoveredUrls = new HashSet<>();
    private boolean setupVisible = true;
    private boolean connecting = false;
    private boolean backPending = false;
    private String savedUrl = "";
    private final Runnable backTimeout = () -> {
        if (!backPending) return;
        backPending = false;
        if (isFinishing() || isDestroyed()) return;
        leavePage();
    };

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

        SharedPreferences prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        savedUrl = prefs.getString(HUB_URL_KEY, "");
        buildUi();
        nsdManager = (NsdManager) getSystemService(Context.NSD_SERVICE);

        showSetup(null);
        if (!savedUrl.isEmpty()) {
            urlInput.setText(savedUrl);
            connectToHub(savedUrl, true);
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private StateListDrawable focusDrawable(int normalColor, int focusedColor, int strokeColor, int radiusDp) {
        GradientDrawable normal = new GradientDrawable();
        normal.setColor(normalColor);
        normal.setCornerRadius(dp(radiusDp));
        normal.setStroke(dp(1), strokeColor);
        GradientDrawable focused = new GradientDrawable();
        focused.setColor(focusedColor);
        focused.setCornerRadius(dp(radiusDp));
        focused.setStroke(dp(3), COLOR_ACCENT);
        StateListDrawable states = new StateListDrawable();
        states.addState(new int[]{android.R.attr.state_focused}, focused);
        states.addState(new int[]{android.R.attr.state_pressed}, focused);
        states.addState(new int[]{}, normal);
        return states;
    }

    private void buildUi() {
        root = new FrameLayout(this);
        root.setBackgroundColor(COLOR_BG);

        webView = new WebView(this);
        webView.setBackgroundColor(COLOR_BG);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setVisibility(View.GONE);
        configureWebView(webView);
        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        setupView = buildSetupView();
        root.addView(setupView, new FrameLayout.LayoutParams(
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

        FrameLayout progressLayer = new FrameLayout(this);
        progressLayer.setBackgroundColor(Color.argb(150, 7, 12, 20));
        progressLayer.setVisibility(View.GONE);
        progressOverlay = new ProgressBar(this);
        progressOverlay.setIndeterminate(true);
        progressLayer.addView(progressOverlay, new FrameLayout.LayoutParams(dp(56), dp(56), Gravity.CENTER));
        root.addView(progressLayer, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        progressLayer.setOnClickListener(v -> { });
        progressLayer.setTag("progressLayer");
        setContentView(root);
    }

    private View buildSetupView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(COLOR_BG);

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setGravity(Gravity.CENTER_VERTICAL);
        content.setPadding(dp(20), dp(16), dp(20), dp(16));

        DisplayMetrics metrics = getResources().getDisplayMetrics();
        int contentWidth = Math.min(metrics.widthPixels - dp(40), dp(820));
        LinearLayout.LayoutParams contentParams = new LinearLayout.LayoutParams(
                Math.max(dp(260), contentWidth),
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        contentParams.gravity = Gravity.CENTER;
        scroll.addView(content, contentParams);

        TextView eyebrow = new TextView(this);
        eyebrow.setText("YUANXUAN TV · ANDROID TV SHELL");
        eyebrow.setTextColor(COLOR_ACCENT);
        eyebrow.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        eyebrow.setLetterSpacing(0.12f);
        eyebrow.setTypeface(Typeface.DEFAULT_BOLD);
        content.addView(eyebrow);

        TextView title = new TextView(this);
        title.setText("连接 HanTV 韩视 Hub");
        title.setTextColor(COLOR_TEXT);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 32);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setPadding(0, dp(6), 0, dp(6));
        content.addView(title);

        TextView subtitle = new TextView(this);
        subtitle.setText("在常开电脑、NAS 或小主机运行 Hub；盒子与 Hub 保持在同一个家庭网络。代理只在 Hub 配置一次。");
        subtitle.setTextColor(COLOR_MUTED);
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        subtitle.setLineSpacing(dp(4), 1f);
        content.addView(subtitle);

        statusView = new TextView(this);
        statusView.setText("正在查找家庭网络中的 HanTV 韩视 Hub…");
        statusView.setTextColor(COLOR_TEXT);
        statusView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        statusView.setPadding(0, dp(14), 0, dp(8));
        content.addView(statusView);

        discoveredList = new LinearLayout(this);
        discoveredList.setOrientation(LinearLayout.VERTICAL);
        content.addView(discoveredList, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        TextView manualLabel = new TextView(this);
        manualLabel.setText("或手动填写 Hub 地址");
        manualLabel.setTextColor(COLOR_TEXT);
        manualLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        manualLabel.setTypeface(Typeface.DEFAULT_BOLD);
        manualLabel.setPadding(0, dp(12), 0, dp(6));
        content.addView(manualLabel);

        LinearLayout manualRow = new LinearLayout(this);
        manualRow.setOrientation(LinearLayout.HORIZONTAL);
        manualRow.setGravity(Gravity.CENTER_VERTICAL);
        content.addView(manualRow, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        urlInput = new EditText(this);
        urlInput.setHint("http://192.168.1.10:8787");
        urlInput.setHintTextColor(Color.rgb(100, 112, 130));
        urlInput.setTextColor(COLOR_TEXT);
        urlInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        urlInput.setSingleLine(true);
        urlInput.setSelectAllOnFocus(true);
        urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setBackground(focusDrawable(COLOR_SURFACE, Color.rgb(22, 34, 52), Color.rgb(51, 68, 91), 12));
        urlInput.setPadding(dp(14), dp(10), dp(14), dp(10));
        LinearLayout.LayoutParams inputParams = new LinearLayout.LayoutParams(
                0,
                dp(56),
                1f
        );
        manualRow.addView(urlInput, inputParams);

        connectButton = new Button(this);
        connectButton.setText("连接");
        connectButton.setAllCaps(false);
        connectButton.setTextColor(Color.WHITE);
        connectButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        connectButton.setTypeface(Typeface.DEFAULT_BOLD);
        connectButton.setBackground(focusDrawable(COLOR_ACCENT, Color.rgb(255, 122, 116), COLOR_ACCENT, 12));
        connectButton.setPadding(dp(22), 0, dp(22), 0);
        connectButton.setFocusable(true);
        connectButton.setOnClickListener(v -> connectToHub(urlInput.getText().toString(), false));
        LinearLayout.LayoutParams buttonParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                dp(56)
        );
        buttonParams.leftMargin = dp(10);
        manualRow.addView(connectButton, buttonParams);

        TextView help = new TextView(this);
        help.setText("遥控器：方向键移动焦点，确认键选择。\n播放中按返回键退出播放；按菜单键或长按返回键可回到此连接页。\n当前 System WebView：" + getWebViewVersionLabel());
        help.setTextColor(COLOR_MUTED);
        help.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        help.setLineSpacing(dp(3), 1f);
        help.setPadding(0, dp(14), 0, 0);
        content.addView(help);

        return scroll;
    }

    private String getWebViewVersionLabel() {
        try {
            String userAgent = webView.getSettings().getUserAgentString();
            int chromeIndex = userAgent.indexOf("Chrome/");
            if (chromeIndex >= 0) {
                int end = userAgent.indexOf(' ', chromeIndex);
                return end > chromeIndex ? userAgent.substring(chromeIndex, end) : userAgent.substring(chromeIndex);
            }
        } catch (Exception ignored) {
            // Fallback text below is sufficient for the setup screen.
        }
        return "未知（若页面空白请先升级 Android System WebView）";
    }

    private void configureWebView(WebView view) {
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + " YuanXuanTVAndroid/" + BuildConfig.VERSION_NAME);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                String scheme = request.getUrl().getScheme();
                return scheme == null || (!scheme.equals("http") && !scheme.equals("https"));
            }

            @Override
            public void onPageStarted(WebView v, String url, android.graphics.Bitmap favicon) {
                if (!setupVisible) {
                    setLoadingVisible(true);
                }
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                setLoadingVisible(false);
                if (!setupVisible) {
                    webView.requestFocus();
                }
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    CharSequence description = error != null ? error.getDescription() : "网络错误";
                    showSetup("无法加载 Hub：" + description + "。请确认电脑上的 Hub 仍在运行。");
                }
            }
        });

        view.setWebChromeClient(new WebChromeClient() {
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
        });
    }

    private void setLoadingVisible(boolean visible) {
        View progressLayer = root.findViewWithTag("progressLayer");
        if (progressLayer != null) {
            progressLayer.setVisibility(visible ? View.VISIBLE : View.GONE);
        }
    }

    private void showSetup(String message) {
        setupVisible = true;
        connecting = false;
        if (connectButton != null) {
            connectButton.setEnabled(true);
        }
        setupView.setVisibility(View.VISIBLE);
        webView.setVisibility(View.GONE);
        setLoadingVisible(false);
        showSystemBars();
        discoveredUrls.clear();
        if (discoveredList != null) {
            discoveredList.removeAllViews();
        }
        if (message != null && !message.isEmpty()) {
            statusView.setText(message);
            statusView.setTextColor(COLOR_ACCENT);
        } else if (savedUrl != null && !savedUrl.isEmpty()) {
            statusView.setText("已保存 Hub 地址，正在重新连接…");
            statusView.setTextColor(COLOR_TEXT);
        }
        startDiscovery();
        if (message != null) statusView.setText(message);
    }

    private String normalizeHubUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) {
            return null;
        }
        if (!value.matches("(?i)^https?://.*")) {
            value = "http://" + value;
        }
        while (value.endsWith("/")) {
            value = value.substring(0, value.length() - 1);
        }
        try {
            URL parsed = new URL(value);
            if (!"http".equalsIgnoreCase(parsed.getProtocol()) && !"https".equalsIgnoreCase(parsed.getProtocol())) {
                return null;
            }
            String host = parsed.getHost();
            if (host == null || host.isEmpty()) {
                return null;
            }
            return parsed.toString().replaceAll("/+$", "");
        } catch (Exception ignored) {
            return null;
        }
    }

    private void connectToHub(String rawUrl, boolean fromSaved) {
        if (connecting) {
            return;
        }
        String normalized = normalizeHubUrl(rawUrl);
        if (normalized == null) {
            statusView.setText("地址格式无效，请输入例如 http://192.168.1.10:8787");
            statusView.setTextColor(COLOR_ACCENT);
            urlInput.requestFocus();
            return;
        }
        if (!isNetworkAvailable()) {
            statusView.setText("当前没有可用网络。请先连接家庭 Wi-Fi 或有线网络。");
            statusView.setTextColor(COLOR_ACCENT);
            return;
        }
        connecting = true;
        connectButton.setEnabled(false);
        statusView.setText("正在验证 " + normalized + " …");
        statusView.setTextColor(COLOR_TEXT);
        urlInput.setText(normalized);
        final String target = normalized;
        new Thread(() -> {
            final HealthResult result = checkHealth(target);
            mainHandler.post(() -> {
                connecting = false;
                connectButton.setEnabled(true);
                if (result.ok) {
                    savedUrl = target;
                    getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                            .edit()
                            .putString(HUB_URL_KEY, target)
                            .apply();
                    openHub(target);
                } else {
                    statusView.setText(
                            "连接失败：" + result.message + "。请确认 Hub 已启动、地址正确，且电视与 Hub 在同一网络。"
                    );
                    statusView.setTextColor(COLOR_ACCENT);
                    if (!fromSaved) {
                        Toast.makeText(this, "无法连接 Hub", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }, "hub-health-check").start();
    }

    private static final class HealthResult {
        final boolean ok;
        final String message;

        HealthResult(boolean ok, String message) {
            this.ok = ok;
            this.message = message;
        }
    }

    private HealthResult checkHealth(String baseUrl) {
        HttpURLConnection connection = null;
        try {
            URL healthUrl = new URL(baseUrl + "/api/health");
            connection = (HttpURLConnection) healthUrl.openConnection();
            connection.setConnectTimeout(4500);
            connection.setReadTimeout(4500);
            connection.setRequestMethod("GET");
            connection.setRequestProperty("Accept", "application/json");
            connection.setUseCaches(false);
            int status = connection.getResponseCode();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            StringBuilder builder = new StringBuilder();
            if (stream != null) {
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null && builder.length() < 4096) {
                        builder.append(line);
                    }
                }
            }
            String body = builder.toString();
            if (status == 200 && body.contains("\"ok\":true")) {
                return new HealthResult(true, "连接成功");
            }
            return new HealthResult(false, "HTTP " + status);
        } catch (Exception error) {
            String message = error.getMessage();
            return new HealthResult(false, message == null || message.isEmpty() ? "网络无响应" : message);
        } finally {
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private boolean isNetworkAvailable() {
        ConnectivityManager manager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (manager == null) {
            return true;
        }
        NetworkInfo info = manager.getActiveNetworkInfo();
        return info != null && info.isConnected();
    }

    private void openHub(String baseUrl) {
        stopDiscovery();
        setupVisible = false;
        setupView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        setLoadingVisible(true);
        webView.loadUrl(baseUrl + "/");
        webView.requestFocus();
    }

    private Button createDiscoveredButton(String label, String url) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setGravity(Gravity.CENTER_VERTICAL);
        button.setTextColor(COLOR_TEXT);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        button.setBackground(focusDrawable(Color.rgb(14, 25, 39), Color.rgb(25, 41, 61), Color.rgb(48, 66, 88), 12));
        button.setPadding(dp(18), dp(8), dp(18), dp(8));
        button.setOnClickListener(v -> connectToHub(url, false));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(58)
        );
        params.bottomMargin = dp(8);
        button.setLayoutParams(params);
        return button;
    }

    private void startDiscovery() {
        stopDiscovery();
        statusView.setText("正在查找家庭网络中的 HanTV 韩视 Hub…");
        statusView.setTextColor(COLOR_TEXT);
        if (nsdManager == null) {
            statusView.setText("此系统不支持自动发现，请手动填写 Hub 地址。");
            urlInput.requestFocus();
            return;
        }
        acquireMulticastLock();
        discoveryListener = new NsdManager.DiscoveryListener() {
            @Override
            public void onDiscoveryStarted(String serviceType) {
                // Discovery is already visible via the setup heading.
            }

            @Override
            public void onServiceFound(NsdServiceInfo serviceInfo) {
                if (!SERVICE_TYPE.contains(serviceInfo.getServiceType())) {
                    return;
                }
                try {
                    nsdManager.resolveService(serviceInfo, new NsdManager.ResolveListener() {
                        @Override
                        public void onResolveFailed(NsdServiceInfo info, int errorCode) {
                            // Manual entry remains available when a router blocks multicast resolution.
                        }

                        @Override
                        @SuppressWarnings("deprecation")
                        public void onServiceResolved(final NsdServiceInfo info) {
                            String host = null;
                            if (Build.VERSION.SDK_INT >= 34) {
                                if (info.getHostAddresses() != null && !info.getHostAddresses().isEmpty()) {
                                    host = info.getHostAddresses().get(0).getHostAddress();
                                }
                            }
                            if (host == null && info.getHost() != null) {
                                host = info.getHost().getHostAddress();
                            }
                            if (host == null || host.isEmpty()) {
                                return;
                            }
                            if (host.contains(":")) {
                                host = "[" + host + "]";
                            }
                            final String baseUrl = "http://" + host + ":" + info.getPort();
                            mainHandler.post(() -> {
                                if (!discoveredUrls.add(baseUrl) || !setupVisible) {
                                    return;
                                }
                                String label = info.getServiceName() + "\n" + baseUrl;
                                Button button = createDiscoveredButton(label, baseUrl);
                                discoveredList.addView(button);
                                if (discoveredList.getChildCount() == 1) {
                                    button.requestFocus();
                                    statusView.setText("已发现 HanTV 韩视 Hub，按确认键即可连接。");
                                    statusView.setTextColor(COLOR_OK);
                                }
                            });
                        }
                    });
                } catch (Exception ignored) {
                    // Leave manual entry as fallback.
                }
            }

            @Override
            public void onServiceLost(NsdServiceInfo serviceInfo) {
                // Existing button remains usable so a transient mDNS loss does not hide the Hub.
            }

            @Override
            public void onDiscoveryStopped(String serviceType) {
                // No-op.
            }

            @Override
            public void onStartDiscoveryFailed(String serviceType, int errorCode) {
                mainHandler.post(() -> {
                    statusView.setText("自动发现不可用，请手动填写 Hub 地址。");
                    statusView.setTextColor(COLOR_MUTED);
                    urlInput.requestFocus();
                });
            }

            @Override
            public void onStopDiscoveryFailed(String serviceType, int errorCode) {
                // No-op.
            }
        };
        try {
            nsdManager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discoveryListener);
        } catch (Exception error) {
            statusView.setText("自动发现启动失败，请手动填写 Hub 地址。");
            statusView.setTextColor(COLOR_MUTED);
            urlInput.requestFocus();
        }
    }

    private void stopDiscovery() {
        if (nsdManager != null && discoveryListener != null) {
            try {
                nsdManager.stopServiceDiscovery(discoveryListener);
            } catch (Exception ignored) {
                // Listener may not be registered yet.
            }
        }
        discoveryListener = null;
        releaseMulticastLock();
    }

    private void acquireMulticastLock() {
        try {
            WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi != null) {
                multicastLock = wifi.createMulticastLock("yuauxuan-tv-mdns");
                multicastLock.setReferenceCounted(false);
                multicastLock.acquire();
            }
        } catch (Exception ignored) {
            // Ethernet-only devices may not expose a Wi-Fi multicast lock.
        }
    }

    private void releaseMulticastLock() {
        if (multicastLock != null) {
            try {
                if (multicastLock.isHeld()) {
                    multicastLock.release();
                }
            } catch (Exception ignored) {
                // No-op.
            }
            multicastLock = null;
        }
    }

    private void exitCustomView() {
        if (customView == null) {
            return;
        }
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
        webView.setVisibility(setupVisible ? View.GONE : View.VISIBLE);
        showSystemBars();
        if (!setupVisible) {
            webView.requestFocus();
        }
    }

    private void hideSystemBars() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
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

    private void showSystemBars() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_MENU || (keyCode == KeyEvent.KEYCODE_BACK && event.getRepeatCount() >= 1)) {
            if (!setupVisible) {
                webView.evaluateJavascript("document.querySelector('video')?.pause()", null);
                showSetup(null);
                return true;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        if (customView != null) {
            exitCustomView();
            return;
        }
        if (setupVisible) {
            if (savedUrl != null && !savedUrl.isEmpty() && webView.getUrl() != null) {
                setupVisible = false;
                setupView.setVisibility(View.GONE);
                webView.setVisibility(View.VISIBLE);
                stopDiscovery();
                webView.requestFocus();
                return;
            }
            super.onBackPressed();
            return;
        }
        if (backPending) return;
        backPending = true;
        mainHandler.removeCallbacks(backTimeout);
        mainHandler.postDelayed(backTimeout, 800);
        webView.evaluateJavascript(
                "(function(){if(document.querySelector('dialog[open],.sidebar.is-open,.details-panel.is-open,#playerLayer:not(.is-hidden)')){document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return true;}return false;})()",
                handled -> {
                    mainHandler.removeCallbacks(backTimeout);
                    if (!backPending) return;
                    backPending = false;
                    if (!"true".equals(handled) && !isFinishing() && !isDestroyed()) {
                        leavePage();
                    }
                });
    }

    private void leavePage() {
        if (webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) {
            webView.evaluateJavascript("document.querySelector('video')?.pause()", null);
            webView.onPause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    protected void onDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        backPending = false;
        stopDiscovery();
        if (webView != null) {
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
