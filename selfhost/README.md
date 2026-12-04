# 自建后端(替代 Supabase)

数据放自己服务器的 MySQL,不依赖外部服务。控制台代码几乎不用改——
`shim.js` 冒充 supabase-js,把原来的调用转成请求 `/api`。

```
浏览器 → https://runadops.com/api/... → nginx 反代 → 127.0.0.1:8788 (node) → MySQL
```

## 文件

| 文件 | 作用 |
|---|---|
| `server.js` | 后端本体,单文件,只依赖 mysql2。登录、权限、数据读写、轮询用的指纹接口 |
| `shim.js` | 浏览器端替身层,放进 `/var/www/runadops/`,控制台加载它代替 supabase-js |
| `schema.sql` | 建库建表(`profiles` / `records` / `sessions`) |
| `install.sh` | 一键安装:建库、建数据库账号、写 .env、装依赖、pm2 拉起 |
| `patch-console.py` | 把控制台的 supabase-js script 标签换成 `shim.js`,只改这一处 |

## 安装

一条命令装完(建库、建账号、写配置、pm2 拉起、配 nginx、切前端、自检):

```bash
bash deploy.sh
```

每一步都先备份,失败就停下并告诉你怎么还原;nginx 改完先 `nginx -t`,
不通过自动还原配置,网站不会受影响。只动 `/opt/runadops-api`、
`/var/www/runadops/` 和 `sites-available/runadops.com` 这三处。

想分步来也行:`install.sh` 只装后端,`nginx-add-api.py` 只改 nginx,
`patch-console.py` 只切前端。

deploy.sh 会自动加下面这段;要手工加也可以,在 `runadops.com` 的 443 server 块里:

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:8788;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

`nginx -t` 通过后 `systemctl reload nginx`。最后把前端换过去:

```bash
cp /opt/runadops-api/shim.js /var/www/runadops/
cd /var/www/runadops && python3 /opt/runadops-api/patch-console.py index.html
printf 'window.CONFIG = {\n  SUPABASE_URL: "https://runadops.com/api",\n  SUPABASE_ANON_KEY: "selfhosted"\n};\n' > config.js
```

刷新网页 → 注册第一个账号(自动是 owner)。

## 管账号

控制台界面里没有改角色的地方(原本是去 Supabase 后台改),改用命令行:

```bash
cd /opt/runadops-api
node server.js userlist                              # 看都有谁
node server.js useradd tongshi@abc.com 密码 member    # 加人
node server.js userrole tongshi@abc.com admin        # 改角色
node server.js passwd tongshi@abc.com 新密码          # 重置密码
```

## 和 Supabase 版的差别

| | Supabase | 自建 |
|---|---|---|
| 数据在哪 | Supabase 云 | 你服务器的 MySQL |
| 实时同步 | WebSocket 推送 | 轮询,10 秒一次 + 切回窗口立刻查 |
| 「member 不能删」 | 只在界面层,会用 API 的人绕得过 | **服务端强制**,绕不过 |
| 备份 | Supabase 每日自动 + 控制台导出 | 控制台导出 + 你自己给 MySQL 配定时备份 |
| 改角色 | Supabase 后台点一下 | 命令行一条 |

⚠ **备份要自己做**。Supabase 原本每天自动备份,自建之后没人替你做了。建议加个 cron:

```bash
echo '0 4 * * * root mysqldump --single-transaction runadops | gzip > /var/backups/runadops-$(date +\%F).sql.gz && find /var/backups -name "runadops-*.sql.gz" -mtime +30 -delete' > /etc/cron.d/runadops-backup
```

## 验证情况

本地用真的 MySQL 8 + 真实控制台页面跑 Playwright 端到端,27 项全过:
注册第一人即 owner、密码存哈希、数据真的落到 MySQL、刷新保持登录、
改库后界面 10 秒内自动同步、备份导出、密码错误拒绝登录、
member 调接口删除被 403 挡住、member 不能提权、未登录读不到数据(401)、
1502 条记录分页全部拉到、全程无 JS 报错。

## 两个踩过的坑(已修)

- **pm2 会记住首次启动时的环境变量**,后来改 `.env` 再 `pm2 restart` 不生效。
  所以 `server.js` 改成 `.env` 文件优先,覆盖继承来的变量。
- **CSRF 来源检查**:改数据的请求必须带本站 Origin。`.env` 里的 `ORIGINS`
  要和实际访问的域名一致,不然会报「来源不对」。deploy.sh 会自动写成
  `https://runadops.com,https://www.runadops.com`。

## AI 生成投放物料

在「投放配置」的编辑框里点「✨ AI 生成物料」,按这份配置已填的
品类 / 市场 / 受众 / 目标 / 渠道,加上你临时输入的一句产品说明,生成:

- **广告文案** 6 条,分钩子类型(价格 / 信任 / 场景 / 痛点),用投放市场的语言写,附中文说明
- **欢迎语** 3 条,按渠道区分(CTWA 落到对话,落地页落到留资)
- **兴趣词** 20-30 个,用平台实际使用的语言
- **素材方向** 4-6 条,具体到拍什么、前 3 秒给什么
- **口播脚本** 2 条(15 秒 + 30 秒),含台词和镜头提示

生成完**只填进表单,不自动入库**,你检查后点保存才写进去。界面上会显示这次花了多少钱。

### 装它

```bash
bash ai-setup.sh 'sk-ant-...'     # 带 key
bash ai-setup.sh                  # 先装代码，key 以后填
```

