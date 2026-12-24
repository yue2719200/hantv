package com.yuauxuan.tv;

import androidx.media3.common.MimeTypes;
import org.junit.Test;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.Assert.*;

public class HanTvCoreUnitTest {
    @Test
    public void proxyProfileSanitizeStripsModeAndOnlyDnsListen() {
        String raw = ""
                + "port: 7890\n"
                + "mode: global\n"
                + "listeners:\n"
                + "  - name: mixed-in\n"
                + "    type: mixed\n"
                + "    port: 7891\n"
                + "dns:\n"
                + "  enable: true\n"
                + "  listen: 0.0.0.0:1053\n"
                + "proxies:\n"
                + "  - name: node-a\n"
                + "    type: ss\n"
                + "    listen: custom-kept\n"
                + "proxy-groups:\n"
                + "  - name: Proxy\n"
                + "    type: select\n"
                + "    proxies: [node-a]\n";

        String sanitized = ProxyProfile.sanitize(raw, 18888);
        assertFalse(sanitized.contains("mode: global"));
        assertTrue(sanitized.contains("mode: rule"));
        assertFalse(sanitized.contains("0.0.0.0:1053"));
        assertFalse(sanitized.contains("listeners:"));
        assertTrue(sanitized.contains("listen: custom-kept"));
        assertTrue(sanitized.contains("mixed-port: 18888"));
        assertTrue(sanitized.contains("bind-address: 127.0.0.1"));
        assertTrue(sanitized.contains("allow-lan: false"));
    }

    @Test
    public void extractIkuuuSubscriptionUnwrapsClashDeepLinks() {
        String deepLink = "clash://install-config?url=https%3A%2F%2Fikuuu.example.invalid%2Flink%2Fabc%3Fclash%3D1";
        assertEquals(
                "https://ikuuu.example.invalid/link/abc?clash=1",
                ProxyProfile.extractIkuuuSubscription(deepLink)
        );
        String mihomoLink = "mihomo://install-config?url=https%3A%2F%2Fsub.ikuuu.example.invalid%2Fsub%2Ftoken%3D123";
        assertEquals(
                "https://sub.ikuuu.example.invalid/sub/token=123",
                ProxyProfile.extractIkuuuSubscription(mihomoLink)
        );
        assertNull(ProxyProfile.extractIkuuuSubscription("http://ikuuu.example.invalid/sub/token=123"));
        assertNull(ProxyProfile.extractIkuuuSubscription("https://other.example.invalid/sub/token=123"));
    }

    @Test
    public void proxyCoreDownloadPortsFallsBackToDirectWhenRunning() {
        assertArrayEquals(new int[]{17890, 0}, ProxyCore.downloadPorts(true, 17890));
        assertArrayEquals(new int[]{0}, ProxyCore.downloadPorts(false, 17890));
        assertArrayEquals(new int[]{0}, ProxyCore.downloadPorts(true, 0));
    }

    @Test
    public void proxyCoreGuardsOperationSequenceLanBypassAndGeoStamp() {
        assertFalse(ProxyCore.shouldAbortOperation(5L, 5L));
        assertTrue(ProxyCore.shouldAbortOperation(6L, 5L));

        List<String> bypass = ProxyCore.webViewBypassRules();
        assertTrue(bypass.contains("<local>"));
        assertTrue(bypass.contains("192.168.0.0/16"));
        assertTrue(bypass.contains("10.0.0.0/8"));
        assertTrue(bypass.contains("172.16.0.0/12"));
        assertTrue(bypass.contains("appassets.androidplatform.net"));

        assertTrue(ProxyCore.needsGeoRefresh(false, 0, "19:0.5.7", "19:0.5.7"));
        assertTrue(ProxyCore.needsGeoRefresh(true, 0, "19:0.5.7", "19:0.5.7"));
        assertTrue(ProxyCore.needsGeoRefresh(true, 4096, "18:0.5.6", "19:0.5.7"));
        assertFalse(ProxyCore.needsGeoRefresh(true, 4096, "19:0.5.7", "19:0.5.7"));
    }

    @Test
    public void streamProbeDropsTruncatedLastLineAndSniffsShiftedTsAndId3Adts() {
        assertTrue(StreamProbe.NON_PLAYLIST_SAMPLE_BYTES >= 564);
        String truncated = "#EXTM3U\n#EXTINF:4,\nseg1.ts\n#EXTINF:4,\nseg2.ts\n#EXTINF:4,\nseg3.ts\n#EXTINF:4,\nseg4-cut";
        StreamProbe.Playlist parsed = StreamProbe.parsePlaylist(truncated, "https://example.invalid/live/index.m3u8", true);
        List<String> candidates = StreamProbe.mediaCandidates(parsed.uris);
        assertEquals(2, candidates.size());
        assertEquals("https://example.invalid/live/seg3.ts", candidates.get(0));
        assertEquals("https://example.invalid/live/seg2.ts", candidates.get(1));

        assertTrue(StreamProbe.looksLikeMedia(new byte[]{'I', 'D', '3', 4, 0}));
        assertTrue(StreamProbe.looksLikeMedia(new byte[]{(byte) 0xFF, (byte) 0xF1, 0x50, (byte) 0x80}));

        byte[] shiftedTs = new byte[600];
        shiftedTs[187] = 0x47;
        shiftedTs[187 + 188] = 0x47;
        shiftedTs[187 + 376] = 0x47;
        assertTrue(StreamProbe.looksLikeMedia(shiftedTs));

        byte[] html = "<!doctype html><html><body>404</body></html>".getBytes(StandardCharsets.UTF_8);
        assertFalse(StreamProbe.looksLikeMedia(html));
    }

    @Test
    public void livePlayerResolveMimeTypeLeavesAutoSniffable() {
        assertEquals(MimeTypes.APPLICATION_M3U8, LivePlayer.resolveMimeType("/live/channel.m3u8", "auto"));
        assertEquals(MimeTypes.APPLICATION_M3U8, LivePlayer.resolveMimeType("/stream", "hls"));
        assertEquals(MimeTypes.APPLICATION_MPD, LivePlayer.resolveMimeType("/live/stream.mpd", "auto"));
        assertNull(LivePlayer.resolveMimeType("/live/no-extension", "auto"));
        assertNull(LivePlayer.resolveMimeType("/live/stream.ts", "file"));
    }
}
