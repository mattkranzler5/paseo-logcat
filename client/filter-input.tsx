import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  Text,
  type TextInput as NativeTextInput,
  type TextInputKeyPressEventData,
  View,
} from "react-native";
import { type SeenValues, type Suggestion, suggest, TIPS } from "./suggest";

const FIELD_HEIGHT = 28;
const ROW_HEIGHT = 26;
const MAX_ROWS = 8;
/** Long enough for a press on a suggestion to land before the blur closes the popup. */
const BLUR_DELAY_MS = 180;

type KeyEvent = NativeSyntheticEvent<TextInputKeyPressEventData> & {
  preventDefault?(): void;
};

/**
 * The query field. Text and tag terms apply as you type (`onChange`); the whole query is also
 * applied on Enter or blur (`onSubmit`), which is when package and level terms restart logcat.
 * While focused it shows Android Studio-style suggestions for the word under the cursor.
 */
export function FilterInput({
  theme,
  value,
  onChange,
  onSubmit,
  error,
  matchCase,
  onToggleMatchCase,
  getSeen,
}: {
  theme: PluginTheme;
  value: string;
  onChange(value: string): void;
  onSubmit(value: string): void;
  error?: string;
  matchCase: boolean;
  onToggleMatchCase(): void;
  getSeen(): SeenValues;
}) {
  const input = useRef<NativeTextInput>(null);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const [cursor, setCursor] = useState(value.length);
  const [selection, setSelection] = useState<
    { start: number; end: number } | undefined
  >();
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [tip, setTip] = useState(() => Math.floor(Math.random() * TIPS.length));
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // Values seen in the log, read when the popup opens rather than on every new line.
  const [seen, setSeen] = useState<SeenValues>({
    tags: [],
    packages: [],
    processes: [],
  });
  useEffect(() => {
    if (focused) setSeen(getSeen());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused]);

  const suggestions = useMemo(
    () => suggest(draft, Math.min(cursor, draft.length), seen),
    [draft, cursor, seen],
  );
  const open =
    focused && !dismissed && (suggestions.items.length > 0 || !!error);
  useEffect(() => setHighlight(0), [suggestions]);

  const change = useCallback(
    (text: string) => {
      setDraft(text);
      setDismissed(false);
      onChange(text);
    },
    [onChange],
  );

  const accept = useCallback(
    (item: Suggestion) => {
      const text = draftRef.current;
      const next =
        text.slice(0, suggestions.start) +
        item.insert +
        text.slice(suggestions.end).replace(/^\s+/, "");
      const caret = suggestions.start + item.insert.length;
      change(next);
      setCursor(caret);
      // Place the caret after the insertion, then hand the selection back to the field.
      setSelection({ start: caret, end: caret });
      requestAnimationFrame(() => setSelection(undefined));
      input.current?.focus();
    },
    [change, suggestions.start, suggestions.end],
  );

  const accepting = useRef(false);
  const onKeyPress = (event: KeyEvent) => {
    const key = event.nativeEvent.key;
    if (!open || suggestions.items.length === 0) {
      if (key === "Escape") setDismissed(true);
      return;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault?.();
      const n = suggestions.items.length;
      setHighlight((h) => (h + (key === "ArrowDown" ? 1 : n - 1)) % n);
    } else if (key === "Tab" || key === "Enter") {
      event.preventDefault?.();
      accepting.current = key === "Enter";
      // onSubmitEditing, if it fires for this Enter at all, runs before this timeout. Clearing the
      // flag here keeps it from swallowing the next real Enter when it does not.
      setTimeout(() => {
        accepting.current = false;
      }, 0);
      accept(suggestions.items[highlight] ?? suggestions.items[0]!);
    } else if (key === "Escape") {
      setDismissed(true);
    }
  };

  const submit = () => {
    if (accepting.current) {
      // Enter picked a suggestion; it did not finish the query.
      accepting.current = false;
      return;
    }
    setDismissed(true);
    onSubmit(draftRef.current.trim());
  };

  const clear = () => {
    change("");
    onSubmit("");
    input.current?.focus();
  };

  const border = error
    ? theme.colors.statusDanger
    : focused
      ? theme.colors.accent
      : theme.colors.border;

  return (
    <View style={{ flex: 1, minWidth: 160, height: FIELD_HEIGHT, zIndex: 20 }}>
      <View
        style={{
          height: FIELD_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingLeft: 8,
          paddingRight: 4,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: border,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <Icon
          name="ListFilter"
          size={14}
          color={theme.colors.foregroundMuted}
        />
        <TextInput
          ref={input}
          value={draft}
          selection={selection}
          placeholder="Filter: package:mine level:warn tag:foo is:crash"
          placeholderTextColor={theme.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          accessibilityLabel="Logcat filter"
          submitBehavior="submit"
          onChangeText={change}
          onSelectionChange={(e) => setCursor(e.nativeEvent.selection.end)}
          onKeyPress={onKeyPress}
          onSubmitEditing={submit}
          onFocus={() => {
            if (blurTimer.current) clearTimeout(blurTimer.current);
            setFocused(true);
          }}
          onBlur={() => {
            blurTimer.current = setTimeout(() => {
              setFocused(false);
              setDismissed(false);
              onSubmit(draftRef.current.trim());
            }, BLUR_DELAY_MS);
          }}
          style={{
            flex: 1,
            minWidth: 0,
            height: FIELD_HEIGHT - 2,
            paddingVertical: 0,
            fontSize: 12,
            color: theme.colors.foreground,
            ...(Platform.OS === "web"
              ? { outlineStyle: "none" as never }
              : null),
          }}
        />
        {error ? (
          <View accessible accessibilityLabel={`Filter error: ${error}`}>
            <Icon
              name="CircleAlert"
              size={14}
              color={theme.colors.statusDanger}
            />
          </View>
        ) : null}
        {/* The clear button keeps its slot when hidden, so typing never shifts the layout. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear filter"
          disabled={!draft}
          onPress={clear}
          hitSlop={6}
          style={{ width: 20, alignItems: "center", opacity: draft ? 1 : 0 }}
        >
          <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="Match case"
          accessibilityState={{ checked: matchCase }}
          onPress={onToggleMatchCase}
          hitSlop={6}
          style={{
            paddingHorizontal: 4,
            paddingVertical: 2,
            borderRadius: 4,
            backgroundColor: matchCase ? theme.colors.surface2 : "transparent",
          }}
        >
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: matchCase
                ? theme.colors.accent
                : theme.colors.foregroundMuted,
            }}
          >
            Cc
          </Text>
        </Pressable>
      </View>
      {open ? (
        <View
          style={{
            position: "absolute",
            top: FIELD_HEIGHT + 4,
            left: 0,
            right: 0,
            maxWidth: 560,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            paddingTop: 4,
            shadowColor: "#000",
            shadowOpacity: 0.25,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
            elevation: 12,
            zIndex: 30,
          }}
        >
          {suggestions.items.length > 0 ? (
            <ScrollView
              style={{ maxHeight: ROW_HEIGHT * MAX_ROWS }}
              keyboardShouldPersistTaps="always"
            >
              {suggestions.items.map((item, index) => (
                <Pressable
                  key={item.label}
                  accessibilityRole="menuitem"
                  onPress={() => accept(item)}
                  onHoverIn={() => setHighlight(index)}
                  style={{
                    height: ROW_HEIGHT,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    marginHorizontal: 4,
                    paddingHorizontal: 8,
                    borderRadius: 4,
                    backgroundColor:
                      index === highlight
                        ? theme.colors.surface2
                        : "transparent",
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      fontSize: 12,
                      color: theme.colors.foreground,
                    }}
                  >
                    <Text style={{ color: theme.colors.accent }}>
                      {item.label.slice(0, item.matched)}
                    </Text>
                    {item.label.slice(item.matched)}
                  </Text>
                  <View style={{ flex: 1 }} />
                  {item.description ? (
                    <Text
                      numberOfLines={1}
                      style={{
                        flexShrink: 2,
                        fontSize: 12,
                        color: theme.colors.foregroundMuted,
                      }}
                    >
                      {item.description}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              marginTop: 4,
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderTopWidth: suggestions.items.length > 0 ? 1 : 0,
              borderTopColor: theme.colors.border,
            }}
          >
            {error ? (
              <Text
                style={{
                  flex: 1,
                  fontSize: 11,
                  color: theme.colors.statusDanger,
                }}
                numberOfLines={2}
              >
                {error}. Matching the text as typed until it's fixed.
              </Text>
            ) : (
              <>
                <Text
                  style={{
                    flex: 1,
                    fontSize: 11,
                    color: theme.colors.foregroundMuted,
                  }}
                  numberOfLines={2}
                >
                  {TIPS[tip]}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setTip((t) => (t + 1) % TIPS.length);
                    input.current?.focus();
                  }}
                >
                  <Text style={{ fontSize: 11, color: theme.colors.accent }}>
                    Next tip
                  </Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      ) : null}
    </View>
  );
}
