import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execCommand, spawnProcess } from "@getpaseo/plugin/server";
import type { Device } from "../shared/contracts";

const EXE = process.platform === "win32" ? "adb.exe" : "adb";

/**
 * Finds adb. The daemon's PATH is often not the login shell's PATH, so look in the usual SDK
 * locations before falling back to a bare `adb`.
 */
export function resolveAdb(configured: string): string {
  const trimmed = configured.trim();
  if (trimmed) return trimmed;
  const candidates: string[] = [];
  for (const root of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT]) {
    if (root) candidates.push(join(root, "platform-tools", EXE));
  }
  const home = homedir();
  if (process.platform === "darwin") {
    candidates.push(
      join(home, "Library", "Android", "sdk", "platform-tools", EXE),
    );
  } else if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA ?? join(home, "AppData", "Local");
    candidates.push(join(local, "Android", "Sdk", "platform-tools", EXE));
  } else {
    candidates.push(join(home, "Android", "Sdk", "platform-tools", EXE));
  }
  return candidates.find((path) => existsSync(path)) ?? EXE;
}

/**
 * The environment for every adb command. The first adb command after the server stops starts a
 * new server, which inherits this environment. adb's mDNS discovery can crash the server over and
 * over when the network advertises a service name it cannot parse, so it is off unless the daemon's
 * environment sets ADB_MDNS itself. mDNS is only needed to discover wireless-debugging devices.
 */
export function adbEnv(): NodeJS.ProcessEnv {
  return { ...process.env, ADB_MDNS: process.env.ADB_MDNS ?? "0" };
}

export function describeError(error: unknown): string {
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; stderr?: unknown; message?: unknown };
    if (e.code === "ENOENT")
      return "adb not found. Set its path in Settings → Plugins → Logcat.";
    if (typeof e.stderr === "string" && e.stderr.trim()) return e.stderr.trim();
    if (typeof e.message === "string") return e.message;
  }
  return String(error);
}

/**
 * Starts the adb server if it is not running, detached and with no stdio. Without this, the first
 * adb command we run forks the server with our pipes as its stdio, and the server can die when those
 * pipes close (for example on a plugin reload), taking every other adb client down with it.
 */
export function ensureAdbServer(adbPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(adbPath, ["start-server"], {
      stdio: "ignore",
      detached: true,
      env: adbEnv(),
    });
    const timer = setTimeout(() => resolve(), 15_000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.unref();
  });
}

