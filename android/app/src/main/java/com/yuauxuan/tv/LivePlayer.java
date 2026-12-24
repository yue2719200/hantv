package com.yuauxuan.tv;

import android.graphics.Color;
import android.net.Uri;
import android.view.TextureView;
import android.view.View;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;

import org.json.JSONArray;
import org.json.JSONObject;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;

final class LivePlayer {
    private final FrameLayout surface;
    private final TextureView texture;
    private final WebView page;
    private final OkHttpClient httpClient;
    private final OkHttpDataSource.Factory network;
    private ExoPlayer engine;
    private final List<TrackChoice> videoChoices = new ArrayList<>();
    private final List<TrackChoice> audioChoices = new ArrayList<>();
    private double aspect = 16.0 / 9;
    private boolean crop;
    private int lastLeft = Integer.MIN_VALUE;
    private int lastTop = Integer.MIN_VALUE;
    private int lastWidth = -1;
    private int lastHeight = -1;
    private boolean lastCrop;
    private int generation;
    private boolean resumeAfterBackground;

    private static final class TrackChoice {
        final TrackGroup group;
        final int trackIndex;

        TrackChoice(TrackGroup group, int trackIndex) {
            this.group = group;
            this.trackIndex = trackIndex;
        }
    }

    LivePlayer(FrameLayout root, WebView page, ProxyCore proxy) {
        this.page = page;
        surface = new FrameLayout(root.getContext());
        surface.setBackgroundColor(Color.BLACK);
        texture = new TextureView(root.getContext());
        surface.addView(texture);
        surface.setVisibility(View.GONE);
        root.addView(surface, 0);
        httpClient = new OkHttpClient.Builder()
                .connectTimeout(6, TimeUnit.SECONDS).readTimeout(9, TimeUnit.SECONDS)
                .proxySelector(new ProxySelector() {
                    public List<Proxy> select(URI uri) {
                        return Collections.singletonList(proxy.playbackProxy());
                    }
                    public void connectFailed(URI uri, SocketAddress address, IOException failure) {}
                }).build();
        network = new OkHttpDataSource.Factory(httpClient).setUserAgent(page.getSettings().getUserAgentString());
    }

    void evictConnections() {
        httpClient.connectionPool().evictAll();
    }

    static String resolveMimeType(String path, String kind) {
        String lower = path == null ? "" : path.toLowerCase(Locale.ROOT);
        if ("dash".equals(kind) || lower.endsWith(".mpd")) return MimeTypes.APPLICATION_MPD;
        if ("hls".equals(kind) || lower.endsWith(".m3u8")) return MimeTypes.APPLICATION_M3U8;
        return null;
    }

    void position(int left, int top, int width, int height, boolean fill) {
        if (width <= 0 || height <= 0) return;
        if (left == lastLeft && top == lastTop && width == lastWidth && height == lastHeight && fill == lastCrop) {
            return;
        }
        lastLeft = left;
        lastTop = top;
        lastWidth = width;
        lastHeight = height;
        lastCrop = fill;
        FrameLayout.LayoutParams bounds = new FrameLayout.LayoutParams(width, height);
        bounds.leftMargin = left;
        bounds.topMargin = top;
        surface.setLayoutParams(bounds);
        crop = fill;
        resize();
    }

    private void resize() {
        int width = surface.getLayoutParams().width;
        int height = surface.getLayoutParams().height;
        if (width <= 0 || height <= 0) return;
        if ((width > height * aspect) != crop) width = (int)Math.round(height * aspect);
        else height = (int)Math.round(width / aspect);
        texture.setLayoutParams(new FrameLayout.LayoutParams(width, height, android.view.Gravity.CENTER));
    }

