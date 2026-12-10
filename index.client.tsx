import type { PluginClientContext } from "@getpaseo/plugin/client";
import { LogcatPanel } from "./client/panel";
import { LogcatSettings } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "logcat",
    title: "Logcat",
    icon: "Cat",
    locations: ["explorer", "workspace"],
    minWidth: 380,
    Component: LogcatPanel,
  });
  client.addCommandCenterItem({
    id: "open-logcat",
    title: "Open Logcat",
    icon: "Cat",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "logcat" });
    },
  });
  client.addSettingsScreen({
    id: "logcat",
    title: "Logcat",
    icon: "Cat",
    Component: LogcatSettings,
  });
  return () => {};
}