export async function adb(
  adbPath: string,
  args: string[],
  options: { signal?: AbortSignal; timeout?: number } = {},
): Promise<string> {
  const { stdout } = await execCommand(adbPath, args, {
    env: adbEnv(),
    timeout: options.timeout ?? 10_000,
    signal: options.signal,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

export async function listDevices(adbPath: string): Promise<Device[]> {
  await ensureAdbServer(adbPath);
  const out = await adb(adbPath, ["devices", "-l"]);
  const devices: Device[] = [];
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("List of devices") || line.startsWith("*"))
      continue;
    const [serial, state, ...rest] = line.split(/\s+/);
    if (!serial || !state) continue;
    const model = rest
      .find((part) => part.startsWith("model:"))
      ?.slice("model:".length);
    devices.push({ serial, state, model: model?.replace(/_/g, " ") });
  }
  await Promise.all(
    devices.map(async (device) => {
      if (device.state !== "device") return;
      Object.assign(device, await deviceInfo(adbPath, device.serial));
    }),
  );
  // An emulator serial can come back as a different AVD, so forget devices that went away.
  for (const serial of infoCache.keys()) {
    if (!devices.some((d) => d.serial === serial && d.state === "device"))
      infoCache.delete(serial);
  }
  return devices;
}

type DeviceInfo = Pick<Device, "name" | "release" | "api">;

// Names and versions rarely change, and the panel polls the device list, so remember them.
const infoCache = new Map<string, DeviceInfo>();

/** One shell round trip for every property we show, one per line, in this order. */
const INFO_SCRIPT = [
  "getprop ro.boot.qemu.avd_name", // emulator, API 30+
  "getprop ro.kernel.qemu.avd_name", // older emulators
  "settings get global device_name", // the name set on the phone
  "getprop ro.product.marketname", // e.g. "Pixel 8"
  "getprop ro.build.version.release_or_codename", // "17", or a codename on previews
  "getprop ro.build.version.release", // older devices lack release_or_codename
  "getprop ro.build.version.sdk_full", // "37.0" on newer releases
  "getprop ro.build.version.sdk", // "35"
]
  .map((command) => `echo "$(${command})"`)
  .join("; ");

async function deviceInfo(
  adbPath: string,
  serial: string,
): Promise<DeviceInfo> {
  const cached = infoCache.get(serial);
  if (cached) return cached;
  try {
    const out = await adb(adbPath, ["-s", serial, "shell", INFO_SCRIPT], {
      timeout: 5_000,
    });
    const lines = out.split(/\r?\n/).map((line) => line.trim());
    const [
      avd,
      avdOld,
      userName,
      marketName,
      releaseOrCodename,
      release,
      sdkFull,
      sdk,
    ] = lines;
    const useful = (value?: string) =>
      value && value !== "null" ? value : undefined;
    const avdName = useful(avd) ?? useful(avdOld);
    const info: DeviceInfo = {
      // On emulators device_name is just the build product (sdk_gphone64_arm64), so the AVD wins.
      name: avdName
        ? avdName.replace(/_/g, " ")
        : (useful(userName) ?? useful(marketName)),
      release: useful(releaseOrCodename) ?? useful(release),
      api: useful(sdkFull) ?? useful(sdk),
    };
    infoCache.set(serial, info);
    return info;
  } catch {
    return {};
  }
}

export async function deviceState(
  adbPath: string,
  serial: string,
  signal?: AbortSignal,
) {
  try {
    return (
      await adb(adbPath, ["-s", serial, "get-state"], {
        signal,
        timeout: 5_000,
      })
    ).trim();
  } catch (error) {
    // A missing adb is fatal; anything else means the device is not reachable right now.
    if ((error as { code?: unknown })?.code === "ENOENT") throw error;
    return "offline";
  }
}

/** Whether `pkg` is installed, or null when that cannot be told (for example, adb failed). */
export async function isInstalled(
  adbPath: string,
  serial: string,
  pkg: string,
  signal?: AbortSignal,
) {
  // Drop a process suffix such as ":remote"; pm knows packages, not processes.
  const name = pkg.split(":")[0]!;
  try {
    const out = await adb(
      adbPath,
      ["-s", serial, "shell", "pm", "path", name],
      { signal, timeout: 5_000 },
    );
    return out.includes("package:");
  } catch (error) {
    // pm path exits 1 with no output when the package is unknown.
    const e = error as { code?: unknown; stdout?: unknown };
    if (
      typeof e.code === "number" &&
      typeof e.stdout === "string" &&
      !e.stdout.trim()
    )
      return false;
    return null;
  }
}

/**
 * pid → process name for every process on the device. Uses toybox `ps -A -o PID,NAME` (Android 8+)
 * and falls back to the old `ps` layout (USER PID PPID … NAME).
 */
export async function processMap(
  adbPath: string,
  serial: string,
  signal?: AbortSignal,
) {
  const out = await adb(
    adbPath,
    ["-s", serial, "shell", "ps -A -o PID,NAME 2>/dev/null || ps"],
    { signal, timeout: 5_000 },
  );
  const map = new Map<number, string>();
  const lines = out.split(/\r?\n/);
  const header = (lines[0] ?? "").trim().split(/\s+/);
  const pidCol = Math.max(0, header.indexOf("PID"));
  for (const line of lines.slice(1)) {
    const cols = line.trim().split(/\s+/);
    const pid = Number(cols[pidCol]);
    const name = cols[cols.length - 1];
    if (Number.isInteger(pid) && name && cols.length > pidCol + 1)
      map.set(pid, name);
  }
  return map;
}
