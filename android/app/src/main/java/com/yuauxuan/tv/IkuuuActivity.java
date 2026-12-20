package com.yuauxuan.tv;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Locale;

/**
 * Opens the official iKuuu login page so the account password never passes
 * through this app. Only the Clash/Mihomo subscription link is returned.
 */
public class IkuuuActivity extends Activity {
    static final String EXTRA_SUBSCRIPTION = "subscription";
    private static final String LOGIN_URL = "https://ikuuu.org/auth/login";
    private WebView webView;

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.rgb(16, 18, 20));

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(18), 0, dp(10), 0);
        header.setBackgroundColor(Color.rgb(21, 24, 27));
        TextView title = new TextView(this);
        title.setText("iKuuu 登录 / 로그인 · 选择 Clash 或 Mihomo 订阅");
        title.setTextColor(Color.rgb(231, 235, 237));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        title.setSingleLine(true);
        header.addView(title, new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Button close = new Button(this);
        close.setText("关闭");
        close.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        close.setOnClickListener(view -> finish());
        header.addView(close, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)));
        root.addView(header, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(52)));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
        webView.addJavascriptInterface(new CaptureBridge(), "AndroidIkuuu");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUri(request == null ? null : request.getUrl(), true);
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUri(Uri.parse(url), true);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(captureScript(), null);
            }
        });
        root.addView(webView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
        webView.requestFocus();
        webView.loadUrl(LOGIN_URL);
    }

    private boolean handleUri(Uri uri, boolean fromNavigation) {
        if (uri == null) return true;
        String scheme = uri.getScheme();
        if (!"https".equalsIgnoreCase(scheme)) {
            Toast.makeText(this, "仅允许从 HTTPS 页面获取订阅", Toast.LENGTH_SHORT).show();
            return true;
        }
        String candidate = extractSubscription(uri.toString());
        if (candidate != null) {
            returnSubscription(candidate);
            return true;
        }
        return false;
    }

    private static String extractSubscription(String value) {
        if (value == null) return null;
        try {
            Uri uri = Uri.parse(value);
            String scheme = uri.getScheme();
            if ("clash".equalsIgnoreCase(scheme)
                    || "clashmeta".equalsIgnoreCase(scheme)
                    || "mihomo".equalsIgnoreCase(scheme)) {
                String inner = uri.getQueryParameter("url");
                if (inner != null) return extractSubscription(inner);
            }
            if (!"https".equalsIgnoreCase(scheme)) return null;
            String host = uri.getHost();
            if (host == null) return null;
            String lowerHost = host.toLowerCase(Locale.ROOT);
            if (!lowerHost.startsWith("ikuuu.") && !lowerHost.contains(".ikuuu.")) return null;
            String lower = value.toLowerCase(Locale.ROOT);
            if (!(lower.contains("subscribe") || lower.contains("token=")
                    || lower.contains("/sub/") || lower.contains("clash")
                    || lower.contains("mihomo"))) return null;
            return value;
        } catch (Exception ignored) {
            return null;
        }
    }

    private void returnSubscription(String value) {
        String safe = ProxyProfile.validateSubscriptionUrl(value);
        if (safe == null) {
            Toast.makeText(this, "订阅链接无效", Toast.LENGTH_SHORT).show();
            return;
        }
        Intent result = new Intent();
        result.putExtra(EXTRA_SUBSCRIPTION, safe);
        setResult(RESULT_OK, result);
        finish();
    }

    private String captureScript() {
        return "(function(){" +
                "if(window.__hanTvCapture)return;window.__hanTvCapture=true;" +
                "function clean(raw){" +
                "try{var u=new URL(raw,location.href);" +
                "if(/^(clash|clashmeta|mihomo):$/i.test(u.protocol)){var inner=u.searchParams.get('url');" +
                "if(!inner)return '';u=new URL(inner);}" +
                "var h=u.hostname.toLowerCase();if(u.protocol!=='https:'||!(h.indexOf('ikuuu.')===0||h.indexOf('.ikuuu.')>=0))return '';" +
                "return /(subscribe|token=|\\/sub\\/|clash|mihomo)/i.test(u.href)?u.href:'';" +
                "}catch(e){return ''}}" +
                "function report(raw){var u=clean(raw);if(!u)return false;AndroidIkuuu.found(u);return true;}" +
                "document.addEventListener('click',function(e){var t=e.target;" +
                "while(t&&t!==document&&!(t.href||t.getAttribute&&(t.getAttribute('data-clipboard-text')||t.getAttribute('data-clipboard'))))t=t.parentElement;" +
                "if(!t||t===document)return;var raw=t.href||t.getAttribute('data-clipboard-text')||t.getAttribute('data-clipboard');" +
                "if(raw&&report(raw)){e.preventDefault();e.stopImmediatePropagation();}},true);" +
                "function scan(){var box=document.getElementById('hantv-sub-box'),found={},i,node,raw,u;" +
                "var nodes=document.querySelectorAll('a[href],button[data-clipboard-text],button[data-clipboard],input,textarea');" +
                "for(i=0;i<nodes.length;i++){node=nodes[i];raw=node.href||node.getAttribute('data-clipboard-text')||node.getAttribute('data-clipboard')||node.value||'';u=clean(raw);if(u)found[u]=1;}" +
                "var keys=Object.keys(found);if(!keys.length){if(box)box.remove();return;}" +
                "var sig=keys.join('|');if(box&&box.getAttribute('data-sig')===sig)return;" +
                "if(!box){box=document.createElement('div');box.id='hantv-sub-box';document.body.appendChild(box);}" +
                "box.setAttribute('data-sig',sig);box.textContent='';" +
                "box.style.cssText='position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#111820;color:#e7edf2;padding:12px;box-shadow:0 -8px 30px #0009;font:15px sans-serif;display:flex;gap:10px;align-items:center;flex-wrap:wrap';" +
                "var tip=document.createElement('span');tip.textContent='选择 Clash / Mihomo 订阅：';box.appendChild(tip);" +
                "keys.forEach(function(key,index){var b=document.createElement('button');b.type='button';b.textContent='导入 Clash 订阅 '+(index+1);" +
                "b.style.cssText='font:14px sans-serif;padding:10px 14px;border:0;border-radius:6px;background:#a8d9fa;color:#102331;cursor:pointer';" +
                "b.onclick=function(){AndroidIkuuu.found(key)};box.appendChild(b);});}" +
                "window.setInterval(scan,1500);window.setTimeout(scan,500);" +
                "})();";
    }

    private final class CaptureBridge {
        @JavascriptInterface
        public void found(String value) {
            runOnUiThread(() -> {
                String safe = extractSubscription(value);
                if (safe != null) returnSubscription(safe);
            });
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        finish();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("AndroidIkuuu");
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        super.onDestroy();
    }
}
