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
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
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

    interface StateListener {
        void onStateChanged(String stateJson, boolean proxyChanged);
    }

    private final Context app;
    private final SharedPreferences prefs;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Executor mainExecutor = command -> main.post(command);
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final java.util.concurrent.CopyOnWriteArrayList<StateListener> listeners =
            new java.util.concurrent.CopyOnWriteArrayList<>();
    private final File homeDir;
    private final File profileFile;
    private final File configFile;
    private final File geoStampFile;
    private final AtomicLong opSeq = new AtomicLong(0);
    private volatile HttpURLConnection activeDownload;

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
        geoStampFile = new File(homeDir, ".geo-version");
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
            notifyListeners(false);
        } else if (!enabled) {
            phase = "disabled";
            notifyListeners(false);
        } else if (!supported) {
            phase = "unsupported";
            notifyListeners(false);
        } else {
            startCurrent(false);
        }
    }

    void addListener(StateListener listener) {
        if (listener == null) return;
        listeners.addIfAbsent(listener);
    }

    void removeListener(StateListener listener) {
        if (listener == null) return;
        listeners.remove(listener);
    }

    private void notifyListeners(boolean proxyChanged) {
        String snapshot = stateJson();
        for (StateListener listener : listeners) {
            try {
                listener.onStateChanged(snapshot, proxyChanged);
            } catch (Exception ignored) {
                // Listener exceptions must not disrupt proxy transitions.
            }
        }
    }

    static int[] downloadPorts(boolean running, int currentPort) {
        if (running && currentPort > 0) return new int[]{currentPort, 0};
        return new int[]{0};
    }

    static boolean shouldAbortOperation(long currentSeq, long taskSeq) {
        return currentSeq != taskSeq;
    }

    static List<String> webViewBypassRules() {
        return Collections.unmodifiableList(Arrays.asList(
                "<local>",
                "localhost",
                "127.0.0.1",
                "[::1]",
                "10.0.0.0/8",
                "172.16.0.0/12",
                "192.168.0.0/16",
                "169.254.0.0/16",
                "*.local",
                "appassets.androidplatform.net"
        ));
    }

    static boolean needsGeoRefresh(boolean fileExists, long fileLength, String recordedStamp, String currentStamp) {
        if (!fileExists || fileLength <= 0) return true;
        return currentStamp != null && !currentStamp.equals(recordedStamp);
    }

    private long beginOperation() {
        long seq = opSeq.incrementAndGet();
        cancelActiveDownload();
        return seq;
    }

    private void cancelActiveDownload() {
        HttpURLConnection conn = activeDownload;
        activeDownload = null;
        if (conn != null) {
            try {
                conn.disconnect();
            } catch (Exception ignored) {
                // Best-effort abort for an in-flight subscription download.
            }
        }
    }

    private boolean isCurrent(long seq) {
        return !shouldAbortOperation(opSeq.get(), seq);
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
                fail("core_stopped", true);
            }
        });
    }

    void onExit() {
        lastAttempt = 0L;
        beginOperation();
        worker.execute(() -> {
            clearWebViewProxyBlocking();
            stopCore();
            if (enabled && configured) phase = "paused";
            notifyListeners(true);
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
        long seq = beginOperation();
        phase = "updating";
        error = "";
        notifyListeners(false);
        worker.execute(() -> downloadThenApply(url, true, !candidate.isEmpty(), seq));
    }

    void refreshSubscription() {
        String url = storedUrl();
        if (url.isEmpty()) {
            fail("not_configured");
            return;
        }
        long seq = beginOperation();
        phase = enabled ? "updating" : "idle";
        error = "";
        notifyListeners(false);
        worker.execute(() -> downloadThenApply(url, enabled, false, seq));
    }

    void disable() {
        beginOperation();
        enabled = false;
        prefs.edit().putBoolean(KEY_ENABLED, false).apply();
        phase = "disabled";
        error = "";
        notifyListeners(true);
        worker.execute(() -> {
            clearWebViewProxyBlocking();
            stopCore();
            notifyListeners(true);
        });
    }

    void removeProfile() {
        beginOperation();
        enabled = false;
        configured = false;
        updatedAt = 0;
        prefs.edit().clear().apply();
        phase = "unconfigured";
        error = "";
        notifyListeners(true);
        worker.execute(() -> {
            clearWebViewProxyBlocking();
            stopCore();
            profileFile.delete();
            configFile.delete();
            notifyListeners(true);
        });
    }

    private String storedUrl() {
        String value = prefs.getString(KEY_URL, "");
        return value == null ? "" : value;
    }

    private void fail(String code) {
        fail(code, false);
    }

    private void fail(String code, boolean proxyChanged) {
        error = code;
        phase = "error";
        notifyListeners(proxyChanged);
    }

    private void downloadThenApply(String url, boolean shouldRun, boolean persistUrl, long seq) {
        if (!isCurrent(seq)) return;
        lastAttempt = System.currentTimeMillis();
        if (!supported) {
            phase = "unsupported";
            notifyListeners(false);
            return;
        }
        try {
            String raw = download(url, seq);
            if (!isCurrent(seq)) return;
            if (!shouldRun) {
                // Validate shape now; core validation happens when enabling.
                ProxyProfile.sanitize(raw, port == 0 ? 17890 : port);
                if (!isCurrent(seq)) return;
                writePrivate(profileFile, raw);
                configured = true;
                updatedAt = System.currentTimeMillis();
                SharedPreferences.Editor editor = prefs.edit().putLong(KEY_UPDATED, updatedAt);
                if (persistUrl) editor.putString(KEY_URL, url);
                editor.apply();
                phase = "disabled";
                error = "";
                notifyListeners(false);
                return;
            }
            applyCandidate(raw, true, persistUrl ? url : null, seq);
        } catch (ProfileException profileError) {
            if (isCurrent(seq)) fail(profileError.code);
        } catch (IllegalArgumentException profileError) {
            if (isCurrent(seq)) fail("subscription_format");
        } catch (Exception networkError) {
            if (isCurrent(seq)) fail("network");
        }
    }

    private static final class ProfileException extends Exception {
        final String code;

        ProfileException(String code) {
            this.code = code;
        }
    }

    private String download(String url, long seq) throws Exception {
        String first = null;
        int[] attempts = downloadPorts(coreRunning, port);
        for (String userAgent : new String[]{
                "clash-verge/v1.7.7", "ClashforWindows/0.20.39", "ClashMetaForAndroid/2.10.0.Meta"
        }) {
            if (!isCurrent(seq)) throw new ProfileException("cancelled");
            String body = null;
            for (int localProxyPort : attempts) {
                if (!isCurrent(seq)) throw new ProfileException("cancelled");
                try {
                    body = readSubscription(url, userAgent, localProxyPort, seq);
                    break;
                } catch (Exception error) {
                    if (!isCurrent(seq)) throw new ProfileException("cancelled");
                    if (first == null) first = error.getMessage();
                }
            }
            if (body == null) continue;
            if (ProxyProfile.looksLikeMihomo(body)) return body;
            first = "format";
        }
        if ("format".equals(first)) throw new ProfileException("subscription_format");
        throw new ProfileException("network");
    }

    private String readSubscription(String url, String userAgent, int localProxyPort, long seq) throws Exception {
        HttpURLConnection connection = null;
        String current = url;
        for (int redirects = 0; redirects < 5; redirects++) {
            if (!isCurrent(seq)) throw new ProfileException("cancelled");
            URL target = new URL(current);
            if (!"https".equalsIgnoreCase(target.getProtocol())) throw new IllegalStateException("https");
            if (localProxyPort > 0) {
                connection = (HttpURLConnection) target.openConnection(
                        new Proxy(Proxy.Type.HTTP, new InetSocketAddress("127.0.0.1", localProxyPort)));
            } else {
                connection = (HttpURLConnection) target.openConnection();
            }
            activeDownload = connection;
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8_000);
            connection.setReadTimeout(12_000);
            connection.setRequestProperty("User-Agent", userAgent);
            connection.setRequestProperty("Accept", "text/yaml,text/plain,application/yaml,*/*");
            try {
                int status = connection.getResponseCode();
                if (!isCurrent(seq)) throw new ProfileException("cancelled");
                if (status >= 300 && status < 400) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new IllegalStateException("redirect");
                    current = new URL(target, location).toString();
                    continue;
                }
                if (status < 200 || status >= 300) {
                    throw new IllegalStateException("http_" + status);
                }
                try (InputStream input = connection.getInputStream();
                     ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[16_384];
                    int total = 0;
                    int read;
                    while ((read = input.read(buffer)) >= 0) {
                        if (!isCurrent(seq)) throw new ProfileException("cancelled");
                        total += read;
                        if (total > MAX_PROFILE_BYTES) throw new IllegalStateException("too_large");
                        output.write(buffer, 0, read);
                    }
                    return output.toString(StandardCharsets.UTF_8);
                }
            } finally {
                if (activeDownload == connection) activeDownload = null;
                connection.disconnect();
            }
        }
        throw new IllegalStateException("redirect");
    }

    private void applyCandidate(String raw, boolean persist, String persistUrl, long seq) {
        if (!isCurrent(seq)) return;
        String oldProfile = readPrivate(profileFile);
        String oldConfig = readPrivate(configFile);
        int previousPort = port;
        int candidatePort = port == 0 ? freePort() : port;
        String prepared;
        try {
            prepared = ProxyProfile.sanitize(raw, candidatePort);
        } catch (IllegalArgumentException badProfile) {
            if (isCurrent(seq)) fail("subscription_format");
            return;
        }
        if (!isCurrent(seq)) return;
        phase = "connecting";
        error = "";
        notifyListeners(false);
        try {
            writePrivate(configFile, prepared);
            setupCore(candidatePort);
            if (!isCurrent(seq)) {
                stopCore();
                return;
            }
            port = candidatePort;
            coreRunning = true;
            setWebViewProxyBlocking(candidatePort);
            if (!isCurrent(seq)) {
                clearWebViewProxyBlocking();
                stopCore();
                return;
            }
            if (persist) {
                writePrivate(profileFile, raw);
                configured = true;
                updatedAt = System.currentTimeMillis();
                SharedPreferences.Editor editor = prefs.edit()
                        .putLong(KEY_UPDATED, updatedAt)
                        .putBoolean(KEY_ENABLED, true);
                if (persistUrl != null && !persistUrl.isEmpty()) editor.putString(KEY_URL, persistUrl);
                editor.apply();
            }
            enabled = true;
            phase = "connected";
            notifyListeners(true);
        } catch (Exception failure) {
            if (!isCurrent(seq)) return;
            String failureCode = failure instanceof ProfileException ? ((ProfileException) failure).code : "core";
            if (coreRunning) stopCore();
            coreRunning = false;
            clearWebViewProxyBlocking();
            if (configured && (oldConfig != null || oldProfile != null)) {
                try {
                    int rollbackPort = previousPort > 0 ? previousPort : freePort();
                    String rollbackConfig = (previousPort > 0 && oldConfig != null)
                            ? oldConfig
                            : (oldProfile != null ? ProxyProfile.sanitize(oldProfile, rollbackPort) : null);
                    if (rollbackConfig != null) {
                        writePrivate(configFile, rollbackConfig);
                        setupCore(rollbackPort);
                        if (!isCurrent(seq)) {
                            stopCore();
                            return;
                        }
                        port = rollbackPort;
                        coreRunning = true;
                        setWebViewProxyBlocking(rollbackPort);
                        error = failureCode;
                        phase = "connected";
                        notifyListeners(true);
                        return;
                    }
                } catch (Exception ignored) {
                    // Keep direct playback available even if the old profile also fails.
                }
            }
            port = 0;
            fail(failureCode, true);
        }
    }

    private void startCurrent(boolean refresh) {
        long seq = beginOperation();
        phase = refresh ? "updating" : "connecting";
        error = "";
        lastAttempt = System.currentTimeMillis();
        notifyListeners(false);
        worker.execute(() -> {
            if (!isCurrent(seq)) return;
            if (refresh) {
                downloadThenApply(storedUrl(), true, false, seq);
                return;
            }
            try {
                String raw = readPrivate(profileFile);
                if (raw == null) throw new ProfileException("not_configured");
                applyCandidate(raw, false, null, seq);
            } catch (ProfileException profileError) {
                if (isCurrent(seq)) fail(profileError.code);
            } catch (Exception exception) {
                if (isCurrent(seq)) fail("profile");
            }
        });
    }

    private void setupCore(int localPort) throws Exception {
        String currentGeoStamp = BuildConfig.VERSION_CODE + ":" + BuildConfig.VERSION_NAME;
        String recordedGeoStamp = readPrivate(geoStampFile);
        if (recordedGeoStamp != null) recordedGeoStamp = recordedGeoStamp.trim();
        File geoIp = new File(homeDir, "geoip.metadb");
        File geoSite = new File(homeDir, "geosite.dat");
        boolean refreshGeoIp = needsGeoRefresh(geoIp.isFile(), geoIp.length(), recordedGeoStamp, currentGeoStamp);
        boolean refreshGeoSite = needsGeoRefresh(geoSite.isFile(), geoSite.length(), recordedGeoStamp, currentGeoStamp);
        if (refreshGeoIp) copyAsset("vpn/geoip.metadb", geoIp, true);
        if (refreshGeoSite) copyAsset("vpn/geosite.dat", geoSite, true);
        if (refreshGeoIp || refreshGeoSite) writePrivate(geoStampFile, currentGeoStamp);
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
                ProxyConfig.Builder builder = new ProxyConfig.Builder()
                        .addProxyRule("127.0.0.1:" + localPort);
                for (String bypass : webViewBypassRules()) {
                    builder.addBypassRule(bypass);
                }
                ProxyController.getInstance().setProxyOverride(builder.build(), mainExecutor, latch::countDown);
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

    private void copyAsset(String name, File target, boolean forceOverwrite) throws Exception {
        if (!forceOverwrite && target.isFile() && target.length() > 0) return;
        homeDir.mkdirs();
        File temp = new File(target.getParentFile(), target.getName() + ".tmp");
        try (InputStream input = app.getAssets().open(name);
             OutputStream output = new FileOutputStream(temp)) {
            byte[] buffer = new byte[32_768];
            int read;
            while ((read = input.read(buffer)) >= 0) output.write(buffer, 0, read);
        }
        if (target.exists() && !target.delete()) {
            temp.delete();
            throw new IllegalStateException("asset_write");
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
