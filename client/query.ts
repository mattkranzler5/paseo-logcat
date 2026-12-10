import { LEVELS, type Entry, type Level } from "../shared/contracts";

/**
 * Android Studio's Logcat query language
 * (https://developer.android.com/studio/debug/logcat#key-value-search).
 *
 *   tag:foo  package:com.x  process:com.x:remote  message:foo  line:foo   contains, any case
 *   -tag:foo                                                               does not contain
 *   tag~:My.*Tag  -tag~:…                                                  regular expression
 *   package:mine                                                           the workspace's app(s)
 *   level:WARN                                                             this level or higher
 *   age:30s | 5m | 3h | 1d                                                 newer than
 *   is:crash  is:stacktrace
 *   name:…                                                                 a label; never filters
 *   &  |  ( )                                                              & binds tighter than |
 *   plain words                                                            the line contains them
 *
 * Terms separated only by spaces are ANDed with the lowest precedence, except that positive terms
 * with the same key are ORed: `tag:foo tag:bar package:app` is `(tag:foo | tag:bar) & package:app`.
 * Neighbouring plain words form one phrase: `foo bar` matches "foo bar".
 */

const KEYS = [
  "tag",
  "package",
  "process",
  "message",
  "line",
  "level",
  "age",
  "is",
  "name",
] as const;
type Key = (typeof KEYS)[number];
const TEXT_KEYS = new Set<Key>([
  "tag",
  "package",
  "process",
  "message",
  "line",
]);

type Token =
  | { kind: "(" | ")" | "&" | "|" }
  | { kind: "word"; text: string; quoted: boolean; startsQuoted: boolean };

type Node =
  | { type: "and" | "or"; children: Node[] }
  | { type: "term"; key: Key; value: string; negate: boolean; regex: boolean }
  | { type: "text"; value: string }
  | { type: "all" };

export interface QueryContext {
  matchCase: boolean;
  /** The ids `package:mine` stands for; undefined while they are being looked up. */
  mine?: string[];
}

export interface CompiledQuery {
  /** True when the query filters nothing. */
  empty: boolean;
  test(entry: Entry, now: number): boolean;
  /** Packages every shown line must belong to, so the server can drop the rest early. */
  packages?: string[];
  /** The lowest level a shown line can have, so the server can drop lower ones early. */
  minLevel?: Level;
  usesMine: boolean;
  /** The last name: term. */
  name?: string;
  /** Set when the query could not be parsed; `test` then matches the whole text. */
  error?: string;
}

class QueryError extends Error {}

function tokenize(query: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < query.length) {
    const c = query[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (c === "(" || c === ")" || c === "&" || c === "|") {
      tokens.push({ kind: c });
      i++;
    } else {
      let text = "";
      let quoted = false;
      const startsQuoted = c === "'" || c === '"';
      while (i < query.length && !/[\s()&|]/.test(query[i]!)) {
        const q = query[i]!;
        if (q === "'" || q === '"') {
          const end = query.indexOf(q, i + 1);
          if (end === -1) throw new QueryError(`Missing closing ${q}`);
          text += query.slice(i + 1, end);
          quoted = true;
          i = end + 1;
        } else if (q === "\\" && i + 1 < query.length) {
          text += query[i + 1];
          i += 2;
        } else {
          text += q;
          i++;
        }
      }
      tokens.push({ kind: "word", text, quoted, startsQuoted });
    }
  }
  return tokens;
}

const TERM = new RegExp(`^(-?)(${KEYS.join("|")})(~?):([\\s\\S]+)$`, "i");

function wordNode(token: Extract<Token, { kind: "word" }>): Node {
  // A word that starts with a quote is plain text, even if it looks like key:value.
  const match = token.startsQuoted ? null : TERM.exec(token.text);
  if (!match) return { type: "text", value: token.text };
  const [, minus, key, tilde, value] = match;
  const k = key!.toLowerCase() as Key;
  if ((minus || tilde) && !TEXT_KEYS.has(k)) {
    throw new QueryError(`${k}: does not support - or ~`);
  }
  return {
    type: "term",
    key: k,
    value: value!,
    negate: !!minus,
    regex: !!tilde,
  };
}

function parse(tokens: Token[]): Node {
  let pos = 0;
  const peek = () => tokens[pos];

  function sequence(): Node {
    const items: Node[] = [];
    while (pos < tokens.length && peek()!.kind !== ")") items.push(or());
    return combineSequence(items);
  }
  function or(): Node {
    const children = [and()];
    while (peek()?.kind === "|") {
      pos++;
      children.push(and());
    }
    return children.length === 1 ? children[0]! : { type: "or", children };
  }
  function and(): Node {
    const children = [primary()];
    while (peek()?.kind === "&") {
      pos++;
      children.push(primary());
    }
    return children.length === 1 ? children[0]! : { type: "and", children };
  }
  function primary(): Node {
    const token = tokens[pos++];
    if (!token) throw new QueryError("The query ends too early");
    if (token.kind === "(") {
      const inner = sequence();
      if (tokens[pos++]?.kind !== ")") throw new QueryError("Missing )");
      return inner;
    }
    if (token.kind === "word") return wordNode(token);
    throw new QueryError(`Unexpected ${token.kind}`);
  }

  const root = sequence();
  if (pos < tokens.length) throw new QueryError("Unexpected )");
  return root;
}

