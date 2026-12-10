/** Autocomplete for the query field, modelled on Android Studio's Logcat filter popup. */

export interface Suggestion {
  /** What replaces the word under the cursor. Ends with ":" for a bare key, else with a space. */
  insert: string;
  /** Shown on the left. */
  label: string;
  /** Shown muted on the right. */
  description?: string;
  /** How many leading characters of `label` match what was typed (highlighted). */
  matched: number;
}

export interface SuggestionResult {
  /** The range of the word under the cursor, which a suggestion replaces. */
  start: number;
  end: number;
  items: Suggestion[];
}

export interface SeenValues {
  tags: string[];
  packages: string[];
  processes: string[];
}

const LEVEL_VALUES = ["assert", "debug", "error", "info", "verbose", "warn"];
const AGE_VALUES = ["30s", "1m", "5m", "1h", "1d"];
const AGE_TEXT: Record<string, string> = {
  "30s": "the last 30 seconds",
  "1m": "the last minute",
  "5m": "the last 5 minutes",
  "1h": "the last hour",
  "1d": "the last day",
};

const KEY_INFO: { key: string; description: string; text: boolean }[] = [
  { key: "age", description: "Filter by how recent the line is", text: false },
  { key: "is", description: "Filter crashes or stack traces", text: false },
  { key: "level", description: "Filter by this level or higher", text: false },
  { key: "line", description: "Filter by the whole line", text: true },
  { key: "message", description: "Filter by message", text: true },
  { key: "name", description: "Name this query", text: false },
  { key: "package", description: "Filter by package name", text: true },
  { key: "process", description: "Filter by process name", text: true },
  { key: "tag", description: "Filter by tag", text: true },
];

export const TIPS = [
  'Terms with the same key combine with OR: "tag:foo tag:bar" means "foo or bar"',
  'Different keys combine with AND: "tag:foo level:error"',
  'Put - before a key to exclude matches: "-tag:chatty"',
  'Add ~ to match a regular expression: "tag~:My.*Tag"',
  'Group with & | and parentheses: "(tag:foo | level:error) & package:mine"',
  '"package:mine" is the app this workspace builds',
  '"age:5m" shows lines from the last five minutes',
  '"is:crash" and "is:stacktrace" find crashes',
  "Cc turns on match case",
  'Quote values with spaces: message:"connection lost"',
];

const SEPARATOR = /[\s()&|]/;
const MAX_ITEMS = 60;

function valueItems(key: string): Suggestion[] {
  switch (key) {
    case "level":
      return LEVEL_VALUES.map((v) => ({
        insert: `level:${v} `,
        label: `level:${v}`,
        description: `Filter by ${v.toUpperCase()} or higher`,
        matched: 0,
      }));
    case "is":
      return [
        {
          insert: "is:crash ",
          label: "is:crash",
          description: "Crashes",
          matched: 0,
        },
        {
          insert: "is:stacktrace ",
          label: "is:stacktrace",
          description: "Stack traces",
          matched: 0,
        },
      ];
    case "age":
      return AGE_VALUES.map((v) => ({
        insert: `age:${v} `,
        label: `age:${v}`,
        description: `Lines from ${AGE_TEXT[v]}`,
        matched: 0,
      }));
    default:
      return [];
  }
}

/** Suggestions for the word that ends at `cursor` in `query`. */
export function suggest(
  query: string,
  cursor: number,
  seen: SeenValues,
): SuggestionResult {
  let start = cursor;
  while (start > 0 && !SEPARATOR.test(query[start - 1]!)) start--;
  let end = cursor;
  while (end < query.length && !SEPARATOR.test(query[end]!)) end++;
  const typed = query.slice(start, cursor);
  const lower = typed.toLowerCase();
  const result = (items: Suggestion[]) => ({
    start,
    end,
    items: items.slice(0, MAX_ITEMS),
  });

  const term = /^(-?)([a-z]+)(~?):(.*)$/i.exec(typed);
  if (term) {
    const [, minus, rawKey, tilde, value] = term;
    const key = rawKey!.toLowerCase();
    const prefix = `${minus}${key}${tilde}:`;
    const v = value!.toLowerCase();
    let values: { value: string; description?: string }[];
    if (key === "level" || key === "is" || key === "age") {
      values = valueItems(key).map((s) => ({
        value: s.label.slice(key.length + 1),
        description: s.description,
      }));
    } else if (key === "package") {
      values = [
        { value: "mine", description: "The app this workspace builds" },
        ...seen.packages.map((p) => ({ value: p })),
      ];
    } else if (key === "process") {
      values = seen.processes.map((p) => ({ value: p }));
    } else if (key === "tag") {
      values = seen.tags.map((t) => ({ value: t }));
    } else {
      return result([]);
    }
    const starts = values.filter((x) => x.value.toLowerCase().startsWith(v));
    const contains = v
      ? values.filter(
          (x) =>
            !x.value.toLowerCase().startsWith(v) &&
            x.value.toLowerCase().includes(v),
        )
      : [];
    return result(
      [...starts, ...contains]
        .filter((x) => x.value.toLowerCase() !== v)
        .map((x) => ({
          insert: `${prefix}${/[\s()&|]/.test(x.value) ? `"${x.value}"` : x.value} `,
          label: `${prefix}${x.value}`,
          description: x.description,
          matched: x.value.toLowerCase().startsWith(v)
            ? prefix.length + v.length
            : prefix.length,
        })),
    );
  }

  // No colon yet: suggest keys (and the values of keys with a short, known list).
  const negate = lower.startsWith("-");
  const bare = negate ? lower.slice(1) : lower;
  const items: Suggestion[] = [];
  for (const info of KEY_INFO) {
    if (negate && !info.text) continue;
    if (!info.key.startsWith(bare)) continue;
    const head = negate ? `-${info.key}` : info.key;
    const values = negate || !bare ? [] : valueItems(info.key);
    if (values.length > 0) {
      items.push(...values.map((s) => ({ ...s, matched: typed.length })));
    } else {
      items.push({
        insert: `${head}:`,
        label: `${head}:`,
        description: info.description,
        matched: typed.length,
      });
    }
    if (info.key === "package" && !negate && bare) {
      items.push({
        insert: "package:mine ",
        label: "package:mine",
        description: "The app this workspace builds",
        matched: typed.length,
      });
    }
  }
  items.sort((a, b) => a.label.localeCompare(b.label));
  return result(items);
}

/** The most common values in recent lines, for value suggestions. */
export function collectSeen(
  entries: readonly { tag: string; process: string }[],
  packageOf: (process: string) => string,
): SeenValues {
  const count = (values: Iterable<string>) => {
    const counts = new Map<string, number>();
    for (const value of values)
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([value]) => value);
  };
  const recent = entries.slice(-5000);
  return {
    tags: count(recent.map((e) => e.tag)),
    packages: count(recent.map((e) => packageOf(e.process))),
    processes: count(recent.map((e) => e.process)),
  };
}