    void start(int token, String url, String kind) {
        stopPlayback();
        generation = token;
        Uri uri = Uri.parse(url);
        if (!"https".equalsIgnoreCase(uri.getScheme()) && !"http".equalsIgnoreCase(uri.getScheme())) {
            send(token, "error", "protocol");
            return;
        }
        try {
            ensureEngine();
            surface.setVisibility(View.VISIBLE);
            texture.setAlpha(0);
            engine.setVideoTextureView(texture);
            MediaItem.Builder item = new MediaItem.Builder().setUri(uri);
            String mimeType = resolveMimeType(uri.getPath(), kind);
            if (mimeType != null) item.setMimeType(mimeType);
            engine.setMediaItem(item.build());
            engine.prepare();
            engine.play();
        } catch (RuntimeException failure) {
            if (engine != null) {
                engine.stop();
                engine.clearMediaItems();
            }
            surface.setVisibility(View.GONE);
            send(token, "error", "decoder");
        }
    }

    private void ensureEngine() {
        if (engine != null) return;
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(page.getContext())
                .setEnableDecoderFallback(true);
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(8_000, 24_000, 1_000, 2_000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();
        engine = new ExoPlayer.Builder(page.getContext(), renderers)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(network))
                .setLoadControl(loadControl)
                .setHandleAudioBecomingNoisy(true)
                .build();
        engine.setAudioAttributes(AudioAttributes.DEFAULT, true);
        engine.addListener(new Player.Listener() {
            public void onVideoSizeChanged(VideoSize size) {
                if (generation < 0 || size.height <= 0 || size.width <= 0) return;
                aspect = (double)size.width * size.pixelWidthHeightRatio / size.height;
                resize();
            }
            public void onRenderedFirstFrame() {
                if (generation < 0 || engine == null) return;
                texture.setAlpha(1);
                emit("frame", String.valueOf(engine.getVideoSize().height));
            }
            public void onIsPlayingChanged(boolean playing) {
                if (playing && texture.getAlpha() == 1) emit("resume", "");
            }
            public void onPlayWhenReadyChanged(boolean ready, int reason) {
                emit(ready ? "pending" : "pause", "");
            }
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_BUFFERING && engine != null && engine.getPlayWhenReady())
                    emit("pending", "");
                if (state == Player.STATE_ENDED) emit("error", "ended");
            }
            public void onTracksChanged(Tracks tracks) {
                publishTracks(tracks);
                if (generation >= 0 && tracks.containsType(C.TRACK_TYPE_VIDEO)
                        && !tracks.isTypeSupported(C.TRACK_TYPE_VIDEO))
                    emit("error", "decoder");
            }
            public void onPlayerError(PlaybackException error) {
                if (generation < 0) return;
                for (Throwable cause = error; cause != null; cause = cause.getCause()) {
                    if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                        emit("error", "HTTP " + ((HttpDataSource.InvalidResponseCodeException)cause).responseCode);
                        return;
                    }
                }
                emit("error", error.getErrorCodeName());
            }
        });
    }

    private void publishTracks(Tracks tracks) {
        if (generation < 0) return;
        List<TrackChoice> nextVideo = new ArrayList<>();
        List<TrackChoice> nextAudio = new ArrayList<>();
        JSONArray videos = new JSONArray();
        JSONArray audios = new JSONArray();
        for (Tracks.Group group : tracks.getGroups()) {
            int type = group.getType();
            if (type != C.TRACK_TYPE_VIDEO && type != C.TRACK_TYPE_AUDIO) continue;
            for (int index = 0; index < group.length; index++) {
                if (!group.isTrackSupported(index)) continue;
                Format format = group.getTrackFormat(index);
                TrackChoice choice = new TrackChoice(group.getMediaTrackGroup(), index);
                try {
                    JSONObject item = new JSONObject();
                    item.put("id", (type == C.TRACK_TYPE_VIDEO ? nextVideo : nextAudio).size() + 1);
                    item.put("selected", group.isSelected() && group.isTrackSelected(index));
                    if (type == C.TRACK_TYPE_VIDEO) {
                        if (format.height <= 0) continue;
                        nextVideo.add(choice);
                        item.put("height", format.height);
                        item.put("bitrate", Math.max(0, format.bitrate));
                        videos.put(item);
                    } else {
                        nextAudio.add(choice);
                        item.put("label", trackLabel(format));
                        item.put("language", format.language == null ? "" : format.language);
                        item.put("channels", format.channelCount);
                        audios.put(item);
                    }
                } catch (Exception ignored) {
                    // An optional track with incomplete metadata must not stop playback.
                }
            }
        }
        videoChoices.clear();
        videoChoices.addAll(nextVideo);
        audioChoices.clear();
        audioChoices.addAll(nextAudio);
        emit("levels", videos.toString());
        emit("audios", audios.toString());
    }

    private String trackLabel(Format format) {
        String label = format.label;
        if (label == null || label.trim().isEmpty()) label = format.language;
        if (label == null || "und".equalsIgnoreCase(label.trim())) label = "";
        if (label.isEmpty() && format.channelCount > 0) label = format.channelCount + "ch";
        return label.trim();
    }

    private void emit(String event, String value) {
        if (generation >= 0) send(generation, event, value);
    }

    private void send(int token, String event, String value) {
        if (generation != token) return;
        page.evaluateJavascript("window.liveEvent?.(" + token + "," + JSONObject.quote(event)
                + "," + JSONObject.quote(value) + ")", null);
    }

    void command(String action, int value) {
        if ("stop".equals(action)) {
            stopPlayback();
            return;
        }
        if (engine == null) return;
        switch (action) {
            case "pause": engine.pause(); break;
            case "play": engine.play(); break;
            case "live": engine.seekToDefaultPosition(); engine.play(); break;
            case "quality":
                selectTrack(videoChoices, C.TRACK_TYPE_VIDEO, value);
                break;
            case "audio":
                selectTrack(audioChoices, C.TRACK_TYPE_AUDIO, value);
                break;
        }
    }

    private void selectTrack(List<TrackChoice> choices, int type, int id) {
        if (engine == null) return;
        TrackSelectionParameters.Builder parameters = engine.getTrackSelectionParameters().buildUpon()
                .clearOverridesOfType(type);
        if (id > 0 && id <= choices.size()) {
            TrackChoice choice = choices.get(id - 1);
            parameters.setOverrideForType(new TrackSelectionOverride(choice.group, choice.trackIndex));
        }
        if (type == C.TRACK_TYPE_VIDEO) {
            parameters.setMaxVideoSize(Integer.MAX_VALUE, Integer.MAX_VALUE);
        }
        engine.setTrackSelectionParameters(parameters.build());
    }

    boolean pauseForBackground() {
        if (engine == null || generation < 0) return false;
        int state = engine.getPlaybackState();
        resumeAfterBackground = engine.getPlayWhenReady()
                && state != Player.STATE_IDLE && state != Player.STATE_ENDED;
        if (resumeAfterBackground) engine.pause();
        return resumeAfterBackground;
    }

    void resumeAfterBackground() {
        if (!resumeAfterBackground) return;
        resumeAfterBackground = false;
        if (engine != null && generation >= 0) engine.play();
    }

    private void stopPlayback() {
        generation = -1;
        resumeAfterBackground = false;
        videoChoices.clear();
        audioChoices.clear();
        texture.setAlpha(0);
        surface.setVisibility(View.GONE);
        if (engine != null) {
            TrackSelectionParameters resetTracks = engine.getTrackSelectionParameters().buildUpon()
                    .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                    .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                    .build();
            engine.setTrackSelectionParameters(resetTracks);
            engine.stop();
            engine.clearMediaItems();
        }
    }

    void close() {
        stopPlayback();
        if (engine != null) {
            engine.release();
            engine = null;
        }
        httpClient.dispatcher().cancelAll();
        httpClient.dispatcher().executorService().shutdown();
        httpClient.connectionPool().evictAll();
    }
}