/** Joins neighbouring plain words into phrases and ORs positive terms that share a key. */
function combineSequence(items: Node[]): Node {
  const merged: Node[] = [];
  for (const item of items) {
    const last = merged[merged.length - 1];
    if (item.type === "text" && last?.type === "text") {
      merged[merged.length - 1] = {
        type: "text",
        value: `${last.value} ${item.value}`,
      };
    } else {
      merged.push(item);
    }
  }
  const byKey = new Map<Key, Node[]>();
  const rest: Node[] = [];
  for (const item of merged) {
    if (item.type === "term" && !item.negate && item.key !== "name") {
      const group = byKey.get(item.key) ?? [];
      group.push(item);
      byKey.set(item.key, group);
    } else {
      rest.push(item);
    }
  }
  const children = [
    ...[...byKey.values()].map((group): Node =>
      group.length === 1 ? group[0]! : { type: "or", children: group },
    ),
    ...rest,
  ];
  if (children.length === 0) return { type: "all" };
  return children.length === 1 ? children[0]! : { type: "and", children };
}

const LEVEL_WORDS: Record<string, Level> = {
  v: "V",
  verbose: "V",
  d: "D",
  debug: "D",
  i: "I",
  info: "I",
  w: "W",
  warn: "W",
  warning: "W",
  e: "E",
  error: "E",
  a: "F",
  assert: "F",
  f: "F",
  fatal: "F",
};
const AGE = /^(\d+)([smhd])$/i;
const AGE_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** A logcat time ("MM-DD HH:MM:SS.mmm", no year) as epoch ms, in this client's time zone. */
function entryTime(time: string, now: number): number | null {
  const m = /^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d{3})$/.exec(time);
  if (!m) return null;
  const year = new Date(now).getFullYear();
  let t = new Date(
    year,
    +m[1]! - 1,
    +m[2]!,
    +m[3]!,
    +m[4]!,
    +m[5]!,
    +m[6]!,
  ).getTime();
  if (t > now + 86_400_000)
    t = new Date(
      year - 1,
      +m[1]! - 1,
      +m[2]!,
      +m[3]!,
      +m[4]!,
      +m[5]!,
      +m[6]!,
    ).getTime();
  return t;
}

export function packageOf(process: string) {
  const colon = process.indexOf(":");
  return colon === -1 ? process : process.slice(0, colon);
}

/** The text `line:` and plain words match: every field, as Android Studio shows them. */
export function lineText(e: Entry) {
  if (!e.time) return e.msg;
  return `${e.time} ${e.pid}-${e.tid} ${e.tag} ${packageOf(e.process)} ${e.level} ${e.msg}`;
}

const STACK_LINE = /^\s*(at\s+\S+\(.*\)|Caused by: |\.\.\. \d+ more$)/;
const EXCEPTION_HEAD = /^([\w$]+\.)+[\w$]*(Exception|Error|Throwable)(: |$)/;

type Test = (e: Entry, now: number) => boolean;

function compileNode(node: Node, ctx: QueryContext): Test {
  switch (node.type) {
    case "all":
      return () => true;
    case "and": {
      const tests = node.children.map((c) => compileNode(c, ctx));
      return (e, now) => tests.every((t) => t(e, now));
    }
    case "or": {
      const tests = node.children.map((c) => compileNode(c, ctx));
      return (e, now) => tests.some((t) => t(e, now));
    }
    case "text": {
      const match = contains(node.value, ctx.matchCase);
      return (e) => match(lineText(e));
    }
    case "term":
      return compileTerm(node, ctx);
  }
}

function contains(value: string, matchCase: boolean) {
  if (matchCase) return (s: string) => s.includes(value);
  const lower = value.toLowerCase();
  return (s: string) => s.toLowerCase().includes(lower);
}

