import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadIdentityUtils() {
  const source = fs.readFileSync(path.join(root, "public", "identity-utils.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(source, context);
  return context.YuauxuanIdentity;
}

test("identity utils normalizes conflictNames and prefers them over legacy fields", () => {
  const identity = loadIdentityUtils();
  const names = identity.conflictNames({
    conflictNames: ["MBC", " SBS ", "mbc", null, { displayName: "MBC Drama" }],
    conflictingNames: ["Legacy"],
  });
  assert.deepEqual([...names], ["MBC", "SBS", "MBC Drama"]);
  assert.equal(identity.hasIdentityConflict({ identityConflict: true }), true);
  assert.equal(identity.hasIdentityConflict({ conflictNames: ["MBC", "SBS"] }), true);
  assert.equal(identity.hasIdentityConflict({ conflictNames: [] }), false);
});

test("identity utils supports legacy arrays and delimited strings", () => {
  const identity = loadIdentityUtils();
  assert.deepEqual(
    [...identity.conflictNames({ conflictingNames: ["MBC", { name: "SBS" }, { rawName: "KBS" }] })],
    ["MBC", "SBS", "KBS"],
  );
  assert.deepEqual(
    [...identity.conflictNames({ conflictNames: "MBC，SBS；KBS / TVN" })],
    ["MBC", "SBS", "KBS / TVN"],
  );
});

test("identity conflict descriptions expose explicit warning copy and never auto-failover", () => {
  const identity = loadIdentityUtils();
  const conflicted = {
    identityConflict: true,
    conflictNames: ["MBC", "SBS"],
  };
  const description = identity.describeIdentityConflict(conflicted);
  assert.equal(description.title, "身份待确认");
  assert.equal(description.label, "同名 URL 多身份");
  assert.deepEqual([...description.names], ["MBC", "SBS"]);
  assert.match(description.summary, /MBC \/ SBS/);
  assert.equal(identity.isSafeFailoverCandidate(conflicted), false);
  assert.equal(identity.isSafeFailoverCandidate({ identityConflict: false }), true);
});

test("frontend wires identity warnings into detail cards, channel cards, player, and service worker", () => {
  const html = fs.readFileSync(path.join(root, "public", "index.html"), "utf8");
  const app = fs.readFileSync(path.join(root, "public", "app.js"), "utf8");
  const css = fs.readFileSync(path.join(root, "public", "styles.css"), "utf8");
  const sw = fs.readFileSync(path.join(root, "public", "sw.js"), "utf8");

  assert.ok(html.indexOf("/identity-utils.js") > 0);
  assert.ok(html.indexOf("/identity-utils.js") < html.indexOf("/app.js"));
  assert.match(html, /id="playerIdentityWarning"/);
  assert.match(app, /身份待确认 · 同名 URL 多身份/);
  assert.match(app, /identityUtils\.isSafeFailoverCandidate/);
  assert.match(css, /\.candidate-item\.is-conflict/);
  assert.match(css, /\.player-identity-warning/);
  assert.match(css, /\.status-pill--conflict/);
  assert.match(sw, /\/identity-utils\.js/);
});
