# Logcat for Paseo

A [Paseo](https://paseo.sh) plugin that shows Android `adb logcat` output in a panel beside your agents. It opens in the Explorer side panel or as a workspace tab, and it filters with the same query language as Android Studio's Logcat.

## Features

- **Devices:** a device dropdown listing emulators by AVD name and phones by device name, each with its Android version and API level.
- **Filtering:** [Android Studio's query language](https://developer.android.com/studio/debug/logcat#key-value-search), including `package:mine` for the app your workspace builds.
- **Autocomplete:** suggestions for keys, levels, tags and packages as you type, with tips.
- **Layout:** Android Studio-style columns (time, tag, package, level, message), colored by level and by tag. Lines don't wrap by default.
- **App restarts:** a package filter follows an app across restarts, with `PROCESS STARTED` and `PROCESS ENDED` markers. Crash logs are kept.
- **Controls:** pause (it also pauses automatically when you scroll up), wrap, clear (the panel and the device buffer), and copy the visible lines.
- **Reconnects:** the stream reconnects when a device goes offline and resumes where it left off.

## Requirements

- Paseo 0.20.2 or later, with plugins turned on in **Settings → Plugins → Enable plugins**.
- The Android SDK platform tools (`adb`) on the machine that runs the Paseo daemon.
- An emulator or device running Android 8 or later. Older devices stream, but package filtering may not work.

## Install

```sh
paseo plugin add github:mattkranzler5/paseo-logcat
```

Then open the Command Center (Cmd+K or Ctrl+K) and run **Open Logcat**.

Plugins are trusted, unsandboxed code. This plugin's server side runs `adb` on the daemon machine. Read the source before you install it.

## Filtering

The filter field accepts these terms:

| Term | Matches |
| --- | --- |
| `tag:foo` | Tag contains `foo` |
| `package:com.example` | Package name contains `com.example` |
| `package:mine` | The app(s) the workspace's Android project builds |
| `process:foo` | Process name contains `foo` (for example `com.example:remote`) |
| `message:foo` | Message contains `foo` |
| `line:foo` | The whole line contains `foo` |
| `level:warn` | This level or higher: `verbose`, `debug`, `info`, `warn`, `error`, `assert` |
| `age:5m` | Lines from the last 30s, 5m, 3h, 1d and so on |
| `is:crash`, `is:stacktrace` | Crashes and stack traces |
| `name:foo` | Labels the query and filters nothing |
| plain words | The whole line contains the words, as one phrase |

### Negation and regular expressions

- Put `-` before a key to exclude matches: `-tag:chatty`.
- Add `~` after it to use a regular expression: `tag~:My.*Tag`. You can combine them: `-tag~:…`.
- Both work with `tag`, `package`, `process`, `message` and `line`.

### Combining terms

- **Same key, ORed:** repeated positive terms with the same key are ORed. `tag:foo tag:bar` matches either.
- **Different keys, ANDed:** different keys and negated terms are ANDed. `tag:foo level:error` needs both.
- **Operators:** `&`, `|` and parentheses give explicit grouping, with `&` binding tighter than `|`. For example: `(tag:foo | level:error) & package:mine`.
- **Quotes:** put quotes around values that contain spaces: `message:"connection lost"`.
- **Match case:** `Cc` turns on case-sensitive matching.

### When the filter applies

Filtering happens as you type. When you press Enter or leave the field, `package:` and `level:` terms also restart `adb logcat` on the server, so it sends only the lines that can match. That keeps traffic down and stops other apps from pushing your app's lines out of the buffer.

`package:mine` reads the literal `applicationId` (plus any `applicationIdSuffix`) from the Gradle files of app modules in the workspace folder. It won't find an ID that is set only in a convention plugin or computed in code.

## Settings

The settings live in **Settings → Plugins → Logcat**:

- **adb path:** leave it empty to auto-detect. The plugin looks in `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the default SDK folder, then `PATH`. The daemon's `PATH` often differs from your shell's, so auto-detect checks the SDK folders first.
- **Default filter:** the query a new Logcat tab starts with, for example `package:mine level:info`.
- **Lines kept:** how many lines each tab keeps in memory. The default is 5000.

## Troubleshooting

- **The device keeps going offline:** adb's mDNS discovery can crash the adb server repeatedly on some networks. The plugin starts adb with `ADB_MDNS=0` to avoid this, but an adb server started by another tool still has mDNS on. Set `ADB_MDNS=0` in your environment, or run `launchctl setenv ADB_MDNS 0` on macOS for apps opened from the Dock. Wireless-debugging discovery needs mDNS, but `adb connect` still works without it.
- **"adb not found":** set the adb path in settings.
- **Plugin errors:** run `paseo plugin logs paseo-logcat`.

## Development

```sh
git clone https://github.com/mattkranzler5/paseo-logcat
cd paseo-logcat
npm install
npm run typecheck
paseo plugin install "$PWD"
```

After each change, run `npm run typecheck && paseo plugin reload paseo-logcat`.

| Path | Purpose |
| --- | --- |
| `index.client.tsx`, `client/` | The panel, toolbar, filter field, autocomplete and settings screen (React Native, no DOM) |
| `index.server.ts`, `server/` | Finds adb, lists devices, streams logcat with process names, reads `package:mine` from Gradle |
| `shared/` | RPC and subscription contracts, and the settings schema |
| `client/query.ts` | The query language parser and matcher |
