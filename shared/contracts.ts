import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const LEVELS = ["V", "D", "I", "W", "E", "F"] as const;
export const levelSchema = z.enum(LEVELS);
export type Level = z.infer<typeof levelSchema>;

export const deviceSchema = z.object({
  serial: z.string(),
  state: z.string(),
  model: z.string().optional(),
  /** What people call the device: the AVD name for emulators, the user-set name for phones. */
  name: z.string().optional(),
  /** Android version, e.g. "17" (or a codename on preview builds). */
  release: z.string().optional(),
  /** API level, e.g. "37.0" where the device reports a minor version, else "35". */
  api: z.string().optional(),
});
export type Device = z.infer<typeof deviceSchema>;

export const entrySchema = z.object({
  /** Monotonic id assigned by the server, unique within one stream. */
  id: z.number(),
  /** "MM-DD HH:MM:SS.mmm" as printed by logcat, or "" for unparsed lines. */
  time: z.string(),
  pid: z.number(),
  tid: z.number(),
  level: levelSchema,
  tag: z.string(),
  msg: z.string(),
  /** Process name from `ps`, e.g. "com.example.app" or "com.example.app:remote"; "" if unknown. */
  process: z.string(),
});
export type Entry = z.infer<typeof entrySchema>;

export const devicesRpc = defineRpc({
  name: "logcat.devices",
  input: z.object({}),
  output: z.object({
    devices: z.array(deviceSchema),
    error: z.string().optional(),
  }),
});

/** The app ids the workspace's Android project builds, for `package:mine`. */
export const projectPackagesRpc = defineRpc({
  name: "logcat.project-packages",
  input: z.object({ directory: z.string(), serial: z.string().optional() }),
  output: z.object({
    /** Every id found, best first: installed on `serial` before not installed. */
    packages: z.array(z.string()),
    error: z.string().optional(),
  }),
});

export const clearRpc = defineRpc({
  name: "logcat.clear",
  input: z.object({ serial: z.string() }),
  output: z.object({ ok: z.boolean(), error: z.string().optional() }),
});

export const streamStateSchema = z.enum([
  "starting",
  "live",
  "waiting",
  "ended",
  "error",
]);
export type StreamState = z.infer<typeof streamStateSchema>;

export const logcatSubscription = defineSubscription({
  name: "logcat.stream",
  input: z.object({
    serial: z.string(),
    minLevel: levelSchema,
    /**
     * When set, only lines from processes whose package contains one of these (case-insensitive)
     * are sent. The panel's query still decides what is shown; this only cuts traffic.
     */
    packages: z.array(z.string()).optional(),
  }),
  event: z.discriminatedUnion("type", [
    z.object({ type: z.literal("lines"), lines: z.array(entrySchema) }),
    z.object({
      type: z.literal("status"),
      state: streamStateSchema,
      message: z.string().optional(),
    }),
  ]),
});
