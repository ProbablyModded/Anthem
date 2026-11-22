# Anthem Signage for Android TV

A small Android TV player for a signage screen designed in the Anthem web app. The display is the existing
`/signage/<token>` page in a full-screen WebView, with native pairing, reconnect, keep-awake, and boot launch.

## Build

This project needs the Android SDK (Android Studio or command-line tools). It is not built by the repository's
Node scripts.

1. Open `apps/android-tv` in Android Studio.
2. Let Gradle sync (Android Gradle Plugin 8.7, compile SDK 35).
3. Run on an Android TV emulator/device, or build with a system Gradle installation:

```bash
cd apps/android-tv
gradle assembleDebug
```

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`. Android Studio can generate the Gradle wrapper
for the project automatically if you prefer `./gradlew`.

## Pair a TV

1. In the Anthem web app, open **Signage**, create/select a screen, and note the six-digit pairing code.
2. Install and open Anthem Signage on the TV.
3. Enter the server address, for example `http://192.168.1.20:3000`, and the six-digit code.
4. The app exchanges the code for the screen token and loads the signage loop full screen.

Press **Back** on the TV remote to return to the connection screen. The app starts the last paired screen after a TV
reboot.

## Notes

- The server must be reachable from the TV. Use a fixed LAN address or hostname.
- HTTP is allowed for local church networks (`usesCleartextTraffic`); HTTPS works too.
- The TV page uses the same web signage renderer as the browser player and the studio preview. A screen plays either
  a **sign** (a layout plus looping playlists, built in Signage → Layouts / Playlists / Signs & screens) or the older
  slide rotation. Saving a layout, playlist, or sign updates assigned screens within about 20 seconds; there is no
  separate publish step.
- If the server can't be reached, the app plays the last downloaded sign from its cache and retries the server every
  30 seconds. Weather and calendar elements keep showing the last result the server fetched.
- If the web renderer crashes, the app restarts it automatically.
- We do not bundle an Android SDK or Gradle wrapper in this repository. Android Studio will generate the wrapper when
  the project is opened.
