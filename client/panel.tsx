import {
  type PluginSubscriptionState,
  type PluginWorkspacePanelProps,
  useRpc,
  useSettings,
  useSubscription,
  useTabState,
  useWorkspace,
} from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import {
  FlatList,
  ScrollView,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type FlatList as NativeFlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { z } from "zod";
import {
  clearRpc,
  devicesRpc,
  type Entry,
  type Level,
  levelSchema,
  logcatSubscription,
  projectPackagesRpc,
  type StreamState,
} from "../shared/contracts";
import {
  DEFAULT_BUFFER_SIZE,
  LEVEL_QUERY,
  logcatSettings,
} from "../shared/settings";
import { compileQuery, lineText, packageOf } from "./query";
import { levelBadge, messageColor, tagColor } from "./levels";
import { collectSeen } from "./suggest";
import { Toolbar } from "./toolbar";

const tabStateSchema = z.object({
  serial: z.string(),
  /** The package box from before it moved into the query. Migrated into `search` on mount. */
  pkg: z.string(),
  /** The query as of the last Enter or blur; its package: terms restart logcat. */
  applied: z.string().optional(),
  /** Match case in the query (Android Studio's "Cc"). */
  matchCase: z.boolean().optional(),
  minLevel: levelSchema.nullable(),
  search: z.string(),
  /** Wrap long lines. Optional so tabs saved before this field existed still validate. */
  wrap: z.boolean().optional(),
});
type TabState = z.infer<typeof tabStateSchema>;
const DEFAULT_TAB_STATE: TabState = {
  serial: "",
  pkg: "",
  minLevel: null,
  search: "",
};

const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
});
const TICK_MS = 100;

export function formatEntry(entry: Entry) {
  if (!entry.time) return entry.msg;
  return `${entry.time} ${String(entry.pid).padStart(5)} ${String(entry.tid).padStart(5)} ${entry.level} ${entry.tag}: ${entry.msg}`;
}

const FONT_SIZE = 11;
const LINE_HEIGHT = 17;
/** Tag column width in characters, as in Android Studio. Longer tags are cut in the middle. */
const TAG_CHARS = 23;
/** Package column width in characters. */
const PACKAGE_CHARS = 26;
const COLUMN_GAP = 6;

/** Fixed column widths in px, from the measured width of one monospace character. */
export interface Columns {
  time: number;
  level: number;
  tag: number;
  pkg: number;
}

/** "TelephonyCallbackReceiver" → "TelephonyC...llReceiver": keeps both ends, like Android Studio. */
export function middleTruncate(text: string, max: number) {
  if (text.length <= max) return text;
  const keep = max - 3;
  const head = Math.ceil(keep / 2);
  return `${text.slice(0, head)}...${text.slice(text.length - (keep - head))}`;
}

function columnsFor(charWidth: number): Columns {
  const cw = Math.ceil(charWidth * 10) / 10;
  return {
    time: Math.ceil(cw * 12), // HH:MM:SS.mmm
    level: Math.ceil(cw * 1 + 8), // the letter plus badge padding
    tag: Math.ceil(cw * TAG_CHARS),
    pkg: Math.ceil(cw * PACKAGE_CHARS),
  };
}

const LogRow = memo(function LogRow({
  entry,
  theme,
  wrap,
  columns,
}: {
  entry: Entry;
  theme: PluginTheme;
  wrap: boolean;
  columns: Columns;
}) {
  const color = messageColor(theme, entry.level);
  const text = {
    fontFamily: MONO,
    fontSize: FONT_SIZE,
    lineHeight: LINE_HEIGHT,
    color,
  };
  if (!entry.time) {
    // Lines logcat did not format (rare): show them whole, from the left edge.
    return (
      <Text selectable style={[text, { flexShrink: wrap ? 1 : 0 }]}>
        {entry.msg}
      </Text>
    );
  }
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: COLUMN_GAP,
      }}
    >
      <Text
        selectable
        numberOfLines={1}
        style={[
          text,
          { width: columns.time, color: theme.colors.foregroundMuted },
        ]}
      >
        {entry.time.slice(6)}
      </Text>
      <Text
        selectable
        numberOfLines={1}
        style={[
          text,
          { width: columns.tag, color: tagColor(theme, entry.tag) },
        ]}
      >
        {middleTruncate(entry.tag, TAG_CHARS)}
      </Text>
      <Text
        selectable
        numberOfLines={1}
        style={[text, { width: columns.pkg, color: theme.colors.foreground }]}
      >
        {middleTruncate(packageOf(entry.process), PACKAGE_CHARS)}
      </Text>
      <Text
        selectable
        numberOfLines={1}
        style={[
          text,
          levelBadge(theme, entry.level),
          { width: columns.level, fontWeight: "700", textAlign: "center" },
        ]}
      >
        {entry.level}
      </Text>
      <Text selectable style={[text, wrap ? { flex: 1 } : { flexShrink: 0 }]}>
        {entry.msg}
      </Text>
    </View>
  );
});

