import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { SubscriptionEvent, SubscriptionInput } from "@getpaseo/plugin";
import type { PluginSubscriptionContext } from "@getpaseo/plugin/server";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import type { Entry, logcatSubscription } from "../shared/contracts";
import {
  adbEnv,
  describeError,
  deviceState,
  ensureAdbServer,
  processMap,
} from "./adb";
import { parseLine } from "./parse";

type Input = SubscriptionInput<typeof logcatSubscription>;
type Event = SubscriptionEvent<typeof logcatSubscription>;

const FLUSH_MS = 100;
const MAX_BATCH = 500;
const MAX_PENDING = 20_000;
/** Lines of history on the first start. More when the server filters by package. */
const BACKLOG_LINES = "500";
const BACKLOG_LINES_FILTERED = "5000";
const POLL_MS = 2_000;
/** How often an unseen pid may trigger an early process-map refresh. */
const MAP_REFRESH_MIN_MS = 300;
/** How long an exited process keeps its name, for lines that arrive after it died. */
const EXITED_NAME_MS = 30_000;
/** How long lines from a process without a name yet wait for one before being sent unnamed. */
const HOLD_UNNAMED_MS = 2_000;
/** Names a new app process has for a moment after zygote forks it, before it renames itself. */
const PLACEHOLDER_NAME =
  /^(app_process(32|64)?|<pre-initialized>|usap(32|64)|zygote(64)?)$/;

/** Every adb logcat child this plugin started, so the entry cleanup can stop them all. */
export const liveChildren = new Set<ChildProcessWithoutNullStreams>();

/** Aborted by the plugin's cleanup, so no stream loop starts another adb after unload. */
const shutdown = new AbortController();

