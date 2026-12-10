import type { Entry, Level } from "../shared/contracts";

// "12-09 15:20:01.123  1234  1250 I ActivityManager: message"
const THREADTIME =
  /^(\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s+(.*?)\s*: (.*)$/;
// Some lines have an empty message, so the ": " separator ends the line.
const THREADTIME_EMPTY =
  /^(\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s+(.*?)\s*:$/;

export function parseLine(line: string, id: number): Entry | null {
  if (!line || line.startsWith("--------- beginning of")) return null;
  const match = THREADTIME.exec(line) ?? THREADTIME_EMPTY.exec(line);
  if (!match) {
    return {
      id,
      time: "",
      pid: 0,
      tid: 0,
      level: "I",
      tag: "",
      msg: line,
      process: "",
    };
  }
  const [, time, pid, tid, level, tag, msg] = match;
  return {
    id,
    time: time!,
    pid: Number(pid),
    tid: Number(tid),
    level: (level === "A" ? "F" : level) as Level,
    tag: tag!,
    msg: msg ?? "",
    process: "",
  };
}
