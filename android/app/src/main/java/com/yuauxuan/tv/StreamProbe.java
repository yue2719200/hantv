package com.yuauxuan.tv;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import okhttp3.Call;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

final class StreamProbe {
    interface Listener {
        void onResult(int id, String json);
    }

    private static final long TOTAL_TIMEOUT_MS = 6500;
    private static final int MAX_RESOURCES = 10;
    private static final int MAX_DEPTH = 4;
    private static final int MAX_REDIRECTS = 5;
    private static final int MEDIA_SAMPLE_BYTES = 8 * 1024;
    static final int NON_PLAYLIST_SAMPLE_BYTES = 2 * 1024;
    private static final int PLAYLIST_SAMPLE_BYTES = 128 * 1024;
    private static final Pattern BANDWIDTH = Pattern.compile("(?:^|[,:])BANDWIDTH=(\\d+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern RESOLUTION = Pattern.compile("RESOLUTION=(\\d+)x(\\d+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern KEY_METHOD = Pattern.compile("METHOD=([^,]+)", Pattern.CASE_INSENSITIVE);

    private final Supplier<Proxy> proxySupplier;
    private final String userAgent;
    private final Listener listener;
    private final ExecutorService executor;
    private final OkHttpClient client;
    private final Map<Integer, Task> tasks = new ConcurrentHashMap<>();
    private volatile boolean closed;

    StreamProbe(Supplier<Proxy> proxySupplier, String userAgent, Listener listener) {
        this.proxySupplier = proxySupplier;
        this.userAgent = userAgent == null ? "" : userAgent;
        this.listener = listener;
        executor = Executors.newFixedThreadPool(8, runnable -> {
            Thread thread = new Thread(runnable, "hantv-probe");
            thread.setDaemon(true);
            return thread;
        });
        client = new OkHttpClient.Builder()
                .connectTimeout(4, TimeUnit.SECONDS)
                .readTimeout(6, TimeUnit.SECONDS)
                .followRedirects(false)
                .followSslRedirects(false)
                .proxySelector(new ProxySelector() {
                    @Override
                    public List<Proxy> select(URI uri) {
                        return Collections.singletonList(proxySupplier.get());
                    }

                    @Override
                    public void connectFailed(URI uri, SocketAddress address, IOException failure) {
                        // The request reports the failure; no shared state is mutated here.
                    }
                })
                .build();
    }

    void start(int id, String url) {
        if (id <= 0 || closed) return;
        HttpUrl parsed = parseHttp(url);
        if (parsed == null) {
            listener.onResult(id, QuickResult.bad("线路地址无效").json(0));
            return;
        }
        Task task = new Task(id, parsed.toString());
        Task previous = tasks.put(id, task);
        if (previous != null) previous.cancel();
        try {
            executor.execute(() -> run(task));
        } catch (RuntimeException rejected) {
            tasks.remove(id, task);
            if (!closed) listener.onResult(id, QuickResult.unknown("检测服务不可用").json(0));
        }
    }

    void cancel(int id) {
        Task task = tasks.remove(id);
        if (task != null) task.cancel();
    }

    void evictConnections() {
        client.connectionPool().evictAll();
    }

    void close() {
        if (closed) return;
        closed = true;
        for (Task task : tasks.values()) task.cancel();
        tasks.clear();
        executor.shutdownNow();
        client.dispatcher().cancelAll();
        client.dispatcher().executorService().shutdown();
        client.connectionPool().evictAll();
    }

    private void run(Task task) {
        long started = System.nanoTime();
        long deadline = started + TimeUnit.MILLISECONDS.toNanos(TOTAL_TIMEOUT_MS);
        QuickResult result = QuickResult.unknown("本机网络检测失败");
        try {
            result = probeResource(task, task.initialUrl, 0, new HashSet<>(), deadline, false);
        } catch (Canceled ignored) {
            return;
        } catch (RuntimeException failure) {
            result = QuickResult.unknown("本机网络检测失败");
        } finally {
            task.currentCall = null;
        }
        if (task.cancelled || closed) return;
        tasks.remove(task.id, task);
        long elapsed = Math.max(0, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started));
        listener.onResult(task.id, result.json(elapsed));
    }

    private QuickResult probeResource(
            Task task,
            String url,
            int depth,
            Set<String> visited,
            long deadline,
            boolean encryptedLeaf
    ) throws Canceled {
        if (task.cancelled || closed) throw new Canceled();
        if (depth > MAX_DEPTH) return QuickResult.bad("清单嵌套层级过多");
        if (!visited.add(url)) return QuickResult.bad("跳转层级循环");
        if (task.resources >= MAX_RESOURCES) return QuickResult.bad("跳转层级过多");
        task.resources++;

        Sample sample = fetch(task, url, deadline);
        if (!sample.ok) return QuickResult.from(sample);
        if (sample.empty()) return QuickResult.bad("内容为空");

        String text = sample.text();
        if (sample.isHls()) {
            Playlist playlist = parsePlaylist(text, sample.url, sample.truncated);
            if (!playlist.master && playlist.uris.isEmpty()) {
                return QuickResult.bad("清单没有可播放地址");
            }
            if (playlist.master && playlist.links.isEmpty()) {
                return QuickResult.bad("清单没有可播放地址");
            }
            List<String> candidates = playlist.master
                    ? masterCandidates(playlist.links)
                    : mediaCandidates(playlist.uris);
            if (candidates.isEmpty()) return QuickResult.bad("清单没有可播放地址");
            QuickResult firstFailure = null;
            for (String candidate : candidates) {
                QuickResult result = probeResource(
                        task,
                        candidate,
                        depth + 1,
                        visited,
                        deadline,
                        !playlist.master && playlist.encrypted
                );
                if ("ok".equals(result.state)) return result;
                if (firstFailure == null) firstFailure = result;
                if (task.cancelled || closed) throw new Canceled();
            }
            return firstFailure == null ? QuickResult.bad("清单没有可播放地址") : firstFailure;
        }
        if (text.contains("<MPD")) return QuickResult.unknown("DASH");
        if (looksLikeMedia(sample.bytes)) return QuickResult.ok();
        if (encryptedLeaf) return QuickResult.unknown("加密直播流");
        return QuickResult.bad(sample.looksLikeHtml() ? "返回网页而非直播流" : "内容不是直播流");
    }

    private Sample fetch(Task task, String initialUrl, long deadline) throws Canceled {
        String target = initialUrl;
        Set<String> redirects = new HashSet<>();
        for (int redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
            if (task.cancelled || closed) throw new Canceled();
            if (!redirects.add(target)) return Sample.failure("跳转层级循环");
            HttpUrl parsed = parseHttp(target);
            if (parsed == null) return Sample.failure("清单地址无效");
            long remainingMs = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
            if (remainingMs <= 0) return Sample.failure("检测超时");
            Request.Builder request = new Request.Builder()
                    .url(parsed)
                    .header("Accept", "*/*")
                    .header("Cache-Control", "no-cache")
                    .get();
            if (!userAgent.isEmpty()) request.header("User-Agent", userAgent);
            Call call = client.newCall(request.build());
            task.currentCall = call;
            if (task.cancelled || closed) {
                call.cancel();
                throw new Canceled();
            }
            call.timeout().timeout(remainingMs, TimeUnit.MILLISECONDS);
            try (Response response = call.execute()) {
                if (response.isRedirect()) {
                    if (redirect == MAX_REDIRECTS) return Sample.failure("跳转层级过多");
                    String location = response.header("Location");
                    if (location == null || location.trim().isEmpty()) {
                        return Sample.failure("HTTP " + response.code());
                    }
                    HttpUrl base = response.request().url();
                    HttpUrl next = base.resolve(location.trim());
                    if (next == null || !next.isHttps() && !"http".equalsIgnoreCase(next.scheme())) {
                        return Sample.failure("清单协议不支持");
                    }
                    target = next.toString();
                    continue;
                }
                if (!response.isSuccessful()) return Sample.failure("HTTP " + response.code());
                ResponseBody body = response.body();
                if (body == null) return Sample.failure("未返回内容");
                ReadSample readSample = readSample(task, body.byteStream(), deadline);
                if (task.cancelled || closed) throw new Canceled();
                if (readSample.bytes.length == 0 && System.nanoTime() >= deadline) return Sample.failure("检测超时");
                return Sample.success(response.request().url().toString(), readSample.bytes, readSample.truncated);
            } catch (SocketTimeoutException timeout) {
                if (task.cancelled || closed) throw new Canceled();
                return Sample.failure("检测超时");
            } catch (UnknownHostException host) {
                if (task.cancelled || closed) throw new Canceled();
                return Sample.unknown("本机网络检测失败");
            } catch (IOException error) {
                if (task.cancelled || closed || call.isCanceled()) {
                    if (task.cancelled || closed) throw new Canceled();
                    return Sample.failure("检测超时");
                }
                return Sample.unknown("本机网络检测失败");
            } finally {
                if (task.currentCall == call) task.currentCall = null;
            }
        }
        return Sample.failure("跳转层级过多");
    }

    private ReadSample readSample(Task task, InputStream stream, long deadline) throws IOException, Canceled {
        ByteArrayOutputStream output = new ByteArrayOutputStream(MEDIA_SAMPLE_BYTES);
        byte[] buffer = new byte[MEDIA_SAMPLE_BYTES];
        byte[] prefixBytes = new byte[16];
        int prefixLength = 0;
        boolean prefixChecked = false;
        boolean playlistPrefix = false;
        int total = 0;
        boolean reachedEof = false;
        while (total < PLAYLIST_SAMPLE_BYTES) {
            if (task.cancelled || closed) throw new Canceled();
            if (System.nanoTime() >= deadline) break;
            int wanted = Math.min(buffer.length, PLAYLIST_SAMPLE_BYTES - total);
            int read = stream.read(buffer, 0, wanted);
            if (read < 0) {
                reachedEof = true;
                break;
            }
            if (read == 0) continue;
            if (prefixLength < prefixBytes.length) {
                int copy = Math.min(prefixBytes.length - prefixLength, read);
                System.arraycopy(buffer, 0, prefixBytes, prefixLength, copy);
                prefixLength += copy;
            }
            output.write(buffer, 0, read);
            total += read;
            if (!prefixChecked && prefixLength >= 16) {
                prefixChecked = true;
                playlistPrefix = looksLikePlaylistPrefix(prefixBytes, prefixLength);
            }
            if (prefixChecked && !playlistPrefix && total >= NON_PLAYLIST_SAMPLE_BYTES) {
                break;
            }
        }
        return new ReadSample(output.toByteArray(), !reachedEof && total >= PLAYLIST_SAMPLE_BYTES);
    }

    private static boolean looksLikePlaylistPrefix(byte[] bytes, int length) {
        int count = Math.min(bytes.length, Math.min(length, 16));
        String prefix = new String(bytes, 0, count, java.nio.charset.StandardCharsets.ISO_8859_1);
        if (prefix.startsWith("\u00ef\u00bb\u00bf")) prefix = prefix.substring(Math.min(3, prefix.length()));
        return prefix.trim().startsWith("#");
    }

    static Playlist parsePlaylist(String text, String baseUrl) {
        return parsePlaylist(text, baseUrl, false);
    }

    static Playlist parsePlaylist(String text, String baseUrl, boolean truncated) {
        String normalized = text.replace("\uFEFF", "").trim();
        Playlist playlist = new Playlist();
        if (!normalized.startsWith("#EXTM3U")) return playlist;
        String[] lines = normalized.split("\\r?\\n");
        int lineCount = truncated && lines.length > 1 ? lines.length - 1 : lines.length;
        playlist.master = normalized.toUpperCase(Locale.ROOT).contains("#EXT-X-STREAM-INF");
        if (playlist.master) {
            for (int index = 0; index < lineCount; index++) {
                String line = lines[index].trim();
                if (!line.toUpperCase(Locale.ROOT).startsWith("#EXT-X-STREAM-INF")) continue;
                String uri = nextPlaylistUri(lines, index + 1, lineCount);
                HttpUrl resolved = resolveHttp(baseUrl, uri);
                if (resolved == null) continue;
                long bandwidth = number(BANDWIDTH, line);
                Matcher resolution = RESOLUTION.matcher(line);
                int height = resolution.find() ? safeInt(resolution.group(2)) : 0;
                long score = Math.min(999_999_999L, bandwidth) + (long) height * 1_000_000_000L;
                playlist.links.put(resolved.toString(), score);
            }
        } else {
            for (int index = 0; index < lineCount; index++) {
                String line = lines[index].trim();
                if (line.startsWith("#EXT-X-KEY:")) {
                    Matcher method = KEY_METHOD.matcher(line);
                    if (method.find() && !"NONE".equalsIgnoreCase(method.group(1).trim())) {
                        playlist.encrypted = true;
                    }
                    continue;
                }
                if (line.isEmpty() || line.startsWith("#")) continue;
                HttpUrl resolved = resolveHttp(baseUrl, line);
                if (resolved != null) playlist.uris.add(resolved.toString());
            }
        }
        return playlist;
    }

    private static String nextPlaylistUri(String[] lines, int from, int limit) {
        for (int index = from; index < limit; index++) {
            String line = lines[index].trim();
            if (!line.isEmpty() && !line.startsWith("#")) return line;
        }
        return "";
    }

    private static HttpUrl resolveHttp(String baseUrl, String candidate) {
        if (candidate == null || candidate.isEmpty()) return null;
        HttpUrl base = HttpUrl.parse(baseUrl);
        if (base == null) return null;
        HttpUrl resolved = base.resolve(candidate);
        if (resolved == null) return null;
        return resolved.isHttps() || "http".equalsIgnoreCase(resolved.scheme()) ? resolved : null;
    }

    private static HttpUrl parseHttp(String value) {
        if (value == null || value.length() < 7 || value.length() > 4096) return null;
        HttpUrl parsed = HttpUrl.parse(value);
        if (parsed == null) return null;
        return parsed.isHttps() || "http".equalsIgnoreCase(parsed.scheme()) ? parsed : null;
    }

    private static List<String> masterCandidates(Map<String, Long> links) {
        List<Map.Entry<String, Long>> entries = new ArrayList<>(links.entrySet());
        entries.sort(Map.Entry.<String, Long>comparingByValue(Comparator.reverseOrder()));
        List<String> result = new ArrayList<>();
        for (Map.Entry<String, Long> entry : entries) {
            result.add(entry.getKey());
            if (result.size() == 3) break;
        }
        return result;
    }

    static List<String> mediaCandidates(List<String> uris) {
        List<String> result = new ArrayList<>();
        for (int index = uris.size() - 1; index >= 0 && result.size() < 2; index--) {
            result.add(uris.get(index));
        }
        return result;
    }

    static boolean looksLikeMedia(byte[] bytes) {
        if (bytes == null || bytes.length < 3) return false;
        if (bytes[0] == 'F' && bytes[1] == 'L' && bytes[2] == 'V') return true;
        if (bytes[0] == 'I' && bytes[1] == 'D' && bytes[2] == '3') return true;
        if ((bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xF6) == 0xF0) return true;
        if (bytes.length >= 4 && bytes[0] == 0x1a && bytes[1] == 0x45 && bytes[2] == (byte)0xdf && bytes[3] == (byte)0xa3) {
            return true;
        }
        if (bytes.length >= 377) {
            int maxOffset = Math.min(187, bytes.length - 377);
            for (int offset = 0; offset <= maxOffset; offset++) {
                if (bytes[offset] == 0x47 && bytes[offset + 188] == 0x47 && bytes[offset + 376] == 0x47) {
                    return true;
                }
            }
        } else if (bytes.length >= 189) {
            int maxOffset = Math.min(187, bytes.length - 189);
            for (int offset = 0; offset <= maxOffset; offset++) {
                if (bytes[offset] == 0x47 && bytes[offset + 188] == 0x47) {
                    return true;
                }
            }
        }
        if (bytes.length < 12) return false;
        String head = new String(bytes, 0, Math.min(bytes.length, 96), java.nio.charset.StandardCharsets.ISO_8859_1);
        return head.contains("ftyp") || head.contains("moof") || head.contains("styp");
    }

    private static long number(Pattern pattern, String text) {
        Matcher matcher = pattern.matcher(text);
        if (!matcher.find()) return 0;
        try {
            return Long.parseLong(matcher.group(1));
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }

    private static int safeInt(String value) {
        try {
            return Math.max(0, Integer.parseInt(value));
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }

    private static String quote(String value) {
        if (value == null) return "null";
        StringBuilder escaped = new StringBuilder(value.length() + 16).append('"');
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            switch (character) {
                case '"': escaped.append("\\\""); break;
                case '\\': escaped.append("\\\\"); break;
                case '\b': escaped.append("\\b"); break;
                case '\f': escaped.append("\\f"); break;
                case '\n': escaped.append("\\n"); break;
                case '\r': escaped.append("\\r"); break;
                case '\t': escaped.append("\\t"); break;
                default:
                    if (character < 0x20) escaped.append(String.format(Locale.ROOT, "\\u%04x", (int)character));
                    else escaped.append(character);
            }
        }
        return escaped.append('"').toString();
    }

    private static final class QuickResult {
        final String state;
        final int ms;
        final String reason;

        QuickResult(String state, int ms, String reason) {
            this.state = state;
            this.ms = ms;
            this.reason = reason;
        }

        static QuickResult ok() {
            return new QuickResult("ok", 0, "");
        }

        static QuickResult bad(String reason) {
            return new QuickResult("bad", 0, reason);
        }

        static QuickResult unknown(String reason) {
            return new QuickResult("unknown", 0, reason);
        }

        static QuickResult from(Sample sample) {
            return "unknown".equals(sample.state) ? unknown(sample.reason) : bad(sample.reason);
        }

        String json(long elapsedMs) {
            StringBuilder out = new StringBuilder(96);
            out.append("{\"state\":").append(quote(state));
            if ("ok".equals(state)) {
                out.append(",\"ms\":").append(Math.min(Integer.MAX_VALUE, Math.max(0, elapsedMs)));
            } else if (reason != null && !reason.isEmpty()) {
                out.append(",\"reason\":").append(quote(reason));
            }
            return out.append('}').toString();
        }
    }

    static final class Playlist {
        boolean master;
        boolean encrypted;
        final Map<String, Long> links = new LinkedHashMap<>();
        final List<String> uris = new ArrayList<>();
    }

    private static final class ReadSample {
        final byte[] bytes;
        final boolean truncated;

        ReadSample(byte[] bytes, boolean truncated) {
            this.bytes = bytes;
            this.truncated = truncated;
        }
    }

    private static final class Sample {
        final boolean ok;
        final String state;
        final String reason;
        final String url;
        final byte[] bytes;
        final boolean truncated;

        Sample(boolean ok, String state, String reason, String url, byte[] bytes, boolean truncated) {
            this.ok = ok;
            this.state = state;
            this.reason = reason;
            this.url = url;
            this.bytes = bytes;
            this.truncated = truncated;
        }

        static Sample success(String url, byte[] bytes, boolean truncated) {
            return new Sample(true, "ok", "", url, bytes, truncated);
        }

        static Sample failure(String reason) {
            return new Sample(false, "bad", reason, "", new byte[0], false);
        }

        static Sample unknown(String reason) {
            return new Sample(false, "unknown", reason, "", new byte[0], false);
        }

        boolean empty() {
            return bytes.length == 0;
        }

        String text() {
            return new String(bytes, java.nio.charset.StandardCharsets.UTF_8).replace("\uFEFF", "").trim();
        }

        boolean isHls() {
            return text().startsWith("#EXTM3U");
        }

        boolean looksLikeHtml() {
            String head = text().toLowerCase(Locale.ROOT);
            return head.startsWith("<!doctype html") || head.startsWith("<html");
        }
    }

    private final class Task {
        final int id;
        final String initialUrl;
        volatile boolean cancelled;
        volatile Call currentCall;
        int resources;

        Task(int id, String initialUrl) {
            this.id = id;
            this.initialUrl = initialUrl;
        }

        void cancel() {
            cancelled = true;
            Call call = currentCall;
            if (call != null) call.cancel();
        }
    }

    private static final class Canceled extends Exception {
    }
}