单独验证 key:`cd /opt/runadops-api && node server.js aicheck`(真发一次最小请求,不到 1 分钱)。

### 几个要点

- **模型**:默认 `claude-opus-5-5`($4/百万输入 + $20/百万输出)。实测一次生成约 **$0.05**。
  想便宜点:`.env` 里加 `AI_MODEL=claude-sonnet-5-5`,然后 `pm2 restart runadops-api`。
- **超时**:nginx 的 `/api/` 读超时从 60s 调到了 300s。不调的话模型还没写完 nginx 就切断,
  浏览器看到 504,但后端还在跑、钱照花。
- **key 被截断**:粘贴长字符串经常丢字符。`aicheck` 会先报 key 长度(正常 100 出头),
  再真发一次请求,401 会明确提示。
- **结构化输出**:用 SDK 的 `messages.parse()` + zod schema,模型必须按固定形状返回,
  不用自己解析文本,也就不会因为模型多写一句话而解析失败。
- **真人视频**:Claude 只出**口播脚本文字**,不生成视频。要渲染成真人口播视频得另外接
  HeyGen 这类服务(按秒计费,约 $1-6/分钟),那一块还没做。

### 验证情况

用一个假的 Anthropic 接口(本地 HTTP 服务返回符合 schema 的响应)跑完整链路,
ai.js 15 项 + 浏览器端到端 16 项全过:没配 key 时明确报错、模型拒绝时带原因、
返回非 JSON 时报错、请求成形正确(模型/schema/max_tokens/提示词带上配置字段)、
花费计算准确、按钮只在投放配置里出现、生成后自动填表、不点保存不写库、点保存才入库、
全程无 JS 报错。**没有用真 key 调过真模型**,那一步由 `aicheck` 在你服务器上完成。

---

## Meta Marketing API 接入(真·建广告 / 拉数据)

`meta.js` 给控制台加了真正操作 Meta 广告的能力:从「投放项目」一键建 CTWA 广告、
暂停/恢复、改预算,并把真实花费/结果自动拉进「每日数据」;另有 CTWA 的 CAPI 回传。
**只用 Node 内置模块,不装任何依赖。**

### 配置(在 `/opt/runadops-api/.env` 里加,然后 `pm2 restart runadops-api`)

```
META_TOKEN=            # System User 不过期令牌(ads_management, ads_read, business_management)
META_AD_ACCOUNT_ID=    # act_ 开头
META_PAGE_ID=          # 公共主页 ID
META_WABA_ID=          # WhatsApp Business Account ID(CTWA / CAPI 用)
META_DATASET_ID=       # Events Manager 数据集 ID(CAPI 用)
WA_VERIFY_TOKEN=       # 自己起的随机串(WhatsApp webhook 校验用)
# META_API_VERSION=v25.0   # 可选
```

怎么拿这些值见《拿 Meta Marketing API 权限》那份指南。没配时控制台走手工记录模式,
「投放中枢」顶部显示"Meta 未接入";配好重启后变"已接入",按钮出现。

### 接口(都挂在 `/api/meta/*`,登录后可用)

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/meta/status` | 接入状态(不含 token) |
| POST | `/api/meta/campaign` | 建 CTWA 广告(campaign→adset→ad,**全部 PAUSED 草稿**);传 `campaignRecordId` 回写 meta id |
| POST | `/api/meta/setstatus` | `{objectId,active}` 暂停/恢复 |
| POST | `/api/meta/budget` | `{adsetId,amount}` 改日预算 |
| POST | `/api/meta/insights/sync` | 拉真实数据写进每日数据(按 `metaCampaignId` 匹配项目) |
| POST | `/api/meta/capi/convert` | `{ctwaClid 或 phone, event, value}` 回传转化 |

### WhatsApp webhook(抓 ctwa_clid,给 CAPI 用)

`/wa/webhook`(放在鉴权之前,Meta 直接回调)。要 nginx 把它转给后端,
在 `runadops.com` 的 server 块里照 `/api/` 那段加一段:

```
location /wa/webhook { proxy_pass http://127.0.0.1:8788; proxy_set_header Host $host; }
```

Meta 开发者后台 → WhatsApp → Configuration:回调填 `https://runadops.com/wa/webhook`,
Verify Token 填 `WA_VERIFY_TOKEN`,订阅 `messages`。之后从 CTWA 广告进来的首条消息,
服务端会把 `ctwa_clid` 存成一条 `waclick` 记录;`/api/meta/capi/convert` 按手机号查它回传。

### 安全默认

- 建广告一律 **PAUSED**(草稿),要真投得人到 Ads Manager 或点控制台「投放中」手动激活 —— 不会因误点就花钱。
- token 只放 `.env`(已在 `.gitignore`),绝不进代码、不进前端、不进 Git。

### 验证情况

用打桩的 `https.request`(不走真网络)跑 `meta.js` 22 项:Graph 路径/载荷正确(WhatsApp
转化位置、预算按分、PAUSED、国家、token 在体内)、Insights 解析、CAPI 字段齐、事件名白名单
拦截(`Lead` 被拒)、报错透传、未配置时拦截。控制台端用打桩接口跑 UI:接入横幅、同步按钮、
发布到 Meta(带 campaignRecordId)、已建项目显示投放中/暂停、激活触发三层 setstatus,全过、零报错。
**没有用真 token 调过真 Meta**——那一步等你把 `.env` 配好、在自己的广告户上先跑通一次。
