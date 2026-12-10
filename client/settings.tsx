import {
  type PluginSurfaceProps,
  useRpc,
  useSettings,
} from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { Text, View } from "react-native";
import { devicesRpc } from "../shared/contracts";
import { logcatSettings } from "../shared/settings";

type LogcatSettings = z.infer<typeof logcatSettings.schema>;
const SAVE_DELAY_MS = 600;

export function LogcatSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(logcatSettings);
  const listDevices = useRpc(devicesRpc);
  const [check, setCheck] = useState<string | null>(null);

  // Text fields save once typing pauses, against the newest revision, instead of on every key:
  // each save bumps the revision, so saving per keystroke races itself into conflicts.
  const latest = useRef(settings);
  latest.current = settings;
  const pendingPatch = useRef<Partial<LogcatSettings>>({});
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const current = latest.current;
    const patch = pendingPatch.current;
    pendingPatch.current = {};
    if (current.status !== "ready" || Object.keys(patch).length === 0) return;
    void current.save({ ...current.values, ...patch }, current.revision);
  }, []);
  useEffect(() => flush, [flush]);
  const saveSoon = useCallback(
    (patch: Partial<LogcatSettings>) => {
      pendingPatch.current = { ...pendingPatch.current, ...patch };
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );
  const saveNow = useCallback(
    (patch: Partial<LogcatSettings>) => {
      pendingPatch.current = { ...pendingPatch.current, ...patch };
      flush();
    },
    [flush],
  );

  if (settings.status === "loading") return null;
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Logcat">
        <SettingsAction
          label="Settings could not be read"
          hint={settings.error}
          actionLabel="Reset"
          onPress={() => void settings.reset()}
        />
      </SettingsSection>
    );
  }
  const { values } = settings;

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title="adb">
        <SettingsInput
          label="adb path"
          hint="Leave empty to look in ANDROID_HOME, ANDROID_SDK_ROOT, the default SDK folder, then PATH."
          initialValue={values.adbPath}
          placeholder="Auto-detect"
          onChangeText={(adbPath) => saveSoon({ adbPath })}
          error={settings.saveError}
        />
        <SettingsAction
          label="Test connection"
          hint={check ?? undefined}
          actionLabel="Run adb devices"
          onPress={() => {
            setCheck("Checking…");
            listDevices({}).then(
              (result) =>
                setCheck(
                  result.error ??
                    (result.devices.length === 0
                      ? "adb works, but no devices are attached."
                      : `Found: ${result.devices.map((d) => d.name ?? d.model ?? d.serial).join(", ")}`),
                ),
              (error: unknown) => setCheck(String(error)),
            );
          }}
        />
      </SettingsSection>
      <SettingsSection title="Panel">
        <SettingsInput
          label="Default filter"
          hint="The query a new Logcat tab starts with, for example package:mine level:info."
          initialValue={values.defaultFilter}
          placeholder="No filter"
          onChangeText={(defaultFilter) => saveSoon({ defaultFilter })}
        />
        <SettingsSelect
          label="Lines kept"
          hint="Older lines are dropped from the panel."
          value={String(values.bufferSize)}
          options={["2000", "5000", "10000", "20000", "50000"].map((value) => ({
            value,
            label: value,
          }))}
          onValueChange={(size) => saveNow({ bufferSize: Number(size) })}
        />
      </SettingsSection>
      <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
        Filtering by package needs Android 8 or later on the device.
      </Text>
    </View>
  );
}
