# JavaScript bridge methods are called by name from page scripts.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# sherpa-onnx: the native code reads these config classes' fields by name.
-keep class com.k2fsa.sherpa.onnx.** { *; }
-dontwarn org.apache.commons.compress.**
-dontwarn com.github.luben.zstd.**
-dontwarn org.brotli.dec.**
-dontwarn org.tukaani.xz.**
-dontwarn org.objenesis.**
-dontwarn org.osgi.**

# ML Kit text recognition (reading subtitles in videos) finds its parts by reflection.
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_common.** { *; }
-dontwarn com.google.mlkit.**
