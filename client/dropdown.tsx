import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useCallback, useRef, useState } from "react";
import {
  Modal,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

export interface DropdownOption {
  value: string;
  label: string;
  /** A second, muted line, e.g. the serial. */
  detail?: string;
  /** The label on the closed button, when it should be shorter than the menu row's. */
  buttonLabel?: string;
  /** Muted text after the label on the closed button, e.g. the Android version. */
  hint?: string;
  disabled?: boolean;
}

const MENU_MAX_HEIGHT = 280;
const GAP = 4;

/**
 * A button that opens a menu anchored below it. The menu lives in a transparent React Native
 * Modal, so it floats over the log list and closes when you press outside it, on every platform.
 */
export function Dropdown({
  theme,
  value,
  options,
  placeholder,
  accessibilityLabel,
  onChange,
  leading,
}: {
  theme: PluginTheme;
  value: string;
  options: DropdownOption[];
  placeholder: string;
  accessibilityLabel: string;
  onChange(value: string): void;
  leading?: React.ReactNode;
}) {
  const trigger = useRef<View>(null);
  const screen = useWindowDimensions();
  const [anchor, setAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const open = useCallback(() => {
    trigger.current?.measureInWindow((x, y, width, height) =>
      setAnchor({ x, y, width, height }),
    );
  }, []);
  const close = useCallback(() => setAnchor(null), []);
  const selected = options.find((option) => option.value === value);

  // Open downward unless that would run off the bottom of the screen.
  const below = anchor ? anchor.y + anchor.height + GAP : 0;
  const fitsBelow = anchor
    ? below + Math.min(MENU_MAX_HEIGHT, options.length * 44) < screen.height
    : true;
  const menuWidth = anchor ? Math.max(anchor.width, 220) : 220;
  const left = anchor
    ? Math.max(8, Math.min(anchor.x, screen.width - menuWidth - 8))
    : 0;

  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: anchor !== null }}
        onPress={open}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minWidth: 0,
          flexShrink: 1,
          paddingLeft: 8,
          paddingRight: 6,
          paddingVertical: 4,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        }}
      >
        {leading}
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            fontSize: 12,
            color: selected
              ? theme.colors.foreground
              : theme.colors.foregroundMuted,
          }}
        >
          {selected ? (selected.buttonLabel ?? selected.label) : placeholder}
          {selected?.hint ? (
            <Text
              style={{ color: theme.colors.foregroundMuted }}
            >{`  ${selected.hint}`}</Text>
          ) : null}
        </Text>
        <Icon
          name="ChevronDown"
          size={14}
          color={theme.colors.foregroundMuted}
        />
      </Pressable>
      <Modal
        visible={anchor !== null}
        transparent
        animationType="none"
        onRequestClose={close}
      >
        <Pressable
          accessibilityLabel="Close menu"
          style={{ flex: 1 }}
          onPress={close}
        >
          {anchor ? (
            <Pressable
              // Swallow presses inside the menu so they do not reach the backdrop.
              onPress={() => {}}
              style={{
                position: "absolute",
                left,
                width: menuWidth,
                maxHeight: MENU_MAX_HEIGHT,
                ...(fitsBelow
                  ? { top: below }
                  : { bottom: screen.height - anchor.y + GAP }),
                borderRadius: 8,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                paddingVertical: 4,
                shadowColor: "#000",
                shadowOpacity: 0.18,
                shadowRadius: 12,
                shadowOffset: { width: 0, height: 4 },
                elevation: 8,
              }}
            >
              <ScrollView>
                {options.map((option) => {
                  const active = option.value === value;
                  return (
                    <Pressable
                      key={option.value}
                      accessibilityRole="menuitem"
                      accessibilityState={{
                        selected: active,
                        disabled: option.disabled,
                      }}
                      disabled={option.disabled}
                      onPress={() => {
                        close();
                        if (option.value !== value) onChange(option.value);
                      }}
                      style={({
                        pressed,
                        hovered,
                      }: {
                        pressed: boolean;
                        hovered?: boolean;
                      }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        backgroundColor:
                          pressed || hovered
                            ? theme.colors.surface2
                            : "transparent",
                        opacity: option.disabled ? 0.5 : 1,
                      })}
                    >
                      <View style={{ width: 14 }}>
                        {active ? (
                          <Icon
                            name="Check"
                            size={14}
                            color={theme.colors.accent}
                          />
                        ) : null}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={1}
                          style={{
                            fontSize: 12,
                            color: theme.colors.foreground,
                          }}
                        >
                          {option.label}
                        </Text>
                        {option.detail ? (
                          <Text
                            numberOfLines={1}
                            style={{
                              fontSize: 11,
                              color: theme.colors.foregroundMuted,
                            }}
                          >
                            {option.detail}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}
