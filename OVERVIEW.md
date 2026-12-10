# Logcat

Logcat shows Android device logs in a Paseo panel, so you can watch an app's output beside the agent that is changing it. The panel opens in the Explorer side area or as a workspace tab.

## How it works

The plugin runs `adb logcat` on the daemon machine and streams the lines to the panel. It reconnects when a device goes away and comes back. When you filter by package, it follows the app's process across restarts.

## Setup

- Install the Android SDK platform tools on the machine that runs the Paseo daemon.
- The plugin finds `adb` in `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the default SDK folder, or `PATH`. To use a different `adb`, set its path in Settings → Plugins → Logcat.
- When the plugin starts the adb server, it starts it with mDNS discovery off (`ADB_MDNS=0`), because adb's mDNS code can crash the server repeatedly on some networks. To keep mDNS on, for example for wireless-debugging discovery, set `ADB_MDNS` in the daemon's environment.

## Capabilities

- Pick a device when several are attached. Each one shows its name and Android version.
- Filter with Android Studio's Logcat query language:
  - Keys: `tag:`, `package:`, `process:`, `message:` and `line:` match text. `package:mine` matches the app the workspace's Android project builds.
  - `level:`, `age:` (for example `age:5m`), `is:crash` and `is:stacktrace` also filter.
  - Put `-` in front of a key to exclude matches, and `~` after it for a regular expression, as in `-tag~:My.*Tag`.
  - Combine terms with `&`, `|` and parentheses, and turn on match case with `Cc`.
- When an app filtered by `package:` stops or starts, the log shows a marker line.
- Suggestions appear as you type a filter, for example the level values after `le`.
- Pause the view, wrap long lines, clear the panel and the device log buffer, and copy the visible lines.
- Choose how many lines the panel keeps (default 5000), and a default filter for new tabs, such as `package:mine level:info`.

## Data

The plugin reads log output from attached devices through `adb`. Log lines go only to the Paseo apps connected to your daemon. Nothing is sent anywhere else.
