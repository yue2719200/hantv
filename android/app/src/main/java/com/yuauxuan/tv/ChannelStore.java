package com.yuauxuan.tv;

import android.content.Context;
import android.util.AtomicFile;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

final class ChannelStore {
    static boolean matchesRule(URL address, JSONArray rules) {
        if (rules == null) return false;
        for (int index = 0; index < rules.length(); index++) {
            JSONObject rule = rules.optJSONObject(index);
            if (rule == null || !address.getHost().equalsIgnoreCase(rule.optString("host"))) continue;
            String path = address.getPath();
            String exact = rule.optString("pathname", null);
            String prefix = rule.optString("pathnamePrefix", null);
            String suffix = rule.optString("pathnameSuffix", null);
            if (exact != null && !path.equals(exact)) continue;
            if (prefix != null && !path.startsWith(prefix)) continue;
            if (suffix != null && !path.endsWith(suffix)) continue;
            if (exact != null || prefix != null || suffix != null) return true;
        }
        return false;
    }

    static boolean supported(URL address, JSONArray rules) {
        String host = address.getHost().toLowerCase(Locale.ROOT);
        String path = address.getPath().toLowerCase(Locale.ROOT);
        if (!Arrays.asList("http","https").contains(address.getProtocol()) || address.getUserInfo() != null) return false;
        if (host.matches("[0-9.]+")) {
            if (!host.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}")) return false;
            try {
                InetAddress ip = InetAddress.getByName(host);
                if (ip.isAnyLocalAddress() || ip.isLoopbackAddress() || ip.isLinkLocalAddress() ||
                    ip.isSiteLocalAddress() || ip.isMulticastAddress()) return false;
                byte[] octets = ip.getAddress();
                int first = octets[0]&255, second = octets[1]&255;
                if (first==0 || first>=224 || first==100 && second>=64 && second<=127 ||
                    first==192 && second==0 || first==198 && (second==18 || second==19 ||
                    second==51 && (octets[2]&255)==100) || first==203 && second==0 && (octets[2]&255)==113) return false;
            } catch (UnknownHostException error) { return false; }
        } else if (!host.matches("[a-z0-9.-]+[.][a-z][a-z0-9-]+") ||
                   host.matches(".*[.](local|localhost|lan|internal|home|arpa)")) return false;
        return path.endsWith(".m3u8") || matchesRule(address, rules);
    }
    static final class Channel {
        final String name;
        final List<String> urls = new ArrayList<>();
        final Map<String,Long> speeds = new java.util.concurrent.ConcurrentHashMap<>();
        Channel(JSONObject value, JSONArray urlRules) throws Exception {
            name = value.getString("displayName") + (value.optBoolean("replay") ? "  ·  轮播" : "");
            JSONArray items = value.getJSONArray("urls");
            if ((items.length() < 1 && !value.optBoolean("pending")) || items.length() > 32 || name.length() > 180) throw new IOException();
            for (int index = 0; index < items.length(); index++) {
                URL address = new URL(items.getString(index));
                if (!supported(address, urlRules)) throw new IOException();
                urls.add(address.toExternalForm());
            }
        }
        long cost(String url) {
            Long time = speeds.get(url);
            return time == null ? 100000 : time;
        }
        List<String> ranked() {
            List<String> copy = new ArrayList<>(urls);
            Collections.sort(copy, (left, right) -> Long.compare(cost(left), cost(right)));
            return copy;
        }
        String state() {
            if (urls.isEmpty()) return "待同步";
            if (speeds.isEmpty()) return "待检测";
            long time = cost(ranked().get(0));
            if (time >= 100000) return speeds.size() == urls.size() ? "未连通" : "检测中";
            return (time > 3500 ? "较慢  " : "有响应  ") + time + " ms";
        }
    }

    final List<Channel> channels = new ArrayList<>();
    final JSONArray urlRules;
    final long created;
    ChannelStore(byte[] bytes) throws Exception {
        JSONObject data = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        if (data.getInt("schema") != 1) throw new IOException();
        created = data.getLong("created");
        urlRules = data.optJSONArray("urlRules");
        JSONArray list = data.getJSONArray("channels");
        if (list.length() < 1 || list.length() > 2000) throw new IOException();
        for (int index = 0; index < list.length(); index++) channels.add(new Channel(list.getJSONObject(index), urlRules));
    }

    static byte[] read(InputStream stream, int limit, boolean partial) throws IOException {
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            while (output.size() < limit) {
                int length = input.read(buffer, 0, Math.min(buffer.length, limit - output.size()));
                if (length < 0) return output.toByteArray();
                output.write(buffer, 0, length);
            }
            if (!partial && input.read() >= 0) throw new IOException();
            return output.toByteArray();
        }
    }

    static AtomicFile cache(Context context) {
        return new AtomicFile(new File(context.getFilesDir(), "channels.json"));
    }

    static ChannelStore load(Context context) throws Exception {
        ChannelStore bundled = new ChannelStore(read(context.getAssets().open("channels.json"), 1048576, false));
        try {
            ChannelStore cached = new ChannelStore(cache(context).readFully());
            return cached.created > bundled.created ? cached : bundled;
        } catch (Exception ignored) {
            return bundled;
        }
    }

    static void save(Context context, byte[] bytes) throws IOException {
        AtomicFile file = cache(context);
        FileOutputStream stream = file.startWrite();
        try {
            stream.write(bytes);
            file.finishWrite(stream);
        } catch (IOException error) {
            file.failWrite(stream);
            throw error;
        }
    }

    static byte[] download(String host, String code) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(host + "/tv").openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(9000);
        connection.setReadTimeout(12000);
        try {
            if (connection.getResponseCode() != 200) throw new IOException();
            byte[] data = read(connection.getInputStream(), 1048576, false);
            byte[] key = MessageDigest.getInstance("SHA-256").digest(code.getBytes(StandardCharsets.UTF_8));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, data, 0, 12));
            return cipher.doFinal(data, 12, data.length - 12);
        } finally { connection.disconnect(); }
    }

    static long probe(String address) {
        long start = android.os.SystemClock.elapsedRealtime();
        try {
            URL target = new URL(address);
            for (int step = 0; step < 4; step++) {
                HttpURLConnection connection = (HttpURLConnection)target.openConnection();
                connection.setConnectTimeout(4500);
                connection.setReadTimeout(5000);
                connection.setInstanceFollowRedirects(false);
                try {
                    int status = connection.getResponseCode();
                    if (status >= 300 && status < 400) {
                        target = new URL(target, connection.getHeaderField("Location"));
                        continue;
                    }
                    if (status != 200 && status != 206) break;
                    byte[] bytes = read(connection.getInputStream(), 4096, true);
                    String text = new String(bytes, StandardCharsets.UTF_8).trim();
                    if (text.startsWith("#EXTM3U")) {
                        String next = null;
                        for (String line : text.split("\n")) {
                            line = line.trim();
                            if (!line.isEmpty() && !line.startsWith("#")) { next = line; break; }
                        }
                        if (next == null) break;
                        target = new URL(target, next);
                    } else {
                        if (step > 0 && bytes.length >= 376 && ((bytes[0] == 71 && bytes[188] == 71) ||
                            text.contains("moof") || text.contains("styp") || text.contains("ftyp") ||
                            (bytes[0] == -1 && (bytes[1] & 240) == 240)))
                            return android.os.SystemClock.elapsedRealtime() - start;
                        break;
                    }
                } finally { connection.disconnect(); }
            }
        } catch (Exception ignored) {}
        return 200000;
    }
}
