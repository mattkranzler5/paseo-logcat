import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  adb,
  describeError,
  ensureAdbServer,
  isInstalled,
  listDevices,
  resolveAdb,
} from "./server/adb";
import { startLogcatStream, stopAllStreams } from "./server/logcat";
import { projectPackages } from "./server/project";
import {
  clearRpc,
  devicesRpc,
  logcatSubscription,
  projectPackagesRpc,
} from "./shared/contracts";
import { logcatSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(logcatSettings);

  async function adbPath() {
    const state = await settings.read();
    return resolveAdb(state.status === "ready" ? state.values.adbPath : "");
  }

  server.handle(devicesRpc, async () => {
    try {
      return { devices: await listDevices(await adbPath()) };
    } catch (error) {
      return { devices: [], error: describeError(error) };
    }
  });

  server.handle(projectPackagesRpc, async ({ directory, serial }) => {
    try {
      const packages = await projectPackages(directory);
      if (!serial || packages.length < 2) return { packages };
      const path = await adbPath();
      const installed = await Promise.all(
        packages.map((p) => isInstalled(path, serial, p)),
      );
      return {
        packages: [
          ...packages.filter((_, i) => installed[i]),
          ...packages.filter((_, i) => !installed[i]),
        ],
      };
    } catch (error) {
      return { packages: [], error: describeError(error) };
    }
  });

  server.handle(clearRpc, async ({ serial }) => {
    try {
      const path = await adbPath();
      await ensureAdbServer(path);
      await adb(path, ["-s", serial, "logcat", "-c"]);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }
  });

  server.handle(logcatSubscription, (input, context) => {
    startLogcatStream(input, context, adbPath);
  });

  return () => stopAllStreams();
}
