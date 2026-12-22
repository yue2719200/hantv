# Preserve WebView JavaScript bridge methods
-keepclassmembers class com.yuauxuan.tv.** {
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve libmihomo JNI bridge
-keep class io.github.oviron.libmihomo.** { *; }

# Preserve Media3 / OkHttp optional reflection hooks
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
