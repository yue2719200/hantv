# 公开数据

- `channels.json`：由公开脱敏构建生成的频道表，只保留无查询参数、无账号信息的通用媒体地址；不包含本地 `urlRules`。它用于审阅公开站使用的频道集合及生成公开发布包。
- `public-site.json`：个人公开 Cloudflare 部署的入口与公开范围。页面只接收脱敏数据；管理密钥、配对码、完整频道表和代理订阅由私有仓库或本机保存，不在这里。

更新流程：

```powershell
node scripts/build-sync.mjs --seed
npm run public:export-data
npm run github:sync
```

`channels.json` 是生成产物，不手工添加带签名参数的地址。若上游把 token 放进路径而非查询参数，应先确认该地址确实可以公开，再生成公开表。
