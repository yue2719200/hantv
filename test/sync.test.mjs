import test from "node:test";
import assert from "node:assert/strict";
import { snapshot, seal, liveChannels, rankedLive, supportedUrl } from "../sync/snapshot.mjs";
import worker from "../sync/worker.mjs";

const source = (name, path) => "#EXTINF:-1," + name + "\nhttps://example.org/" + path + "\n";
test("支持常见的直播容器和自适应清单地址", () => {
  for (const file of ["live.m3u8", "live.mpd", "live.ts", "live.m2ts", "live.flv", "live.mp4", "live.m4v", "live.mkv", "live.webm"]) {
    assert.equal(supportedUrl("https://example.org/" + file), true, file);
  }
  assert.equal(supportedUrl("https://example.org/not-media.zip"), false);
});
test("韩国补充表只加入核对过的频道与域名，缺失时主表可用", () => {
  const base = [source("YTN","news.m3u8"),source("SBS","sbs.m3u8")];
  const extra = "#EXTINF:-1,YTN\nhttps://allowed.example.org/live.m3u8\n" +
    source("YTN","other.m3u8") + source("KBS1","other2.m3u8");
  const policy = {
    sourceIds: ["primary", "primary", "supplement"],
    sourceFilters: [{source:"supplement", allowedHosts:{YTN:"allowed.example.org"}}],
  };
  const data = snapshot([...base,extra], Date.now(), false, policy);
  assert.equal(data.channels.length,2);
  assert.equal(data.channels.find(channel=>channel.displayName==="YTN").urls.length,2);
  assert.equal(snapshot([...base,""]).channels.length,2);
});
test("本地表合并同台线路、排除冲突、保留顺序且安装包不含查询参数", () => {
  const input = source("Drama 轮播","show.m3u8")+source("SBS","s.m3u8")+source("MBC","m.m3u8?time=1")+
    source("SBS","second.m3u8")+source("JTBC","conflict.m3u8")+source("Other","conflict.m3u8");
  const result = snapshot([input],1);
  assert.deepEqual(result.channels.map(channel=>channel.displayName),["MBC","SBS"]);
  assert.equal(result.channels[1].urls.length,2);
  const seed = snapshot([input],0,true);
  assert.equal(seed.channels.length,2);
  assert.deepEqual(seed.channels[0].urls,[]);
  assert.equal(seed.channels[0].pending,true);
  assert.ok(!JSON.stringify(seed).includes("?time="));
  assert.throws(()=>snapshot([input,""]));
});

test("直播优先按本机新鲜结果分层，地方台优先于普通台，兼容旧表",()=>{
  const conflict = source("MBC","both.m3u8")+source("节目 轮播","both.m3u8")+source("SBS","live.m3u8");
  assert.deepEqual(snapshot([conflict]).channels.map(channel=>channel.displayName),["SBS"]);
  const channels = ["Other","SBS CJB","KBS 1TV","SBS","MBC","tvN","Drama 轮播"].map(displayName=>({
    displayName,urls:[displayName],replay:false
  }));
  channels.push({displayName:"Old",replay:true,urls:["old"]});
  channels[3].urls.push("backup");
  const health = new Map(["Other","SBS CJB","backup"].map(url=>[url,{state:"ok",checkedAt:100}]));
  health.set("SBS",{state:"bad",checkedAt:100});
  health.set("MBC",{state:"ok",checkedAt:1});
  health.set("KBS 1TV",{state:"bad",checkedAt:100});
  assert.deepEqual(rankedLive(liveChannels(channels),health,50).map(channel=>channel.displayName),
    ["SBS","SBS CJB","Other","MBC","tvN","KBS 1TV"]);
});

test("跳转源与特殊路径可见，内网地址与串台冲突不进入主台",()=>{
  const list = ["SBS|https://example.org/main.m3u8","SBS|https://example.org/stream/1/play.m3u8",
    "SBS JIBS|https://example.org/stream/1/play.m3u8","SBS CJB|https://example.org/regional-stream",
    "SBS G1|https://example.org/regional-stream","KBS1|https://example.org/kbs1.php",
    "tvN STORY|https://example.org/stvp-KR000","Private|"+["http://","192.168.0.1","/hidden.m3u8"].join(""),
    "Local|http://127.1/test.m3u8"].map(line=>"#EXTINF:-1,"+line.replace("|","\n")).join("\n");
  const policy = {urlRules: [
    {host:"example.org", pathname:"/stream/1/play.m3u8", preferName:"SBS JIBS"},
    {host:"example.org", pathname:"/regional-stream", preferName:"SBS CJB"},
    {host:"example.org", pathnameSuffix:".php"},
    {host:"example.org", pathnamePrefix:"/stvp-"},
  ]};
  const result=snapshot([list], Date.now(), false, policy);
  assert.deepEqual(result.channels.map(channel=>channel.displayName),["KBS 1TV","SBS","SBS CJB","SBS JIBS","tvN STORY"]);
  assert.ok(result.channels.every(channel=>channel.urls.length===1));
  assert.deepEqual(result.urlRules, policy.urlRules);
});

test("加密表经过 Worker 模拟 KV 后解密，错误凭据、篡改和异常包拒绝", async () => {
  const values = new Map();
  const env = {WRITE_KEY:"z".repeat(48),TV:{put:(key,value)=>values.set(key,value),get:key=>values.get(key)}};
  const call = (method,body,auth="") => worker.fetch(new Request("https://example.org/tv",
    {method,body,headers:{Authorization:"Bearer "+auth}}),env);
  const data = snapshot([source("MBC","m.m3u8")]);
  const code = "a".repeat(24);
  const sealed = await seal(data,code);
  assert.equal((await call("OPTIONS")).status,204);
  assert.equal((await call("GET")).status,404);
  assert.equal((await call("PUT",sealed)).status,403);
  assert.equal((await call("PUT","bad",env.WRITE_KEY)).status,413);
  assert.equal((await call("PUT",sealed,env.WRITE_KEY)).status,204);
  const bytes = new Uint8Array(await (await call("GET")).arrayBuffer());
  const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(code));
  const key = await crypto.subtle.importKey("raw",digest,"AES-GCM",false,["decrypt"]);
  const open = () => crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)},key,bytes.slice(12));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(await open())),data);
  bytes[42] ^= 1;
  await assert.rejects(open);
});
