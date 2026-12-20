package com.yuauxuan.tv;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import io.github.oviron.libmihomo.Clash;
import io.github.oviron.libmihomo.InvokeInterface;

/**
 * Runs mihomo as an app-private HTTP proxy. Only this app's WebView uses it,
 * so Android TV VPN settings and VpnService consent are never required.
 */
final class ProxyCore {
    private static final String PREFS = "hantv_proxy";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_URL = "subscription";
    private static final String KEY_UPDATED = "updated";
    private static final int MAX_PROFILE_BYTES = 4 * 1024 * 1024;
    private static volatile ProxyCore instance;

    private final Context app;
    private final SharedPreferences prefs;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Executor mainExecutor = command -> main.post(command);
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final File homeDir;
    private final File profileFile;
    private final File configFile;

    private volatile boolean initialized;
    private volatile boolean supported;
    private volatile boolean coreLoaded;
    private volatile boolean coreRunning;
    private volatile boolean enabled;
    private volatile boolean configured;
    private volatile int port;
    private volatile String phase = "idle";
    private volatile String error = "";
    private volatile long updatedAt;
    private volatile long lastAttempt;

    private ProxyCore(Context context) {
        app = context.getApplicationContext();
        prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        homeDir = new File(app.getFilesDir(), "vpn");
        profileFile = new File(homeDir, "profile.yaml");
        configFile = new File(homeDir, "config.yaml");
        updatedAt = prefs.getLong(KEY_UPDATED, 0);
    }

    static ProxyCore get(Context context) {
        if (instance == null) {
            synchronized (ProxyCore.class) {
                if (instance == null) instance = new ProxyCore(context);
            }
        }
        return instance;
    }

