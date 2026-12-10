import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const SKIP = new Set([
  "node_modules",
  ".git",
  ".gradle",
  ".idea",
  "build",
  "out",
  ".cxx",
  "Pods",
  "DerivedData",
  "build-logic",
  "buildSrc",
]);
const MAX_DEPTH = 4;
const BUILD_FILES = new Set(["build.gradle", "build.gradle.kts"]);

// Matches `id("com.android.application")`, `id 'com.android.application'`,
// `alias(libs.plugins.androidApplication)` and `alias(libs.plugins.android.application)`.
const APP_PLUGIN =
  /com\.android\.application|plugins\.android[._-]?application/i;
const APPLICATION_ID = /\bapplicationId\s*=?\s*\(?\s*["']([\w.]+)["']/;
const SUFFIX = /\bapplicationIdSuffix\s*=?\s*\(?\s*["']([\w.]+)["']/g;

async function findBuildFiles(dir: string, depth: number, out: string[]) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isFile() && BUILD_FILES.has(entry.name))
      out.push(join(dir, entry.name));
    else if (
      entry.isDirectory() &&
      depth < MAX_DEPTH &&
      !SKIP.has(entry.name) &&
      !entry.name.startsWith(".")
    ) {
      await findBuildFiles(join(dir, entry.name), depth + 1, out);
    }
  }
}

/**
 * The application ids an Android project in `directory` builds, for `package:mine`. Reads
 * `applicationId` from each app module's Gradle file, plus the id with each `applicationIdSuffix`
 * (debug builds often add `.debug`). Ids set only in convention plugins are not found.
 */
export async function projectPackages(directory: string): Promise<string[]> {
  const files: string[] = [];
  await findBuildFiles(directory, 0, files);
  const ids: string[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch {
      continue;
    }
    if (!APP_PLUGIN.test(text)) continue;
    const base = APPLICATION_ID.exec(text)?.[1];
    if (!base) continue;
    ids.push(base);
    for (const match of text.matchAll(SUFFIX)) {
      const suffix = match[1]!;
      ids.push(base + (suffix.startsWith(".") ? suffix : `.${suffix}`));
    }
  }
  return [...new Set(ids)];
}
