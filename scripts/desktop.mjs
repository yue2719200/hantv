import http from "node:http";
import {readFile} from "node:fs/promises";
import {randomBytes} from "node:crypto";
import {spawn} from "node:child_process";
import {pathToFileURL} from "node:url";
import {createDefaultConfig, loadConfig} from "../src/config.mjs";
import {isHlsUrl} from "../src/hls.mjs";
import {fetchBuffer} from "../src/http.mjs";
import {RelayManager,RelaySigner} from "../src/relay.mjs";
import {snapshot} from "../sync/snapshot.mjs";
import {loadBuildSources, loadSourcePolicy} from "./local-sources.mjs";

export function inferDesktopProtocol(url) {
  if (isHlsUrl(url)) return "hls";
  if (/\.(?:ts|m2ts|flv|mp4|m4v|mkv|webm)(?:$|[?#])/i.test(String(url || ""))) return "file";
  return "unknown";
}

async function startDesktopRelay() {
  let config = createDefaultConfig();
  try {
    config = await loadConfig();
  } catch {
    // Fall back to default config if local data/config.json is absent.
  }
  const sources = await loadBuildSources();
  const sourcePolicy = await loadSourcePolicy();
  if (!sources.length) throw new Error("未找到本地播放列表源；请先配置 data/source-presets.json 或 data/config.json");
  const html = await readFile(new URL("../outputs/TV.html",import.meta.url),"utf8");
  const seedMatch = html.match(/^const seed = (\{.*\});$/m);
  if (!seedMatch) throw new Error("TV.html 缺少内置频道表");
  let fallback = JSON.parse(seedMatch[1]);
  try {
    const localSeed = JSON.parse(await readFile(new URL("../work/local-channels.json",import.meta.url),"utf8"));
    if (Array.isArray(localSeed?.channels) && localSeed.channels.length >= 30) fallback = localSeed;
  } catch {
    // Fall back to TV.html embedded seed when work/local-channels.json has not been built yet.
  }
  const lists = await Promise.all(sources.map(async source=>{
    try {
      const result = await fetchBuffer(source.url,{
        timeoutMs:11000,
        proxyUrl:config.fetch?.proxyUrl || "",
      });
      if(result.response.statusCode===200) return result.buffer.toString("utf8");
    } catch {}
    return "";
  }));
  let data = fallback;
  try {
    const fresh = snapshot(lists, Date.now(), false, {
      ...sourcePolicy,
      sourceIds: sources.map(source => source.id),
    });
    if(fresh.channels.length >= fallback.channels.length*0.65) data=fresh;
  } catch {}
  const channels=data.channels.map(channel=>({...channel,candidates:channel.urls.map(url=>({
    id: randomBytes(12).toString("hex"),url,probe:{protocol:inferDesktopProtocol(url)}
  }))}));
  const relay=new RelayManager({getCatalog:()=>({channels}),getConfig:()=>config,signer:new RelaySigner(randomBytes(32).toString("hex"))});
  const routes=Object.fromEntries(channels.flatMap(channel=>channel.candidates.map(item=>[item.url,"/relay/"+item.id])));
  if (!html.includes("/*RUNTIME*/{}")) throw new Error("TV.html 缺少运行时注入点");
  const page=html
    .replace("/*RUNTIME*/{}",()=>JSON.stringify({desktop:true,routes}).replace(/</g,"\\u003c"))
    .replace(/^const seed = \{.*\};$/m,()=>"const seed = "+JSON.stringify(data).replace(/</g,"\\u003c")+";");

  const server=http.createServer(async (request,response)=>{
    const reject = status=>{if (!response.headersSent) response.writeHead(status);response.end()};
    if(request.headers.host!==server.address().address+":"+server.address().port ||
        !["GET","HEAD"].includes(request.method) || request.headers["sec-fetch-site"]==="cross-site") return reject(403);
    try {
      const url=new URL(request.url,"http://127.0.0.1");
      if(url.pathname==="/"){
        response.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Frame-Options":"DENY"});
        response.end(page);
        return;
      }
      const match=url.pathname.match(/^\/relay\/([a-f0-9]{24})(\/r)?$/);
      if(!match) return reject(404);
      if(match[2]) await relay.handleResource(match[1],request,response,url.searchParams);
      else await relay.handleInitial(match[1],request,response);
    }catch{reject(502)}
  });
  server.listen(0,"127.0.0.1",()=>{
    const address="http://127.0.0.1:"+server.address().port+"/";
    console.log(address);
    if(process.platform==="win32"&&!process.argv.includes("--no-open")) spawn("explorer.exe",[address],{windowsHide:true});
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startDesktopRelay().catch(error => {
    console.error(error?.message || error);
    process.exitCode = 1;
  });
}