    void initialize() {
        if (initialized) return;
        initialized = true;
        supported = WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE);
        enabled = prefs.getBoolean(KEY_ENABLED, false);
        configured = profileFile.isFile() && !storedUrl().isEmpty();
        if (!configured) {
            phase = "unconfigured";
        } else if (!enabled) {
            phase = "disabled";
        } else if (!supported) {
            phase = "unsupported";
        } else {
            startCurrent(false);
        }
    }

    void onActivityResume() {
        if (!initialized) {
            initialize();
            return;
        }
        if (enabled && configured && supported && !coreRunning
                && System.currentTimeMillis() - lastAttempt > 20_000) {
            startCurrent(false);
        }
    }

    Proxy playbackProxy() {
        int listener = port;
        if (!enabled || !coreRunning || listener <= 0) return Proxy.NO_PROXY;
        return new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", listener));
    }

    void checkHealth() {
        if (!coreRunning || port <= 0) return;
        worker.execute(() -> {
            if (!coreRunning || port <= 0) return;
            boolean listening = false;
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress("127.0.0.1", port), 500);
                listening = true;
            } catch (Exception ignored) {
                // A missing local listener would otherwise leave WebView pointed at a dead port.
            }
            if (!listening && coreRunning && port > 0) {
                coreRunning = false;
                clearWebViewProxyBlocking();
                fail("core_stopped");
            }
        });
    }

    void onExit() {
        lastAttempt = 0L;
        worker.execute(() -> {
            clearWebViewProxyBlocking();
            stopCore();
            if (enabled && configured) phase = "paused";
        });
    }

    String stateJson() {
        try {
            JSONObject json = new JSONObject();
            json.put("mode", "localProxy");
            json.put("supported", supported);
            json.put("configured", configured);
            json.put("enabled", enabled);
            json.put("phase", phase);
            json.put("error", error);
            json.put("updatedAt", updatedAt);
            return json.toString();
        } catch (Exception ignored) {
            return "{\"phase\":\"error\",\"error\":\"state\"}";
        }
    }

    void saveSubscription(String value) {
        String candidate = value == null ? "" : value.trim();
        String url;
        if (candidate.isEmpty()) {
            url = storedUrl();
        } else {
            url = ProxyProfile.validateSubscriptionUrl(candidate);
            if (url == null) {
                fail("invalid_url");
                return;
            }
        }
        if (url.isEmpty()) {
            fail("not_configured");
            return;
        }
        enabled = true;
        prefs.edit().putBoolean(KEY_ENABLED, true).putString(KEY_URL, url).apply();
        phase = "updating";
        error = "";
        worker.execute(() -> downloadThenApply(url, true));
    }

    void refreshSubscription() {
        String url = storedUrl();
        if (url.isEmpty()) {
            fail("not_configured");
            return;
        }
        phase = enabled ? "updating" : "idle";
        error = "";
        worker.execute(() -> downloadThenApply(url, enabled));
    }

    void disable() {
        enabled = false;
        prefs.edit().putBoolean(KEY_ENABLED, false).apply();
        phase = "disabled";
        error = "";
        worker.execute(() -> {
            clearWebViewProxyBlocking();
            stopCore();
        });
    }

    void removeProfile() {
        enabled = false;
        configured = false;
        updatedAt = 0;
        prefs.edit().clear().apply();
        phase = "unconfigured";
        error = "";
        worker.execute(() -> {
            clearWebViewProxyBlocking();
            stopCore();
            profileFile.delete();
            configFile.delete();
        });
    }

    private String storedUrl() {
        String value = prefs.getString(KEY_URL, "");
        return value == null ? "" : value;
    }

    private void fail(String code) {
        error = code;
        phase = "error";
    }

    private void downloadThenApply(String url, boolean shouldRun) {
        lastAttempt = System.currentTimeMillis();
        if (!supported) {
            phase = "unsupported";
            return;
        }
        try {
            String raw = download(url);
            if (!shouldRun) {
                // Validate shape now; core validation happens when enabling.
                ProxyProfile.sanitize(raw, port == 0 ? 17890 : port);
                writePrivate(profileFile, raw);
                configured = true;
                updatedAt = System.currentTimeMillis();
                prefs.edit().putLong(KEY_UPDATED, updatedAt).apply();
                phase = "disabled";
                error = "";
                return;
            }
            applyCandidate(raw, true);
        } catch (ProfileException profileError) {
            fail(profileError.code);
        } catch (IllegalArgumentException profileError) {
            fail("subscription_format");
        } catch (Exception networkError) {
            fail("network");
        }
    }

    private static final class ProfileException extends Exception {
        final String code;

        ProfileException(String code) {
            this.code = code;
        }
    }

    private String download(String url) throws Exception {
        String first = null;
        for (String userAgent : new String[]{
                "clash-verge/v1.7.7", "ClashforWindows/0.20.39", "ClashMetaForAndroid/2.10.0.Meta"
        }) {
            String body;
            try {
                body = readSubscription(url, userAgent, coreRunning ? port : 0);
            } catch (Exception directError) {
                if (coreRunning && port > 0) {
                    try {
                        body = readSubscription(url, userAgent, port);
                    } catch (Exception proxyError) {
                        first = directError.getMessage();
                        continue;
                    }
                } else {
                    first = directError.getMessage();
                    continue;
                }
            }
            if (ProxyProfile.looksLikeMihomo(body)) return body;
            first = "format";
        }
        if ("format".equals(first)) throw new ProfileException("subscription_format");
        throw new ProfileException("network");
    }

    private String readSubscription(String url, String userAgent, int localProxyPort) throws Exception {
        HttpURLConnection connection = null;
        String current = url;
        for (int redirects = 0; redirects < 5; redirects++) {
            URL target = new URL(current);
            if (!"https".equalsIgnoreCase(target.getProtocol())) throw new IllegalStateException("https");
            if (localProxyPort > 0) {
                connection = (HttpURLConnection) target.openConnection(
                        new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", localProxyPort)));
            } else {
                connection = (HttpURLConnection) target.openConnection();
            }
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(12_000);
            connection.setReadTimeout(15_000);
            connection.setRequestProperty("User-Agent", userAgent);
            connection.setRequestProperty("Accept", "text/yaml,text/plain,application/yaml,*/*");
            int status = connection.getResponseCode();
            if (status >= 300 && status < 400) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (location == null) throw new IllegalStateException("redirect");
                current = new URL(target, location).toString();
                continue;
            }
            if (status < 200 || status >= 300) {
                connection.disconnect();
                throw new IllegalStateException("http_" + status);
            }
            try (InputStream input = connection.getInputStream();
                 ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[16_384];
                int total = 0;
                int read;
                while ((read = input.read(buffer)) >= 0) {
                    total += read;
                    if (total > MAX_PROFILE_BYTES) throw new IllegalStateException("too_large");
                    output.write(buffer, 0, read);
                }
                return output.toString(StandardCharsets.UTF_8);
            } finally {
                connection.disconnect();
            }
        }
        throw new IllegalStateException("redirect");
    }

    private void applyCandidate(String raw, boolean persist) {
        String oldConfig = readPrivate(configFile);
        int candidatePort = port == 0 ? freePort() : port;
        String prepared;
        try {
            prepared = ProxyProfile.sanitize(raw, candidatePort);
        } catch (IllegalArgumentException badProfile) {
            fail("subscription_format");
            return;
        }
        phase = "connecting";
        error = "";
        try {
            writePrivate(configFile, prepared);
            setupCore(candidatePort);
            port = candidatePort;
            coreRunning = true;
            setWebViewProxyBlocking(candidatePort);
            if (persist) {
                writePrivate(profileFile, raw);
                configured = true;
                updatedAt = System.currentTimeMillis();
                prefs.edit().putLong(KEY_UPDATED, updatedAt).putBoolean(KEY_ENABLED, true).apply();
            }
            enabled = true;
            phase = "connected";
        } catch (Exception failure) {
            if (coreRunning) stopCore();
            coreRunning = false;
            clearWebViewProxyBlocking();
            if (oldConfig != null && configured) {
                try {
                    writePrivate(configFile, oldConfig);
                    setupCore(port);
                    coreRunning = true;
                    setWebViewProxyBlocking(port);
                    fail(failure instanceof ProfileException
                            ? ((ProfileException) failure).code : "core");
                    return;
                } catch (Exception ignored) {
                    // Keep direct playback available even if the old profile also fails.
                }
            }
            port = 0;
            fail(failure instanceof ProfileException ? ((ProfileException) failure).code : "core");
        }
    }

    private void startCurrent(boolean refresh) {
        phase = refresh ? "updating" : "connecting";
        error = "";
        lastAttempt = System.currentTimeMillis();
        worker.execute(() -> {
            if (refresh) {
                downloadThenApply(storedUrl(), true);
                return;
            }
            try {
                String raw = readPrivate(profileFile);
                if (raw == null) throw new ProfileException("not_configured");
                applyCandidate(raw, false);
            } catch (ProfileException profileError) {
                fail(profileError.code);
            } catch (Exception exception) {
                fail("profile");
            }
        });
    }

    private void setupCore(int localPort) throws Exception {
        copyAsset("vpn/geoip.metadb", new File(homeDir, "geoip.metadb"));
        copyAsset("vpn/geosite.dat", new File(homeDir, "geosite.dat"));
        if (!coreLoaded) {
            Clash.INSTANCE.load(app.getApplicationInfo().nativeLibraryDir);
            if (!Clash.INSTANCE.isLoaded()
                    || Clash.INSTANCE.bridgeABI() != Clash.EXPECTED_BRIDGE_ABI) {
                throw new ProfileException("core");
            }
            coreLoaded = true;
        }
        JSONObject init = new JSONObject();
        init.put("home-dir", homeDir.getAbsolutePath());
        init.put("version", Build.VERSION.SDK_INT);
        init.put("memory-limit-mb", 0);
        CountDownLatch latch = new CountDownLatch(1);
        final String[] answer = {null};
        Clash.INSTANCE.quickSetup(
                init.toString(),
                "{\"selected-map\":{}}",
                (InvokeInterface) value -> {
                    answer[0] = value;
                    latch.countDown();
                }
        );
        if (!latch.await(25, TimeUnit.SECONDS)) throw new ProfileException("core_timeout");
        if (answer[0] != null && !answer[0].isEmpty()) throw new ProfileException("profile");
        long deadline = System.currentTimeMillis() + 4_000;
        boolean listening = false;
        while (System.currentTimeMillis() < deadline) {
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress("127.0.0.1", localPort), 250);
                listening = true;
                break;
            } catch (Exception ignored) {
                Thread.sleep(100);
            }
        }
        if (!listening) throw new ProfileException("core_port");
    }

    private void stopCore() {
        if (!coreLoaded || !coreRunning) return;
        CountDownLatch latch = new CountDownLatch(1);
        try {
            Clash.INSTANCE.invokeAction(
                    "{\"id\":\"local-stop\",\"method\":\"stopListener\",\"data\":{}}",
                    (InvokeInterface) value -> latch.countDown()
            );
            latch.await(3, TimeUnit.SECONDS);
        } catch (Exception ignored) {
            // A stopped core has no open socket and the WebView proxy is cleared.
        }
        coreRunning = false;
    }

    private void setWebViewProxyBlocking(int localPort) throws Exception {
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<Exception> failure = new AtomicReference<>();
        main.post(() -> {
            try {
                ProxyConfig config = new ProxyConfig.Builder()
                        .addProxyRule("127.0.0.1:" + localPort)
                        .build();
                ProxyController.getInstance().setProxyOverride(config, mainExecutor, latch::countDown);
            } catch (Exception exception) {
                failure.set(exception);
                latch.countDown();
            }
        });
        if (!latch.await(8, TimeUnit.SECONDS)) throw new ProfileException("webview_proxy");
        if (failure.get() != null) throw new ProfileException("webview_proxy");
    }

    private void clearWebViewProxyBlocking() {
        if (!supported) return;
        CountDownLatch latch = new CountDownLatch(1);
        main.post(() -> {
            try {
                ProxyController.getInstance().clearProxyOverride(mainExecutor, latch::countDown);
            } catch (Exception ignored) {
                latch.countDown();
            }
        });
        try {
            latch.await(5, TimeUnit.SECONDS);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    private void copyAsset(String name, File target) throws Exception {
        if (target.isFile() && target.length() > 0) return;
        homeDir.mkdirs();
        File temp = new File(target.getParentFile(), target.getName() + ".tmp");
        try (InputStream input = app.getAssets().open(name);
             OutputStream output = new FileOutputStream(temp)) {
            byte[] buffer = new byte[32_768];
            int read;
            while ((read = input.read(buffer)) >= 0) output.write(buffer, 0, read);
        }
        if (!temp.renameTo(target)) {
            temp.delete();
            throw new IllegalStateException("asset_write");
        }
    }

    private void writePrivate(File target, String value) throws Exception {
        homeDir.mkdirs();
        File temp = new File(target.getParentFile(), target.getName() + ".tmp");
        try (FileOutputStream output = new FileOutputStream(temp)) {
            output.write(value.getBytes(StandardCharsets.UTF_8));
        }
        if (target.exists() && !target.delete()) throw new IllegalStateException("profile_write");
        if (!temp.renameTo(target)) {
            temp.delete();
            throw new IllegalStateException("profile_write");
        }
    }

    private String readPrivate(File source) {
        if (!source.isFile() || source.length() > MAX_PROFILE_BYTES) return null;
        try (InputStream input = new java.io.FileInputStream(source);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16_384];
            int read;
            while ((read = input.read(buffer)) >= 0) output.write(buffer, 0, read);
            return output.toString(StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return null;
        }
    }

    private int freePort() {
        try (java.net.ServerSocket socket = new java.net.ServerSocket(0,
                16, java.net.InetAddress.getByName("127.0.0.1"))) {
            return socket.getLocalPort();
        } catch (Exception ignored) {
            return 17890;
        }
    }

}
