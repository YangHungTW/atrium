// A plugin in a folder on this Mac, read for its preview: every path under it listed with lstat
// (a link is never followed, only said to be left out), and only what the parser asks for read,
// opened so that a link put there in between is not followed either.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { MAX_FILE_BYTES, MAX_PATHS, PluginRefused, parsePlugin, type PluginPreview } from "./plugin.ts";

/** What a folder is read with: the tests give one that records what was read. */
export interface FolderIo {
  lstat(path: string): Stats;
  readdir(path: string): string[];
  /** A file's text, opened without following a link, and no more than `max` bytes of it (more: undefined). */
  read(path: string, max: number): string | undefined;
}

export const folderIo: FolderIo = {
  lstat: (p) => lstatSync(p),
  readdir: (p) => readdirSync(p),
  read(p, max) {
    const fd = openSync(p, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const st = fstatSync(fd);
      if (!st.isFile() || st.size > max) return undefined;
      const buf = Buffer.alloc(st.size);
      let got = 0;
      while (got < st.size) {
        const n = readSync(fd, buf, got, st.size - got, got);
        if (!n) break;
        got += n;
      }
      return buf.subarray(0, got).toString("utf8");
    } finally { closeSync(fd); }
  },
};

/** Folders that are not the plugin's: what git keeps of it. */
const NOT_THE_PLUGIN = new Set([".git"]);
const MAX_DEPTH = 16;

/**
 * Preview the plugin in a folder on this Mac (an absolute path, or one starting with ~/). The
 * folder itself may be reached through a link (the user named it); nothing under it is.
 * Throws PluginRefused with why, in the user's words.
 */
export function previewFolder(given: string, io: FolderIo = folderIo): PluginPreview {
  const typed = String(given ?? "").trim();
  if (!typed) throw new PluginRefused("請填 plugin 資料夾的路徑");
  const path = typed === "~" || typed.startsWith("~/") ? join(homedir(), typed.slice(1)) : typed;
  if (!isAbsolute(path)) throw new PluginRefused("請填完整路徑（以 / 或 ~/ 開頭）");
  let root: string;
  try { root = realpathSync(path); } catch { throw new PluginRefused("這台 Mac 上找不到這個資料夾"); }
  if (!io.lstat(root).isDirectory()) throw new PluginRefused("這個路徑不是資料夾");

  const paths: string[] = [], links: string[] = [], sizes = new Map<string, number>();
  const walk = (rel: string, depth: number) => {
    let names: string[];
    try { names = io.readdir(rel ? join(root, rel) : root).sort(); } catch { throw new PluginRefused(`讀不到資料夾「${rel || "."}」`); }
    for (const name of names) {
      // One past the limit is enough for the parser to say there are too many.
      if (paths.length + links.length > MAX_PATHS) return;
      const sub = rel ? `${rel}/${name}` : name;
      if (!rel && NOT_THE_PLUGIN.has(name)) continue;
      const st = io.lstat(join(root, sub));
      if (st.isSymbolicLink()) links.push(sub);
      else if (st.isDirectory()) {
        if (depth >= MAX_DEPTH) throw new PluginRefused(`資料夾太深（上限 ${MAX_DEPTH} 層）`);
        walk(sub, depth + 1);
      } else if (st.isFile()) { paths.push(sub); sizes.set(sub, st.size); }
      // Anything else (a socket, a device) is neither read nor listed.
    }
  };
  walk("", 0);

  return parsePlugin({
    paths,
    links,
    size: (p) => sizes.get(p),
    read: (p) => {
      if (!sizes.has(p)) return undefined;
      try { return io.read(join(root, p), MAX_FILE_BYTES); } catch { return undefined; }
    },
  });
}