function compileTerm(
  node: Extract<Node, { type: "term" }>,
  ctx: QueryContext,
): Test {
  const { key, value } = node;
  let test: Test;
  if (TEXT_KEYS.has(key)) {
    const field: (e: Entry) => string =
      key === "tag"
        ? (e) => e.tag
        : key === "message"
          ? (e) => e.msg
          : key === "process"
            ? (e) => e.process
            : key === "package"
              ? (e) => packageOf(e.process)
              : lineText;
    if (key === "package" && !node.regex && value.toLowerCase() === "mine") {
      const mine = new Set(ctx.mine ?? []);
      test = (e) => mine.has(packageOf(e.process));
    } else if (node.regex) {
      let re: RegExp;
      try {
        re = new RegExp(value, ctx.matchCase ? "" : "i");
      } catch {
        throw new QueryError(`Invalid regular expression: ${value}`);
      }
      test = (e) => re.test(field(e));
    } else {
      const match = contains(value, ctx.matchCase);
      test = (e) => match(field(e));
    }
  } else if (key === "level") {
    const level = LEVEL_WORDS[value.toLowerCase()];
    if (!level) throw new QueryError(`Unknown level: ${value}`);
    const min = LEVELS.indexOf(level);
    test = (e) => LEVELS.indexOf(e.level) >= min;
  } else if (key === "age") {
    const m = AGE.exec(value);
    if (!m)
      throw new QueryError(`age: needs a number and s, m, h or d, like age:5m`);
    const ms = +m[1]! * AGE_MS[m[2]!.toLowerCase() as keyof typeof AGE_MS];
    test = (e, now) => {
      const t = entryTime(e.time, now);
      return t !== null && now - t <= ms;
    };
  } else if (key === "is") {
    const what = value.toLowerCase();
    if (what === "crash") {
      test = (e) =>
        e.level === "F" ||
        (e.tag === "AndroidRuntime" && e.level === "E") ||
        /\bFatal signal \d+/.test(e.msg);
    } else if (what === "stacktrace") {
      test = (e) => STACK_LINE.test(e.msg) || EXCEPTION_HEAD.test(e.msg);
    } else {
      throw new QueryError(
        `Unknown is: value ${value} (use crash or stacktrace)`,
      );
    }
  } else {
    // name: labels a query and never filters.
    return () => true;
  }
  return node.negate ? (e, now) => !test(e, now) : test;
}

function visit(node: Node, fn: (n: Node) => void) {
  fn(node);
  if (node.type === "and" || node.type === "or")
    node.children.forEach((c) => visit(c, fn));
}

/** Packages a line must belong to for the whole query to match, when the query says so. */
function requiredPackages(root: Node, ctx: QueryContext): string[] | undefined {
  const conjuncts = root.type === "and" ? root.children : [root];
  for (const node of conjuncts) {
    const terms = node.type === "or" ? node.children : [node];
    if (
      !terms.every(
        (t) =>
          t.type === "term" && t.key === "package" && !t.negate && !t.regex,
      )
    ) {
      continue;
    }
    const packages: string[] = [];
    for (const t of terms as Extract<Node, { type: "term" }>[]) {
      if (t.value.toLowerCase() === "mine") {
        if (!ctx.mine || ctx.mine.length === 0) return undefined;
        packages.push(...ctx.mine);
      } else {
        packages.push(t.value);
      }
    }
    return packages;
  }
  return undefined;
}

/** The lowest level every match needs, from a top-level level: term (or an OR of them). */
function requiredLevel(root: Node): Level | undefined {
  const conjuncts = root.type === "and" ? root.children : [root];
  let best: Level | undefined;
  for (const node of conjuncts) {
    const terms = node.type === "or" ? node.children : [node];
    if (!terms.every((t) => t.type === "term" && t.key === "level")) continue;
    const levels = (terms as Extract<Node, { type: "term" }>[]).map(
      (t) => LEVEL_WORDS[t.value.toLowerCase()],
    );
    if (levels.some((l) => !l)) continue;
    const lowest = levels.reduce((a, b) =>
      LEVELS.indexOf(a!) <= LEVELS.indexOf(b!) ? a : b,
    )!;
    if (!best || LEVELS.indexOf(lowest) > LEVELS.indexOf(best)) best = lowest;
  }
  return best;
}

export function compileQuery(query: string, ctx: QueryContext): CompiledQuery {
  if (!query.trim()) return { empty: true, test: () => true, usesMine: false };
  try {
    const root = parse(tokenize(query));
    let usesMine = false;
    let name: string | undefined;
    let filters = false;
    visit(root, (n) => {
      if (
        n.type === "term" &&
        n.key === "package" &&
        !n.regex &&
        n.value.toLowerCase() === "mine"
      ) {
        usesMine = true;
      }
      if (n.type === "term" && n.key === "name") name = n.value;
      else if (n.type === "term" || n.type === "text") filters = true;
    });
    return {
      empty: !filters,
      test: compileNode(root, ctx),
      packages: requiredPackages(root, ctx),
      minLevel: requiredLevel(root),
      usesMine,
      name,
    };
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    // Fall back to matching the text as typed, so a half-typed query still narrows the list.
    const match = contains(query.trim(), ctx.matchCase);
    return {
      empty: false,
      test: (e) => match(lineText(e)),
      usesMine: false,
      error: error.message,
    };
  }
}