/** Measures one character of the log font, so the columns fit whatever font the platform picks. */
function useCharWidth() {
  const [charWidth, setCharWidth] = useState(FONT_SIZE * 0.6);
  const probe = (
    <Text
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      numberOfLines={1}
      onLayout={(event) => {
        const width = event.nativeEvent.layout.width / 20;
        if (width > 0) setCharWidth(width);
      }}
      style={{
        position: "absolute",
        opacity: 0,
        fontFamily: MONO,
        fontSize: FONT_SIZE,
        fontWeight: "700",
      }}
    >
      {"00000000000000000000"}
    </Text>
  );
  return [charWidth, probe] as const;
}

/** A horizontal ScrollView around the list when lines do not wrap; a plain pass-through otherwise. */
function HorizontalScroller({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  if (!enabled) return <>{children}</>;
  return (
    <ScrollView
      horizontal
      style={{ flex: 1 }}
      contentContainerStyle={{ flexGrow: 1 }}
      showsHorizontalScrollIndicator
    >
      {children}
    </ScrollView>
  );
}

/** Holds the subscription. Mounted with a key per stream, so a new input starts a fresh stream. */
function StreamSource({
  serial,
  minLevel,
  packages,
  onLines,
  onStatus,
  onConnection,
}: {
  serial: string;
  minLevel: Level;
  packages?: string[];
  onLines(lines: Entry[]): void;
  onStatus(state: StreamState, message?: string): void;
  onConnection(state: PluginSubscriptionState): void;
}) {
  const connection = useSubscription(
    logcatSubscription,
    { serial, minLevel, packages },
    (event) => {
      if (event.type === "lines") onLines(event.lines);
      else onStatus(event.state, event.message);
    },
  );
  useEffect(() => onConnection(connection), [connection, onConnection]);
  return null;
}

export function LogcatPanel({
  theme,
  layout,
  tab,
  workspaceId,
}: PluginWorkspacePanelProps) {
  const toast = useToast();
  const settings = useSettings(logcatSettings);
  const bufferSize =
    settings.status === "ready"
      ? settings.values.bufferSize
      : DEFAULT_BUFFER_SIZE;
  const defaultFilter =
    settings.status === "ready" ? settings.values.defaultFilter : "";

  const [state, setState] = useTabState(tab, tabStateSchema, DEFAULT_TAB_STATE);
  const update = useCallback(
    (patch: Partial<TabState>) => setState({ ...state, ...patch }),
    [state, setState],
  );
  // Tabs from before the package box moved into the filter: show their package as a term.
  const migrated = useRef(false);
  useEffect(() => {
    // Once settings are known (the default filter lives there).
    if (migrated.current || settings.status === "loading") return;
    migrated.current = true;
    if (tab.state === undefined && defaultFilter) {
      // A brand-new tab starts with the default filter from settings.
      update({ search: defaultFilter, applied: defaultFilter });
      return;
    }
    // Tabs saved by older versions: fold the removed level bar and package box into the query,
    // both in one update so neither is lost.
    let search = state.search;
    if (state.pkg && !/(^|[\s(&|])-?package~?:/i.test(search)) {
      search = `package:${state.pkg} ${search}`.trim();
    }
    if (
      state.minLevel &&
      state.minLevel !== "V" &&
      !/(^|[\s(&|])level:/i.test(search)
    ) {
      search = `${LEVEL_QUERY[state.minLevel]} ${search}`.trim();
    }
    if (state.pkg || state.minLevel) {
      update({ search, applied: search, pkg: "", minLevel: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.status]);
  const wrap = state.wrap ?? false;
  const [charWidth, charProbe] = useCharWidth();
  const columns = useMemo(() => columnsFor(charWidth), [charWidth]);
  // Without wrapping, the list sits in a horizontal scroller and is at least as wide as the panel.
  const [viewportWidth, setViewportWidth] = useState(0);

  // Devices
  const listDevices = useRpc(devicesRpc);
  const devicesQuery = useQuery({
    queryKey: ["logcat", "devices"],
    queryFn: () => listDevices({}),
    refetchInterval: 5_000,
  });
  const devices = devicesQuery.data?.devices ?? [];
  const online = devices.filter((device) => device.state === "device");
  useEffect(() => {
    if (!state.serial && online.length === 1)
      update({ serial: online[0]!.serial });
  }, [state.serial, online, update]);
  const device = devices.find((d) => d.serial === state.serial);

  // package:mine → the app ids the workspace's Android project builds.
  const matchCase = state.matchCase ?? false;
  const applied = state.applied ?? state.search;
  const directory = useWorkspace(workspaceId, (w) => w.directory);
  const usesMine = (q: string) => /(^|[\s(&|])-?package:mine\b/i.test(q);
  const findProjectPackages = useRpc(projectPackagesRpc);
  const mineQuery = useQuery({
    queryKey: ["logcat", "mine", directory, state.serial],
    queryFn: () =>
      findProjectPackages({
        directory: directory!,
        serial: state.serial || undefined,
      }),
    enabled: (usesMine(state.search) || usesMine(applied)) && !!directory,
    staleTime: 60_000,
  });
  const mine = mineQuery.data?.packages;
  const query = useMemo(
    () => compileQuery(state.search, { matchCase, mine }),
    [state.search, matchCase, mine],
  );
  const appliedQuery = useMemo(
    () => compileQuery(applied, { matchCase, mine }),
    [applied, matchCase, mine],
  );
  const serverPackages = appliedQuery.packages;
  const minLevel = appliedQuery.minLevel ?? "V";
  // With package:mine in the applied query, wait for the lookup rather than stream everything.
  const mineProblem = !appliedQuery.usesMine
    ? null
    : !directory
      ? "package:mine needs a workspace folder"
      : mineQuery.isLoading
        ? "Finding this project's app…"
        : !mine || mine.length === 0
          ? (mineQuery.data?.error ??
            "No Android app found in this workspace (applicationId in an app module's build.gradle)")
          : null;

  const { setTitle } = tab;
  useEffect(() => {
    const name = device?.name ?? device?.model ?? state.serial;
    setTitle(name ? `Logcat · ${name}` : null);
    return () => setTitle(null);
  }, [device?.name, device?.model, state.serial, setTitle]);

  // Buffer: a ref that fills between renders, redrawn at most every TICK_MS.
  const buffer = useRef<Entry[]>([]);
  const [version, setVersion] = useState(0);
  const tickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleTick = useCallback(() => {
    if (tickTimer.current) return;
    tickTimer.current = setTimeout(() => {
      tickTimer.current = null;
      setVersion((v) => v + 1);
    }, TICK_MS);
  }, []);
  useEffect(
    () => () => {
      if (tickTimer.current) clearTimeout(tickTimer.current);
    },
    [],
  );

  const onLines = useCallback(
    (lines: Entry[]) => {
      const next = buffer.current;
      next.push(...lines);
      // Trim in chunks so a full buffer does not copy on every batch.
      if (next.length > bufferSize * 1.1)
        buffer.current = next.slice(next.length - bufferSize);
      scheduleTick();
    },
    [bufferSize, scheduleTick],
  );

  const [streamStatus, setStreamStatus] = useState<{
    state: StreamState;
    message?: string;
  }>({
    state: "starting",
  });
  const onStatus = useCallback(
    (s: StreamState, message?: string) =>
      setStreamStatus({ state: s, message }),
    [],
  );
  const [connection, setConnection] = useState<PluginSubscriptionState>({
    status: "connecting",
  });

  const streamKey = `${state.serial}|${(serverPackages ?? []).join(",")}|${minLevel}`;
  const [restartCount, setRestartCount] = useState(0);
  useEffect(() => {
    buffer.current = [];
    setStreamStatus({ state: "starting" });
    setVersion((v) => v + 1);
  }, [streamKey, restartCount]);

  // Pause: manual, or automatic while the user is scrolled up.
  const [manualPause, setManualPause] = useState(false);
  const [following, setFollowing] = useState(true);
  const paused = manualPause || !following;
  const [frozen, setFrozen] = useState<Entry[] | null>(null);
  /** The id of the newest buffered line when the view froze; later lines are "new". */
  const pauseMark = useRef(0);
  useEffect(() => {
    const snapshot = paused ? buffer.current.slice() : null;
    pauseMark.current = snapshot?.[snapshot.length - 1]?.id ?? 0;
    setFrozen(snapshot);
  }, [paused]);
  useEffect(() => {
    // A new stream starts its ids over and has nothing to do with what was frozen.
    pauseMark.current = 0;
    setFrozen((f) => (f ? [] : f));
  }, [streamKey, restartCount]);

  const source = frozen ?? buffer.current;
  const search = !query.empty;
  // `version` changes whenever the buffer does, so it belongs in the dependencies.
  const visible = useMemo(() => {
    if (!search) return source.slice();
    const now = Date.now();
    return source.filter((e) => query.test(e, now));
  }, [source, search, query, version]);

  // Lines that arrived since the pause and that the query would show.
  const newSincePause = useMemo(() => {
    if (!frozen) return 0;
    const now = Date.now();
    let count = 0;
    const lines = buffer.current;
    for (
      let i = lines.length - 1;
      i >= 0 && lines[i]!.id > pauseMark.current;
      i--
    ) {
      if (query.empty || query.test(lines[i]!, now)) count++;
    }
    return count;
    // `version` changes whenever the buffer does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frozen, query, version]);

  // Scrolling
  const listRef = useRef<NativeFlatList<Entry>>(null);
  const lastOffset = useRef(0);
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      const atBottom =
        contentOffset.y + layoutMeasurement.height >= contentSize.height - 24;
      if (atBottom) setFollowing(true);
      else if (contentOffset.y < lastOffset.current - 2) setFollowing(false);
      lastOffset.current = contentOffset.y;
    },
    [],
  );
  const onContentSizeChange = useCallback(() => {
    if (!paused) listRef.current?.scrollToEnd({ animated: false });
  }, [paused]);
  const jumpToEnd = useCallback(() => {
    setManualPause(false);
    setFollowing(true);
    requestAnimationFrame(() =>
      listRef.current?.scrollToEnd({ animated: false }),
    );
  }, []);

  // Actions
  const onSubmitSearch = useCallback(
    (search: string) => {
      if (search !== state.search || search !== state.applied)
        update({ search, applied: search });
    },
    [state.search, state.applied, update],
  );
  const clearDevice = useRpc(clearRpc);
  const onClear = useCallback(() => {
    buffer.current = [];
    setFrozen((f) => (f ? [] : f));
    setVersion((v) => v + 1);
    if (state.serial) {
      void clearDevice({ serial: state.serial }).then((result) => {
        if (!result.ok)
          toast.error(result.error ?? "Could not clear the device log.");
      });
    }
  }, [clearDevice, state.serial, toast]);
  const onCopy = useCallback(() => {
    if (visible.length === 0) return;
    copyText(visible.map(formatEntry).join("\n")).then(
      () => toast.show(`Copied ${visible.length} lines`),
      () => toast.error("Could not copy to the clipboard."),
    );
  }, [visible, toast]);

  // Status line
  let statusText: string;
  let statusColor: string;
  if (!state.serial) {
    statusText = "No device";
    statusColor = theme.colors.foregroundMuted;
  } else if (mineProblem) {
    statusText = mineProblem;
    statusColor = mineQuery.isLoading
      ? theme.colors.statusWarning
      : theme.colors.statusDanger;
  } else if (connection.status === "error") {
    statusText = connection.error.message;
    statusColor = theme.colors.statusDanger;
  } else if (connection.status === "connecting") {
    statusText = "Connecting…";
    statusColor = theme.colors.statusWarning;
  } else if (connection.status === "closed") {
    statusText = "Stopped";
    statusColor = theme.colors.foregroundMuted;
  } else {
    statusText =
      streamStatus.message ??
      (
        {
          starting: "Starting…",
          live: "Live",
          waiting: "Waiting…",
          ended: "Stopped",
          error: "Error",
        } as const
      )[streamStatus.state];
    statusColor =
      streamStatus.state === "live"
        ? theme.colors.statusSuccess
        : streamStatus.state === "error"
          ? theme.colors.statusDanger
          : theme.colors.statusWarning;
  }
  const canRestart =
    !!state.serial &&
    (connection.status === "error" ||
      connection.status === "closed" ||
      streamStatus.state === "error");

  const renderItem = useCallback(
    ({ item }: { item: Entry }) => (
      <LogRow entry={item} theme={theme} wrap={wrap} columns={columns} />
    ),
    [theme, wrap, columns],
  );

  return (
    <View
      style={{ flex: 1, minHeight: 0, backgroundColor: theme.colors.surface0 }}
    >
      <Toolbar
        theme={theme}
        devices={devices}
        devicesError={
          devicesQuery.data?.error ??
          (devicesQuery.error ? String(devicesQuery.error) : undefined)
        }
        devicesLoading={devicesQuery.isLoading}
        onRefreshDevices={() => void devicesQuery.refetch()}
        serial={state.serial}
        onSerial={(serial) => update({ serial })}
        onSubmitSearch={onSubmitSearch}
        getSeen={() => collectSeen(buffer.current, packageOf)}
        queryError={query.error}
        matchCase={matchCase}
        onToggleMatchCase={() => update({ matchCase: !matchCase })}
        search={state.search}
        onSearch={(text) => update({ search: text })}
        paused={paused}
        onTogglePause={() => (paused ? jumpToEnd() : setManualPause(true))}
        onClear={onClear}
        onCopy={onCopy}
        wrap={wrap}
        onToggleWrap={() => update({ wrap: !wrap })}
        statusText={statusText}
        statusColor={statusColor}
      />
      {state.serial && !mineProblem ? (
        <StreamSource
          key={`${streamKey}|${restartCount}`}
          serial={state.serial}
          minLevel={minLevel}
          packages={serverPackages}
          onLines={onLines}
          onStatus={onStatus}
          onConnection={setConnection}
        />
      ) : null}
      <View
        style={{ flex: 1, minHeight: 0 }}
        onLayout={(event) => setViewportWidth(event.nativeEvent.layout.width)}
      >
        {charProbe}
        <HorizontalScroller enabled={!wrap}>
          <FlatList
            key={wrap ? "wrap" : "nowrap"}
            style={wrap ? undefined : { minWidth: viewportWidth }}
            ref={listRef}
            data={visible}
            keyExtractor={(item) => String(item.id)}
            renderItem={renderItem}
            onScroll={onScroll}
            scrollEventThrottle={32}
            onContentSizeChange={onContentSizeChange}
            initialNumToRender={60}
            maxToRenderPerBatch={100}
            windowSize={11}
            contentContainerStyle={{
              paddingHorizontal: layout.compact ? 8 : 10,
              paddingVertical: 6,
            }}
            ListEmptyComponent={
              <Text
                style={{
                  fontSize: 12,
                  color: theme.colors.foregroundMuted,
                  padding: 4,
                }}
              >
                {!state.serial
                  ? "Select a device to start."
                  : search && source.length > 0
                    ? "No lines match the search."
                    : "No log lines yet."}
              </Text>
            }
          />
        </HorizontalScroller>
        {paused || canRestart ? (
          <View
            style={{
              position: "absolute",
              bottom: 10,
              left: 0,
              right: 0,
              alignItems: "center",
            }}
            pointerEvents="box-none"
          >
            <Pressable
              accessibilityRole="button"
              onPress={
                canRestart
                  ? () => {
                      setConnection({ status: "connecting" });
                      setRestartCount((n) => n + 1);
                    }
                  : jumpToEnd
              }
              style={{
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 14,
                backgroundColor: theme.colors.accent,
              }}
            >
              <Text
                style={{ fontSize: 12, color: theme.colors.accentForeground }}
              >
                {canRestart
                  ? "Restart logcat"
                  : newSincePause > 0
                    ? `${newSincePause} new lines · Resume`
                    : "Paused · Resume"}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}
