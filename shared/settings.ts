import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

const LEVEL_QUERY: Record<string, string> = {
  D: "level:debug",
  I: "level:info",
  W: "level:warn",
  E: "level:error",
  F: "level:assert",
};

export const logcatSettings = defineSettings({
  id: "logcat",
  scope: "host",
  version: 2,
  schema: z.object({
    /** Absolute path to adb. Empty means auto-detect. */
    adbPath: z.string().default(""),
    /** How many lines the panel keeps in memory. */
    bufferSize: z.number().int().min(500).max(50000).default(5000),
    /** The query a new Logcat tab starts with, like Android Studio's default filter. */
    defaultFilter: z.string().default(""),
  }),
  migrate(values, fromVersion) {
    const old = (values ?? {}) as Record<string, unknown>;
    if (fromVersion < 2) {
      const { defaultLevel, ...rest } = old;
      return {
        ...rest,
        defaultFilter: LEVEL_QUERY[String(defaultLevel)] ?? "",
      };
    }
    return old;
  },
});

export const DEFAULT_BUFFER_SIZE = 5000;
export { LEVEL_QUERY };
