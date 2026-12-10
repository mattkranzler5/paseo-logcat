import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { Device } from "../shared/contracts";
import { Dropdown, type DropdownOption } from "./dropdown";
import { FilterInput } from "./filter-input";
import type { SeenValues } from "./suggest";

export function IconButton({
  theme,
  icon,
  label,
  onPress,
  active,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress(): void;
  active?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={{
        padding: 5,
        borderRadius: 6,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
      }}
    >
      <Icon
        name={icon}
        size={15}
        color={active ? theme.colors.accent : theme.colors.foregroundMuted}
      />
    </Pressable>
  );
}

export interface ToolbarProps {
  theme: PluginTheme;
  devices: Device[];
  devicesError?: string;
  devicesLoading: boolean;
  onRefreshDevices(): void;
  serial: string;
  onSerial(serial: string): void;
  onSubmitSearch(search: string): void;
  getSeen(): SeenValues;
  queryError?: string;
  matchCase: boolean;
  onToggleMatchCase(): void;
  search: string;
  onSearch(search: string): void;
  paused: boolean;
  onTogglePause(): void;
  onClear(): void;
  onCopy(): void;
  wrap: boolean;
  onToggleWrap(): void;
  statusText: string;
  statusColor: string;
}

/** "Android 17, API 37.0", as Android Studio shows it. */
function androidVersion(device: Device) {
  if (device.release && device.api)
    return `Android ${device.release}, API ${device.api}`;
  if (device.api) return `API ${device.api}`;
  if (device.release) return `Android ${device.release}`;
  return undefined;
}

function deviceOptions(devices: Device[], selected: string): DropdownOption[] {
  const options: DropdownOption[] = devices.map((device) => {
    const version = androidVersion(device);
    const name = device.name ?? device.model;
    return {
      value: device.serial,
      label: name ? `${name} (${device.serial})` : device.serial,
      buttonLabel: name ?? device.serial,
      hint: version,
      detail:
        device.state === "device"
          ? version
          : [version, device.state].filter(Boolean).join(" · "),
    };
  });
  // Keep a disconnected selection visible rather than showing the placeholder.
  if (selected && !devices.some((device) => device.serial === selected)) {
    options.unshift({
      value: selected,
      label: selected,
      detail: "Not connected",
    });
  }
  return options;
}

export function Toolbar(props: ToolbarProps) {
  const { theme } = props;
  const muted = { fontSize: 12, color: theme.colors.foregroundMuted };
  return (
    <View
      style={{
        gap: 6,
        padding: 8,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        // Above the log list, so the suggestion popup can overlap it.
        zIndex: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {props.devices.length === 0 ? (
          <Text style={[muted, { flexShrink: 1 }]} numberOfLines={2}>
            {props.devicesLoading
              ? "Looking for devices…"
              : (props.devicesError ??
                "No devices. Connect one or start an emulator.")}
          </Text>
        ) : (
          <Dropdown
            theme={theme}
            value={props.serial}
            placeholder="Choose a device"
            accessibilityLabel="Device"
            leading={
              <Icon
                name="Smartphone"
                size={14}
                color={theme.colors.foregroundMuted}
              />
            }
            options={deviceOptions(props.devices, props.serial)}
            onChange={props.onSerial}
          />
        )}
        <IconButton
          theme={theme}
          icon="RefreshCw"
          label="Refresh devices"
          onPress={props.onRefreshDevices}
        />
        <View
          style={{
            width: 8,
            height: 8,
            marginLeft: 2,
            borderRadius: 4,
            backgroundColor: props.statusColor,
          }}
        />
        <Text style={[muted, { flexShrink: 1 }]} numberOfLines={1}>
          {props.statusText}
        </Text>
        <View style={{ flex: 1 }} />
        <IconButton
          theme={theme}
          icon={props.paused ? "Play" : "Pause"}
          label={props.paused ? "Resume" : "Pause"}
          active={props.paused}
          onPress={props.onTogglePause}
        />
        <IconButton
          theme={theme}
          icon="WrapText"
          label={props.wrap ? "Don't wrap lines" : "Wrap lines"}
          active={props.wrap}
          onPress={props.onToggleWrap}
        />
        <IconButton
          theme={theme}
          icon="Trash2"
          label="Clear log"
          onPress={props.onClear}
        />
        <IconButton
          theme={theme}
          icon="Copy"
          label="Copy visible lines"
          onPress={props.onCopy}
        />
      </View>
      {/* The filter gets a line of its own, at a fixed height, so nothing moves while typing. */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          zIndex: 20,
        }}
      >
        <FilterInput
          theme={theme}
          value={props.search}
          onChange={props.onSearch}
          onSubmit={props.onSubmitSearch}
          error={props.queryError}
          matchCase={props.matchCase}
          onToggleMatchCase={props.onToggleMatchCase}
          getSeen={props.getSeen}
        />
      </View>
    </View>
  );
}
