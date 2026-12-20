import path from "node:path";
import { promises as fs } from "node:fs";
import { IptvService } from "./service.mjs";
import { buildM3u } from "./m3u.mjs";
import { errorMessage, formatBytes } from "./util.mjs";

function printSummary(service) {
  const catalog = service.getPublicCatalog();
  const stats = catalog.stats;
  console.log(`频道：${stats.channels}（可看 ${stats.verifiedChannels + stats.degradedChannels}）`);
  console.log(
    `线路：${stats.candidates}（验证 ${stats.verifiedCandidates}，缓慢 ${stats.degradedCandidates}，离线 ${stats.offlineCandidates}，不支持 ${stats.unsupportedCandidates}，未知 ${stats.unknownCandidates}）`,
  );
  console.log(`列表更新时间：${catalog.generatedAt || "尚未更新"}`);
  console.log(`探测更新时间：${catalog.probedAt || "尚未探测"}`);
  for (const source of catalog.sources) {
    const status = source.status || {};
    console.log(
      `- ${source.name}：${status.state || "pending"}，${status.entryCount || 0} 条${status.error ? `，${status.error}` : ""}`,
    );
  }
}

async function main() {
  const [command = "status", ...args] = process.argv.slice(2);
  const service = await new IptvService({
    autoRefresh: false,
    scheduler: false,
  }).init();

  if (command === "refresh") {
    const result = await service.refreshNow({ runProbe: args[0] !== "--no-probe" });
    printSummary(service);
    if (result.completed?.state === "error") {
      throw new Error(result.completed.error || "更新失败");
    }
    return;
  }
  if (command === "probe") {
    const id = args[0] && !args[0].startsWith("--") ? args[0] : null;
    await service.probeNow({ candidateId: id });
    printSummary(service);
    return;
  }
  if (command === "export") {
    const outputPath = path.resolve(
      args.find((value) => !value.startsWith("--")) || "outputs/yuauxuan-tv.m3u",
    );
    const baseFlagIndex = args.indexOf("--base");
    const baseUrl = baseFlagIndex >= 0 ? args[baseFlagIndex + 1] || "" : "";
    const exported = buildM3u(service.getPublicCatalog().channels, {
      baseUrl,
      includeAll: args.includes("--all"),
    });
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, exported.content, "utf8");
    console.log(`已导出 ${exported.written} 个频道：${outputPath}`);
    return;
  }
  if (command === "status") {
    printSummary(service);
    return;
  }
  if (command === "config") {
    const settings = service.getSettings();
    console.log(JSON.stringify(settings, null, 2));
    return;
  }

  console.log(
    [
      "源选 TV 命令行",
      "  node src/cli.mjs refresh [--no-probe]",
      "  node src/cli.mjs probe [candidateId]",
      "  node src/cli.mjs export [output.m3u] [--base https://hub.example] [--all]",
      "  node src/cli.mjs status",
      "  node src/cli.mjs config",
    ].join("\n"),
  );
}

main().catch((error) => {
  console.error(`错误：${errorMessage(error)}`);
  process.exitCode = 1;
});
