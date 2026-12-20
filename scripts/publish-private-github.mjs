#!/usr/bin/env node
import {execFileSync} from "node:child_process";
import {statSync} from "node:fs";
import {copyFile, lstat, mkdir, readFile, readdir, rm, stat} from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const projectRoot = process.cwd();
const publicExportRoot = path.resolve(projectRoot, "work", "github-export");
const exportRoot = path.resolve(projectRoot, "work", "github-private-export");
const relativeExport = path.relative(projectRoot, exportRoot);
if (path.basename(exportRoot) !== "github-private-export" ||
    relativeExport.startsWith("..") || path.isAbsolute(relativeExport)) {
  throw new Error("私有导出目录不在当前项目 work/ 下，已停止");
}

const args = process.argv.slice(2);
const prepareOnly = args.includes("--prepare-only");
const remoteIndex = args.indexOf("--remote");
const explicitRemote = remoteIndex >= 0 ? args[remoteIndex + 1] : "";

function git(argumentsList, {cwd = exportRoot, allowFailure = false} = {}) {
  try {
    return execFileSync("git", argumentsList, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    if (allowFailure) return "";
    throw new Error(error.stderr?.toString().trim() || error.message);
  }
}

function run(command, commandArgs) {
  return execFileSync(command, commandArgs, {cwd:exportRoot, stdio:"inherit"});
}

function runNpm(commandArgs) {
  if (process.platform === "win32") {
    run(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", ["npm", ...commandArgs].join(" ")]);
    return;
  }
  run("npm", commandArgs);
}

async function exists(target) {
  try {
    await lstat(target);
    return true;
  } catch {
    return false;
  }
}

async function copyEntry(from, to) {
  const info = await stat(from);
  if (info.isDirectory()) {
    await mkdir(to, {recursive:true});
    for (const name of await readdir(from)) {
      await copyEntry(path.join(from, name), path.join(to, name));
    }
    return;
  }
  await mkdir(path.dirname(to), {recursive:true});
  await copyFile(from, to);
}

async function cleanExport() {
  const resolved = path.resolve(exportRoot);
  if (resolved !== exportRoot || path.basename(resolved) !== "github-private-export") {
    throw new Error("拒绝清理非私有导出目录");
  }
  for (const name of await readdir(resolved)) {
    if (name === ".git" || name === "node_modules") continue;
    const target = path.resolve(resolved, name);
    if (path.dirname(target) !== resolved) throw new Error("拒绝清理导出目录外的路径");
    await rm(target, {recursive:true, force:true});
  }
}

function remoteForRepository() {
  let projectRemote = "";
  try {
    projectRemote = git(["config", "--get", "remote.private.url"], {cwd:projectRoot});
  } catch {
    projectRemote = "";
  }
  let existingRemote = "";
  if (repositoryExists()) existingRemote = git(["remote", "get-url", "origin"], {allowFailure:true});
  const remote = explicitRemote || existingRemote || projectRemote || process.env.GITHUB_PRIVATE_REPO;
  if (!remote || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(remote)) {
    throw new Error("需要私有 GitHub HTTPS 仓库地址；使用 --remote、GITHUB_PRIVATE_REPO 或 remote.private 指定");
  }
  return remote;
}

function repositoryExists() {
  try {
    return statSync(path.join(exportRoot, ".git")).isDirectory();
  } catch {
    return false;
  }
}

async function prepareRepository() {
  if (!(await exists(path.join(publicExportRoot, ".git"))) ||
      git(["status", "--porcelain", "--untracked-files=no"], {cwd:publicExportRoot})) {
    throw new Error("公开导出仓库缺失或有未提交改动；请先运行 npm run github:sync");
  }
  await mkdir(exportRoot, {recursive:true});
  if (!(await exists(path.join(exportRoot, ".git")))) git(["init", "-b", "main"]);
  const remote = remoteForRepository();
  const existingRemote = git(["remote", "get-url", "origin"], {allowFailure:true});
  if (existingRemote) git(["remote", "set-url", "origin", remote]);
  else git(["remote", "add", "origin", remote]);
  if (!git(["config", "user.name"], {allowFailure:true})) {
    git(["config", "user.name", "yue2719200"]);
  }
  if (!git(["config", "user.email"], {allowFailure:true})) {
    git(["config", "user.email", "yue2719200@users.noreply.github.com"]);
  }
  const heads = git(["ls-remote", "--heads", "origin", "main"]);
  if (heads) {
    git(["fetch", "origin", "main"]);
    git(["reset", "--hard", "FETCH_HEAD"]);
  } else if (git(["rev-parse", "--verify", "HEAD"], {allowFailure:true})) {
    git(["update-ref", "-d", "HEAD"]);
  }

  await cleanExport();
  const files = execFileSync("git", ["ls-files", "-z"], {
    cwd: publicExportRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).split("\0").filter(Boolean);
  for (const relative of files) {
    await copyEntry(path.join(publicExportRoot, relative), path.join(exportRoot, relative));
  }

  const overlays = [
    ["data/source-presets.json", "private/source-presets.json"],
    ["data/source-policy.json", "private/source-policy.json"],
    ["data/sources", "private/sources"],
    ["wrangler.jsonc", "private/wrangler.jsonc"],
    ["android/app/src/local/assets/channels.json", "private/channels-full.json"],
    ["docs/private/README.md", "private/README.md"],
  ];
  for (const [from, to] of overlays) {
    const source = path.join(projectRoot, from);
    if (!(await exists(source))) throw new Error(`私有白名单源文件缺失：${from}`);
    await copyEntry(source, path.join(exportRoot, to));
  }
  git(["add", "-A"]);
}

function assertNoSecrets() {
  const files = git(["ls-files"]).split("\n").filter(Boolean);
  const forbidden = [
    /(?:^|\/)(?:sync-private\.json|relay-secret\.txt|TV-Home\.html|TV-Private-Sync\.html)$/,
    /^android\/app\/src\/local(?:\/|$)/,
    /(?:^|\/)(?:\.env(?:\..+)?|.*\.(?:pem|p12|pfx|jks|keystore))$/,
  ];
  for (const file of files) {
    if (forbidden.some(pattern => pattern.test(file))) {
      throw new Error(`私有仓库出现禁止入库的秘密文件：${file}`);
    }
  }
  return files.length;
}

await prepareRepository();
const fileCount = assertNoSecrets();
runNpm(["ci", "--ignore-scripts"]);
runNpm(["test"]);
runNpm(["run", "build:demo"]);
run("git", ["diff", "--exit-code"]);

const staged = git(["diff", "--cached", "--name-only"]);
const status = git(["status", "--porcelain", "--untracked-files=all"]);
if (status.split("\n").some(line => line.startsWith("?? "))) {
  throw new Error("私有导出仓库出现未忽略文件，已停止提交");
}
const version = JSON.parse(await readFile(path.join(exportRoot, "package.json"), "utf8")).version;
console.log(`私有导出验证通过：${version}，${fileCount} 个文件，${staged ? staged.split("\n").length : 0} 个变更`);

if (prepareOnly) {
  console.log("仅准备模式：未提交、未推送");
  process.exit(0);
}
if (!staged) {
  console.log("私有仓库已是最新");
  process.exit(0);
}
git(["commit", "-m", `chore: sync private worktree v${version}`]);
git(["push", "-u", "origin", "main"]);
console.log(`已同步私有 GitHub main：${git(["rev-parse", "--short", "HEAD"])}`);
