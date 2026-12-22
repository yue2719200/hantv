#!/usr/bin/env node
import {execFileSync} from "node:child_process";
import {copyFile, lstat, mkdir, readFile, readdir, rm, stat} from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const projectRoot = process.cwd();
const exportRoot = path.resolve(projectRoot, "work", "github-export");
const relativeExport = path.relative(projectRoot, exportRoot);
if (path.basename(exportRoot) !== "github-export" ||
    relativeExport.startsWith("..") || path.isAbsolute(relativeExport)) {
  throw new Error("GitHub 导出目录不在当前项目 work/ 下，已停止");
}

const args = process.argv.slice(2);
const prepareOnly = args.includes("--prepare-only");
const remoteIndex = args.indexOf("--remote");
const explicitRemote = remoteIndex >= 0 ? args[remoteIndex + 1] : "";

execFileSync(process.execPath, ["scripts/export-public-data.mjs"], {
  cwd: projectRoot,
  stdio: "inherit",
});

const rootFiles = [
  ".dockerignore",
  ".gitignore",
  "Dockerfile",
  "docker-compose.yml",
  "package.json",
  "package-lock.json",
  "start-hub.ps1",
  "start.cmd",
  "TV-Desktop.cmd",
  "LICENSE.apache-2.0.txt",
  "THIRD_PARTY_NOTICES.md",
  "ARCHITECTURE.md",
  "CHANGELOG.md",
  "SECURITY.md",
  "source-presets.example.json",
  "wrangler.example.jsonc",
];
const sourceTrees = ["src", "public", "public-data", "sync", "scripts", "test", ".github"];
const androidFiles = [
  "build.gradle",
  "settings.gradle",
  "gradle.properties",
  "gradlew",
  "gradlew.bat",
  "gradle/wrapper/gradle-wrapper.jar",
  "gradle/wrapper/gradle-wrapper.properties",
  "app/build.gradle",
  "app/proguard-rules.pro",
  "app/libs",
  "app/src/main/AndroidManifest.xml",
  "app/src/main/java",
  "app/src/main/res",
  "app/src/main/assets/vpn",
  "app/src/test",
];

function git(argumentsList, {allowFailure = false} = {}) {
  try {
    return execFileSync("git", argumentsList, {
      cwd: exportRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    if (allowFailure) return "";
    const message = error.stderr?.toString().trim() || error.message;
    throw new Error(message);
  }
}

function run(command, commandArgs, options = {}) {
  return execFileSync(command, commandArgs, {
    cwd: exportRoot,
    stdio: "inherit",
    ...options,
  });
}

function runNpm(commandArgs) {
  if (process.platform === "win32") {
    const command = ["npm", ...commandArgs].join(" ");
    run(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command]);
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

async function copyListed(paths) {
  for (const relative of paths) {
    const from = path.join(projectRoot, relative);
    if (!(await exists(from))) throw new Error(`白名单源文件缺失：${relative}`);
    await copyEntry(from, path.join(exportRoot, relative));
  }
}

async function cleanExport() {
  const resolved = path.resolve(exportRoot);
  if (resolved !== exportRoot || path.basename(resolved) !== "github-export") {
    throw new Error("拒绝清理非导出目录");
  }
  for (const name of await readdir(resolved)) {
    if (name === ".git" || name === "node_modules") continue;
    const target = path.resolve(resolved, name);
    if (path.dirname(target) !== resolved) throw new Error("拒绝清理导出目录外的路径");
    await rm(target, {recursive:true, force:true});
  }
}

async function prepareRepository() {
  await mkdir(exportRoot, {recursive:true});
  if (!(await exists(path.join(exportRoot, ".git")))) {
    git(["init", "-b", "main"]);
  }
  const existingRemote = git(["remote", "get-url", "origin"], {allowFailure:true});
  let projectRemote = "";
  try {
    projectRemote = execFileSync("git", ["config", "--get", "remote.origin.url"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    projectRemote = "";
  }
  const remote = explicitRemote || existingRemote || projectRemote || process.env.GITHUB_REPO;
  if (!remote || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(remote)) {
    throw new Error("需要安全的 GitHub HTTPS 仓库地址；使用 --remote 或 GITHUB_REPO 指定");
  }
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
  await copyListed(rootFiles);
  await copyListed(sourceTrees);
  await copyEntry(path.join(projectRoot, "docs", "public", "README.md"), path.join(exportRoot, "README.md"));
  await mkdir(path.join(exportRoot, "android"), {recursive:true});
  for (const relative of androidFiles) {
    const from = path.join(projectRoot, "android", relative);
    if (!(await exists(from))) throw new Error(`Android 白名单源文件缺失：${relative}`);
    await copyEntry(from, path.join(exportRoot, "android", relative));
  }
  git(["add", "-A"]);
}

await prepareRepository();
run(process.execPath, ["scripts/public-audit.mjs"]);
runNpm(["ci", "--ignore-scripts"]);
runNpm(["test"]);
runNpm(["run", "build:demo"]);
run(process.execPath, ["scripts/public-audit.mjs", "--artifacts"]);
run(process.execPath, ["scripts/public-audit.mjs"]);
run("git", ["diff", "--exit-code"]);

const staged = git(["diff", "--cached", "--name-only"]);
const status = git(["status", "--porcelain", "--untracked-files=all"]);
if (status.split("\n").some(line => line.startsWith("?? "))) {
  throw new Error("导出仓库出现未忽略文件，已停止提交");
}
const version = JSON.parse(await readFile(path.join(exportRoot, "package.json"), "utf8")).version;
console.log(`安全导出验证通过：${version}，${staged ? staged.split("\n").length : 0} 个变更文件`);

if (prepareOnly) {
  console.log("仅准备模式：未提交、未推送");
  process.exit(0);
}

if (!staged) {
  console.log("没有需要提交的变更，仓库已是最新");
  process.exit(0);
}
git(["commit", "-m", `chore: sync source v${version}`]);
git(["push", "-u", "origin", "main"]);
console.log(`已同步 GitHub main：${git(["rev-parse", "--short", "HEAD"])}`);
