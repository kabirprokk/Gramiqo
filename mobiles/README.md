# Gramiqo Mobile (Android)

Native Android app (Kotlin + Jetpack Compose) mirroring the extension:
1080p+ MP4 & 320kbps MP3 downloads, clip trimmer, ad blocker, 5-column search.

## Build
1. Open this folder in Android Studio.
2. Let it sync (downloads Gradle automatically).
3. Run on a device/emulator (minSdk 28).

## Design
Liquid glass UI: translucent blurred surfaces, 1px glass borders, inset highlights,
accent #C83E18. 90% liquid glass / 10% minimalism.

## Structure
- ui/theme — colors, typography, glass modifier
- ui/screens — Home, Saver, Browser, Downloads, Settings
- AndroidManifest — deep links for instagram.com / youtube.com / youtu.be