export async function stopAllStreams() {
  shutdown.abort();
  await Promise.all(
    [...liveChildren].map((child) => terminateProcess(child, "SIGTERM")),
  );
  liveChildren.clear();
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/** "com.example.app:remote" → "com.example.app". */
export function packageOf(process: string) {
  const colon = process.indexOf(":");
  return colon === -1 ? process : process.slice(0, colon);
}

/**
 * Streams `adb logcat` to one subscriber. The handler returns at once and keeps working until
 * `signal` aborts: returning a promise would close the subscription when it settled.
 */
export function startLogcatStream(
  input: Input,
  context: PluginSubscriptionContext<Event>,
  getAdbPath: () => Promise<string>,
): void {
  void runStream(input, context, getAdbPath).catch((error) => {
    console.error("[logcat] stream failed:", describeError(error));
    void context.push({
      type: "status",
      state: "error",
      message: describeError(error),
    });
  });
}

async function runStream(
  input: Input,
  { push, signal: subscriberSignal }: PluginSubscriptionContext<Event>,
  getAdbPath: () => Promise<string>,
) {
  // Stop when the subscriber goes away or the plugin unloads, whichever comes first.
  const stop = new AbortController();
  for (const source of [subscriberSignal, shutdown.signal]) {
    if (source.aborted) stop.abort();
    else source.addEventListener("abort", () => stop.abort(), { once: true });
  }
  const signal = stop.signal;
  const adbPath = await getAdbPath();
  await ensureAdbServer(adbPath);
  const wanted = (input.packages ?? [])
    .map((p) => p.toLowerCase())
    .filter(Boolean);
  const isWanted = (process: string) => {
    const pkg = packageOf(process).toLowerCase();
    return wanted.some((w) => pkg.includes(w));
  };

  let nextId = 1;
  let lastTime = null as string | null;
  let lastStatus = "";
  const status = (
    state: Extract<Event, { type: "status" }>["state"],
    message?: string,
  ) => {
    const key = `${state}:${message ?? ""}`;
    if (key === lastStatus || signal.aborted) return;
    lastStatus = key;
    void push({ type: "status", state, message });
  };

  // Process names. Each `ps` result is merged in, and a pid that exits keeps its name for a while,
  // so lines a process wrote just before it died (a crash) still get its name. Lines are named as
  // they are parsed when the pid is known, else at flush time after an early refresh.
  const names = new Map<number, string>();
  const lastSeen = new Map<number, number>();
  let running = new Map<number, string>(); // the latest ps result only
  const missed = new Set<number>(); // pids a refresh ran for and did not find (already exited)
  /** When each still-unnamed line was parsed, by entry id. */
  const parsedAt = new Map<number, number>();
  /** The pid's real name, or undefined while unknown or a just-forked placeholder. */
  const knownName = (pid: number) => {
    const name = names.get(pid);
    return name && !PLACEHOLDER_NAME.test(name) ? name : undefined;
  };
  let lastRefresh = 0;
  let refreshing: Promise<void> | null = null;
  // Running processes of the wanted packages, to report restarts like Android Studio does.
  let watched = new Map<number, string>();
  let mapReady = false;

  const refreshNames = () => {
    refreshing ??= (async () => {
      try {
        running = await processMap(adbPath, input.serial, signal);
        const now = Date.now();
        lastRefresh = now;
        for (const [pid, name] of running) {
          names.set(pid, name); // also replaces the name of a reused pid
          lastSeen.set(pid, now);
          missed.delete(pid);
        }
        for (const [pid, seen] of lastSeen) {
          if (now - seen > EXITED_NAME_MS) {
            lastSeen.delete(pid);
            names.delete(pid);
          }
        }
        if (wanted.length > 0) noteWatched();
      } catch {
        // Device going away; the main loop notices.
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  };

  const noteWatched = () => {
    const now = new Map([...running].filter(([, name]) => isWanted(name)));
    if (mapReady) {
      for (const [pid, name] of watched) {
        if (!now.has(pid))
          pending.push(
            marker(
              `PROCESS ENDED (${pid}) for package ${packageOf(name)}`,
              name,
            ),
          );
      }
      for (const [pid, name] of now) {
        if (!watched.has(pid))
          pending.push(
            marker(
              `PROCESS STARTED (${pid}) for package ${packageOf(name)}`,
              name,
            ),
          );
      }
      if (pending.length > 0) scheduleFlush();
    }
    watched = now;
    mapReady = true;
    if (now.size > 0) {
      const [pid, name] = [...now][0]!;
      status(
        "live",
        now.size === 1
          ? `${packageOf(name)} (pid ${pid})`
          : `${now.size} processes`,
      );
    } else {
      status("waiting", `Waiting for ${input.packages!.join(", ")} to start…`);
    }
  };

  const marker = (msg: string, process: string): Entry => ({
    id: nextId++,
    time: "",
    pid: 0,
    tid: 0,
    level: "I",
    tag: "",
    msg: `---------------------------- ${msg} ----------------------------`,
    process,
  });

  // Batching: collect parsed lines and send them at most every FLUSH_MS.
  let pending: Entry[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing = false;

  const scheduleFlush = () => {
    if (flushTimer || flushing) return;
    flushTimer = setTimeout(flush, pending.length >= MAX_BATCH ? 0 : FLUSH_MS);
  };

  async function flush() {
    flushTimer = null;
    if (flushing || signal.aborted || pending.length === 0) return;
    flushing = true;
    try {
      while (pending.length > 0 && !signal.aborted) {
        let batch = pending.slice(0, MAX_BATCH);
        pending = pending.slice(batch.length);
        const unresolved = (e: Entry) =>
          e.pid > 0 && !e.process && !missed.has(e.pid) && !knownName(e.pid);
        if (batch.some(unresolved)) {
          // Throttle, but never skip: wait out the rest of the interval, then look again.
          const wait = MAP_REFRESH_MIN_MS - (Date.now() - lastRefresh);
          if (wait > 0) await sleep(wait, signal);
          await refreshNames();
        }
        // A process that just started may not have its name yet. Hold its lines (and everything
        // after them, to keep the order) for a moment rather than send them unnamed.
        const now = Date.now();
        const held = batch.findIndex(
          (e) =>
            unresolved(e) &&
            now - (parsedAt.get(e.id) ?? now) < HOLD_UNNAMED_MS,
        );
        if (held !== -1) {
          pending = [...batch.slice(held), ...pending];
          batch = batch.slice(0, held);
        }
        for (const entry of batch) {
          parsedAt.delete(entry.id);
          if (entry.pid <= 0 || entry.process) continue;
          const name = knownName(entry.pid);
          if (name) entry.process = name;
          else missed.add(entry.pid);
        }
        if (wanted.length > 0) batch = batch.filter((e) => isWanted(e.process));
        if (batch.length > 0) await push({ type: "lines", lines: batch });
        if (held !== -1) {
          // Come back once the next refresh is allowed.
          if (!flushTimer) flushTimer = setTimeout(flush, MAP_REFRESH_MIN_MS);
          break;
        }
      }
    } finally {
      flushing = false;
      if (pending.length > 0 && !flushTimer) scheduleFlush();
    }
  }

  signal.addEventListener("abort", () => {
    if (flushTimer) clearTimeout(flushTimer);
    pending = [];
    parsedAt.clear();
  });

  while (!signal.aborted) {
    const state = await deviceState(adbPath, input.serial, signal);
    if (signal.aborted) break;
    if (state !== "device") {
      // The server may have been stopped by another tool; restart it before the next check.
      await ensureAdbServer(adbPath);
      status("waiting", `Waiting for ${input.serial} (${state})…`);
      await sleep(POLL_MS, signal);
      continue;
    }

    await refreshNames();
    if (signal.aborted) break;

    const args = ["-s", input.serial, "logcat", "-v", "threadtime"];
    // Backfill: first start shows recent lines; a restart resumes from the last line we sent.
    args.push(
      "-T",
      lastTime ?? (wanted.length > 0 ? BACKLOG_LINES_FILTERED : BACKLOG_LINES),
    );
    args.push(`*:${input.minLevel}`);

    const child = spawnProcess(adbPath, args, { stdio: "pipe", env: adbEnv() });
    liveChildren.add(child);
    if (wanted.length === 0) status("live");

    let remainder = "";
    let stderrTail = "";
    // `-T <time>` starts with the lines at exactly that time, which were already sent. Skip only
    // those; comparing times as strings would break when the year rolls over or the clock moves.
    let skipAt: string | null = lastTime as string | null;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      const parts = (remainder + chunk).split("\n");
      remainder = parts.pop() ?? "";
      for (const raw of parts) {
        const entry = parseLine(raw.replace(/\r$/, ""), nextId);
        if (!entry) continue;
        if (skipAt !== null) {
          if (entry.time === skipAt) continue;
          skipAt = null;
        }
        nextId += 1;
        if (entry.time) lastTime = entry.time;
        entry.process = knownName(entry.pid) ?? "";
        if (!entry.process && entry.pid > 0) parsedAt.set(entry.id, Date.now());
        pending.push(entry);
      }
      if (pending.length > MAX_PENDING)
        pending = pending.slice(pending.length - MAX_PENDING);
      if (parsedAt.size > MAX_PENDING) parsedAt.clear(); // trimmed lines never get flushed
      scheduleFlush();
    });
    child.stderr.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-2000);
    });

    const exited = new Promise<number | null>((resolve) => {
      child.once("close", (code) => resolve(code));
      child.once("error", (error) => {
        stderrTail = describeError(error);
        resolve(-1);
      });
    });

    // Keep process names fresh (and report app starts and stops) while logcat runs.
    const mapWatch = (async () => {
      while (!signal.aborted && liveChildren.has(child)) {
        await sleep(POLL_MS, signal);
        if (signal.aborted || !liveChildren.has(child)) return;
        await refreshNames();
      }
    })();

    const onAbort = () => void terminateProcess(child, "SIGTERM");
    signal.addEventListener("abort", onAbort, { once: true });
    const code = await exited;
    signal.removeEventListener("abort", onAbort);
    liveChildren.delete(child);
    await mapWatch;
    if (signal.aborted) break;

    if (code === -1) {
      // adb could not start at all (bad path); retrying will not help.
      status("error", stderrTail || "Could not start adb.");
      return;
    }
    status("waiting", stderrTail.trim() || "logcat stopped; reconnecting…");
    await sleep(POLL_MS, signal);
  }
}
