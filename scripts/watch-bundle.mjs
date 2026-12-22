import {readFile} from "node:fs/promises";
import path from "node:path";

export const WATCH_PARTS = [
  "sync/watch/01-i18n.js",
  "sync/watch/02-catalog.js",
  "sync/watch/03-player.js",
  "sync/watch/04-probe.js",
  "sync/watch/05-sync.js",
  "sync/watch/06-proxy.js",
  "sync/watch/07-controls.js",
];

export async function readWatchSource(root = process.cwd()) {
  const parts = await Promise.all(
    WATCH_PARTS.map(file => readFile(path.resolve(root, file), "utf8")),
  );
  return parts.join("\n");
}
