import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readPublic = (name) => fs.readFileSync(path.join(root, "public", name), "utf8");

test("blocked probe status stays a first-class unavailable state", () => {
  const app = readPublic("app.js");
  const css = readPublic("styles.css");
  assert.match(app, /blocked:\s*\{\s*label:\s*"受限 \/ 拒绝"/);
  assert.match(app, /\["offline",\s*"unsupported",\s*"blocked"\]\.includes/);
  assert.match(css, /\.status-pill--blocked/);
  assert.match(css, /\.player-source__dot\.is-blocked/);
});

test("admin token input is session-only and attached to API requests", () => {
  const html = readPublic("index.html");
  const app = readPublic("app.js");
  assert.match(html, /id="adminTokenInput"[^>]*type="password"/);
  assert.match(html, /sessionStorage，不保存到磁盘/);
  assert.match(app, /sessionStorage\.getItem\(ADMIN_TOKEN_STORAGE_KEY\)/);
  assert.match(app, /sessionStorage\.setItem\(ADMIN_TOKEN_STORAGE_KEY/);
  assert.match(app, /headers\["x-admin-token"\]\s*=\s*token/);
  assert.match(app, /response\.status\s*===\s*401/);
  assert.match(app, /YUANXUAN_ADMIN_TOKEN/);
  assert.doesNotMatch(app, /localStorage/);
});

test("hub browsing separates channel kinds and persists favorites without browser disk tokens", () => {
  const html = readPublic("index.html");
  const app = readPublic("app.js");
  const css = readPublic("styles.css");
  for (const kind of ["all", "live", "regional", "replay", "favorites", "recent"]) {
    assert.match(html, new RegExp(`data-kind="${kind}"`));
  }
  assert.match(html, /id="detailFavoriteButton"/);
  assert.match(app, /indexedDB/);
  assert.match(app, /function channelKindBuckets/);
  assert.match(app, /function rememberPlayback/);
  assert.match(app, /lastGoodLines/);
  assert.match(css, /\.favorite-mark/);
  assert.match(css, /\.candidate-item__stable/);
});
