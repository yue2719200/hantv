#!/usr/bin/env node
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync, readdirSync} from "node:fs";
import {copyFile as copyFileAsync, readFile, stat, writeFile} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {pathToFileURL} from "node:url";

const readText = file => readFile(file, "utf8");

export async function checkVersionConsistency(root = process.cwd()) {
  const [pkgRaw, lockRaw, gradle, releaseTest, proxyTest] = await Promise.all([
    readText(path.join(root, "package.json")),
    readText(path.join(root, "package-lock.json")),
    readText(path.join(root, "android", "app", "build.gradle")),
    readText(path.join(root, "test", "release.test.mjs")),
    readText(path.join(root, "test", "android-proxy.test.mjs")),
  ]);
  const version = JSON.parse(pkgRaw).version;
  const lock = JSON.parse(lockRaw);
  const codeMatch = /versionCode\s+(\d+)/.exec(gradle);
  const nameMatch = /versionName\s+"([^"]+)"/.exec(gradle);
  const issues = [];
  if (lock.version !== version || lock.packages?.[""]?.version !== version) {
    issues.push(`package-lock.json 版本 (${lock.version}) 与 package.json (${version}) 不一致`);
  }
  if (!nameMatch || nameMatch[1] !== version) {
    issues.push(`build.gradle versionName (${nameMatch?.[1] || "missing"}) 与 ${version} 不一致`);
  }
  const versionCode = codeMatch ? Number(codeMatch[1]) : 0;
  if (!versionCode) {
    issues.push("build.gradle 缺少 versionCode");
  }
  if (!releaseTest.includes(`"${version}"`) || !releaseTest.includes(`versionCode ${versionCode}`)) {
    issues.push("test/release.test.mjs 版本断言未同步");
  }
  if (!proxyTest.includes(`"${version}"`)) {
    issues.push("test/android-proxy.test.mjs 版本断言未同步");
  }
  return {version, versionCode, issues};
}

export function listZipEntries(buffer) {
  let eocd = -1;
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= minOffset; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("无效的 APK/ZIP 文件（缺少 EOCD）");
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  let cursor = cdOffset;
  const end = cdOffset + cdSize;
  while (cursor < end && cursor + 46 <= buffer.length) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    entries.push(name);
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function sha256File(file) {
  const bytes = await readFile(file);
  return createHash("sha256").update(bytes).digest("hex").toUpperCase();
}

function runCommand(command, args, {cwd, env} = {}) {
  const isBatch = process.platform === "win32" && /\.(?:bat|cmd)$/i.test(command);
  if (isBatch) {
    return execFileSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command, ...args], {
      cwd,
      env,
      stdio: "inherit",
    });
  }
  return execFileSync(command, args, {cwd, env, stdio: "inherit"});
}

function resolveToolchain(root) {
  const env = {...process.env};
  const toolchainDir = path.join(root, "work", "toolchain");
  if (!env.JAVA_HOME && existsSync(path.join(toolchainDir, "jdk17"))) {
    const dirs = readdirSync(path.join(toolchainDir, "jdk17"));
    if (dirs.length) env.JAVA_HOME = path.join(toolchainDir, "jdk17", dirs[0]);
  }
  if (!env.ANDROID_HOME && existsSync(path.join(toolchainDir, "android-sdk"))) {
    env.ANDROID_HOME = path.join(toolchainDir, "android-sdk");
  }
  if (env.ANDROID_HOME && !env.ANDROID_SDK_ROOT) {
    env.ANDROID_SDK_ROOT = env.ANDROID_HOME;
  }
  const win = process.platform === "win32";
  const localGradle = path.join(toolchainDir, "gradle-8.9", "bin", win ? "gradle.bat" : "gradle");
  const gradleBin = existsSync(localGradle)
    ? localGradle
    : path.join(root, "android", win ? "gradlew.bat" : "gradlew");
  const buildToolsDir = env.ANDROID_HOME ? path.join(env.ANDROID_HOME, "build-tools", "35.0.0") : "";
  const apksigner = buildToolsDir ? path.join(buildToolsDir, win ? "apksigner.bat" : "apksigner") : "";
  const zipalign = buildToolsDir ? path.join(buildToolsDir, win ? "zipalign.exe" : "zipalign") : "";
  return {env, gradleBin, apksigner, zipalign};
}

