# Preserve WebView JavaScript bridge methods and annotations
-keepattributes JavascriptInterface,AnnotationDefault,Signature,InnerClasses,EnclosingMethod
-keepclassmembers class com.yuauxuan.tv.** {
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve libmihomo JNI bridge
-keep class io.github.oviron.libmihomo.** { *; }

# Preserve AndroidX WebKit / Chromium support boundary used by ProxyController
-keep class androidx.webkit.** { *; }
-keep class org.chromium.support_lib_boundary.** { *; }

# Preserve Media3 / OkHttp optional reflection hooks
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn kotlin.**
-dontwarn javax.annotation.**
