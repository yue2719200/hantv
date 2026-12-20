package com.yuauxuan.tv;

import java.net.URI;
import java.util.Locale;
import java.util.Set;

final class ProxyProfile {
    private static final Set<String> MANAGED_KEYS = Set.of(
            "port", "socks-port", "mixed-port", "redir-port", "tproxy-port",
            "allow-lan", "bind-address", "external-controller",
            "external-controller-tls", "external-ui", "external-ui-name",
            "external-ui-url", "secret", "tun", "log-level", "ipv6"
    );

    private ProxyProfile() {
    }

    static String validateSubscriptionUrl(String value) {
        if (value == null) return null;
        String url = value.trim();
        if (url.isEmpty() || url.length() > 4096) return null;
        try {
            URI uri = new URI(url);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return null;
            String host = uri.getHost();
            if (host == null || host.isBlank() || uri.getUserInfo() != null) return null;
            return uri.toASCIIString();
        } catch (Exception ignored) {
            return null;
        }
    }

    static boolean looksLikeMihomo(String value) {
        if (value == null) return false;
        String text = normalize(value);
        boolean hasProxy = text.matches("(?s).*(^|\\n)proxies\\s*:.*");
        boolean hasGroup = text.matches("(?s).*(^|\\n)proxy-groups\\s*:.*");
        boolean hasProvider = text.matches("(?s).*(^|\\n)proxy-providers\\s*:.*");
        return (hasProxy || hasProvider) && hasGroup;
    }

    static String sanitize(String raw, int port) {
        if (!looksLikeMihomo(raw)) throw new IllegalArgumentException("subscription_format");
        String text = normalize(raw);
        String[] lines = text.split("\\n", -1);
        StringBuilder result = new StringBuilder(text.length() + 160);
        boolean skipping = false;
        for (String line : lines) {
            boolean topLevel = !line.isEmpty() && !Character.isWhitespace(line.charAt(0));
            if (topLevel) {
                String key = keyOf(line);
                skipping = MANAGED_KEYS.contains(key.toLowerCase(Locale.ROOT));
                if (skipping) continue;
            } else if (skipping) {
                continue;
            }
            // A subscription's DNS listener is unused by the local HTTP proxy.
            if (line.matches("^\\s+listen\\s*:.*")) continue;
            result.append(line).append('\n');
        }
        result.append("\nmixed-port: ").append(port).append('\n')
                .append("allow-lan: false\n")
                .append("bind-address: 127.0.0.1\n")
                .append("mode: rule\n")
                .append("log-level: warning\n")
                .append("ipv6: false\n");
        String prepared = result.toString();
        if (!looksLikeMihomo(prepared)) throw new IllegalArgumentException("subscription_format");
        return prepared;
    }

    private static String normalize(String value) {
        String text = value.replace("\r\n", "\n").replace('\r', '\n');
        if (!text.isEmpty() && text.charAt(0) == '\ufeff') text = text.substring(1);
        return text;
    }

    private static String keyOf(String line) {
        int end = line.indexOf(':');
        return end <= 0 ? "" : line.substring(0, end).trim();
    }
}