async function main() {
  const root = process.cwd();
  const args = new Set(process.argv.slice(2));
  const verifyOnly = args.has("--verify-only");
  const demoMode = args.has("--demo");
  const withApk = args.has("--apk");

  const check = await checkVersionConsistency(root);
  if (check.issues.length) {
    throw new Error(`版本一致性校验失败：\n- ${check.issues.join("\n- ")}`);
  }
  console.log(`版本一致性通过：v${check.version} (versionCode ${check.versionCode})`);

  runCommand(process.execPath, ["--test", "test/*.test.mjs"], {cwd: root});
  if (verifyOnly) {
    runCommand(process.execPath, ["scripts/public-audit.mjs", "--artifacts"], {cwd: root});
    console.log("发布校验通过（--verify-only）");
    return;
  }

  runCommand(process.execPath, ["scripts/build-sync.mjs", demoMode ? "--demo" : "--seed"], {cwd: root});
  runCommand(process.execPath, ["scripts/public-audit.mjs", "--artifacts"], {cwd: root});
  if (!demoMode) {
    runCommand(process.execPath, ["scripts/export-public-data.mjs"], {cwd: root});
    const privateConfig = path.join(root, "work", "tmp", "sync-private.json");
    if (existsSync(privateConfig)) {
      runCommand(process.execPath, ["scripts/build-private.mjs", privateConfig], {cwd: root});
    }
  }

  const publicHtmlHash = await sha256File(path.join(root, "outputs", "TV.html"));
  const publicAssetHash = await sha256File(path.join(root, "android", "app", "src", "public", "assets", "app-public.html"));
  if (publicHtmlHash !== publicAssetHash) {
    throw new Error("TV.html 与 app-public.html 哈希不一致");
  }

  const hasPrivateHtml = existsSync(path.join(root, "outputs", "TV-Home.html"));
  let privateHtmlHash = "";
  if (hasPrivateHtml && !demoMode) {
    privateHtmlHash = await sha256File(path.join(root, "outputs", "TV-Home.html"));
    const localAssetHash = await sha256File(path.join(root, "android", "app", "src", "local", "assets", "app-local.html"));
    if (privateHtmlHash !== localAssetHash) {
      throw new Error("TV-Home.html 与 app-local.html 哈希不一致");
    }
  }

  const publicSums = [`${publicHtmlHash}  TV.html`];
  const privateSums = privateHtmlHash ? [`${privateHtmlHash}  TV-Home.html`] : [];

  if (withApk) {
    const {env, gradleBin, apksigner, zipalign} = resolveToolchain(root);
    const tasks = hasPrivateHtml && !demoMode
      ? ["testLocalUnitTest", "assembleLocal", "assembleDebug", "--no-daemon"]
      : ["testDebugUnitTest", "assembleDebug", "--no-daemon"];
    runCommand(gradleBin, tasks, {cwd: path.join(root, "android"), env});

    const apkTargets = [
      {
        src: "android/app/build/outputs/apk/debug/app-arm64-v8a-debug.apk",
        dst: `outputs/yuanxuan-tv-androidtv-debug-arm64-v${check.version}.apk`,
        kind: "public",
      },
      {
        src: "android/app/build/outputs/apk/debug/app-universal-debug.apk",
        dst: `outputs/yuanxuan-tv-androidtv-debug-v${check.version}.apk`,
        kind: "public",
      },
    ];
    if (hasPrivateHtml && !demoMode) {
      apkTargets.unshift(
        {
          src: "android/app/build/outputs/apk/local/app-arm64-v8a-local.apk",
          dst: `outputs/yuanxuan-tv-androidtv-local-arm64-v${check.version}.apk`,
          kind: "private",
        },
        {
          src: "android/app/build/outputs/apk/local/app-universal-local.apk",
          dst: `outputs/yuanxuan-tv-androidtv-local-v${check.version}.apk`,
          kind: "private",
        },
      );
    }

    for (const target of apkTargets) {
      const from = path.join(root, target.src);
      const to = path.join(root, target.dst);
      await copyFileAsync(from, to);
      if (apksigner && existsSync(apksigner)) {
        runCommand(apksigner, ["verify", to], {cwd: root, env});
      }
      if (zipalign && existsSync(zipalign)) {
        runCommand(zipalign, ["-c", "-P", "16", "4", to], {cwd: root, env});
      }
      const entries = listZipEntries(await readFile(to));
      if (target.kind === "private") {
        if (!entries.includes("assets/app-local.html")) {
          throw new Error(`${path.basename(to)} 缺少 assets/app-local.html`);
        }
        if (entries.includes("assets/app-public.html")) {
          throw new Error(`${path.basename(to)} 不应包含重复的 assets/app-public.html`);
        }
      } else {
        if (!entries.includes("assets/app-public.html")) {
          throw new Error(`${path.basename(to)} 缺少 assets/app-public.html`);
        }
        if (entries.includes("assets/app-local.html")) {
          throw new Error(`${path.basename(to)} 泄露了 assets/app-local.html`);
        }
      }
      const info = await stat(to);
      const hash = await sha256File(to);
      const line = `${hash}  ${path.basename(to)}`;
      if (target.kind === "private") privateSums.push(line);
      else publicSums.push(line);
      console.log(`APK OK | ${path.basename(to)} | ${info.size} bytes | ${hash}`);
    }
  }

  await writeFile(path.join(root, "outputs", `SHA256SUMS-public-v${check.version}.txt`), publicSums.join("\n") + "\n");
  if (privateSums.length) {
    await writeFile(path.join(root, "outputs", `SHA256SUMS-private-v${check.version}.txt`), privateSums.join("\n") + "\n");
  }
  console.log(`Release pipeline finished for v${check.version}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error?.message || error);
    process.exitCode = 1;
  });
}
