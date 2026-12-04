# 线上版

> **2026-12-05 更新 · 投放中枢上「真功能」(`index.html` 96,471 字节):**
> - **campaign 关联投放账户 + 发布门槛**:投放项目可挂到具体账户;标「进行中」时若账户未就绪 / 受限 / 已封会弹确认拦截。
> - **每条 campaign 的逐屏发布 checklist(9 步)**:抽屉里可勾、即时存库、带进度条;表格显示 `发布清单 x/9`。
> - **学习期引擎**:填发布日期后自动算「学习期 D/7 · 别动」,满 7 天转「可优化」,表格与抽屉都显示。
> - **CTWA 真实指标**:每日数据新增「发起对话数」,抽屉里自动算单线索成本 CPL 与单对话成本。
>
> ---
>
> **2026-12-04 · `index.html` 曾替换为合并构建(90,810 字节)。**
> 这一版在原有「客户 / 投放配置 / 投放项目 / 素材库 / 每日数据 / 收款 / 套餐 / 团队」之上,
> 新增**详情抽屉(drawer)交互**与一个合并后的**「投放中枢」模块**:
> - **账号台账**(并自 `selfhost/patch-accounts.py`):每个 Meta 账户的 BM / 广告户 / 主页 /
>   WhatsApp 号 / 归属 / **健康状态**(正常 / 待验证 / 受限 / 已封 / 已停用),受限 / 已封 / 待验证
>   会进概览预警;
> - **发布就绪清单**:7 项发布前提(WhatsApp 验证、WABA、Pixel、CAPI、域名、支付、BM 授权)逐项打勾,
>   自动算就绪度,全绿才标「可以发布」;
> - **CTWA 逐屏发布 SOP(9 步)+ 四条投放铁律**(优化选线索、学习期 7 天、72h 窗口、接 CAPI)。
> - 「投放配置」补了 CTWA 字段(优化目标 / 版位 / 预算方式 / 日预算)。
>
> **本文件(`deployed/index.html`)是权威的线上构建**。由于详情抽屉层当初是直接改进去、没有做成
> `selfhost/patch-*.py`,所以那条 patch 链已不能从零重建出这份线上文件;要更新线上,直接
> `scp deployed/index.html root@<server>:/var/www/runadops/index.html` 即可(沿用服务器上的
> `shim.js` + `config.js`,数据与登录不受影响)。`selfhost/patch-accounts.py` 保留作历史,
> 其「账号台账」已并入本构建。

---

- `index.fixed.html` — **2026-11-19 14:28 起线上正在跑的就是这份**(46,938 字节,
  sha256 `09e3a09f…`)。用 `patch-live.py` 在服务器上就地生成,与本文件字节一致,
  已从公网抓回核对。
- `index.html` — 修订**之前**的原版快照(46,604 字节),等同于服务器上的
  `/var/www/runadops/index.html.bak`,回滚用。
- `patch-live.py` — 就地修订脚本,不用传文件,ssh 进服务器跑即可。

原始说明(抓快照时):2026-11-19 直接从 <https://runadops.com> 抓下来的。

- `index.html` — 控制台本体,46,604 字节
  sha256 `82abb43b18605ae966152ec49f5bf7fc5ad4fecc6c1793ee249460265b9d2adf`
- `config.js` — 线上的配置文件,抓下来时**还是占位符**
  (URL 写的是 `abcd.supabase.co`,anon key 没填),所以不含任何真实密钥

## 当初体检出的三个问题(均已修复并上线)

1. **备份文件名是中文** —— `a.download='操盘控制台备份_…json'`。Chromium 会把带非 ASCII
   的 `download` 文件名整个丢掉,存成一个叫 `download` 的无扩展名文件。改成纯 ASCII 即可。
2. **`records` 查询不分页** —— `supa.from('records').select('*')` 没有 `.range()`。
   Supabase REST 默认最多返回 1000 行,数据攒够以后会被静默截断,界面上看不出来。
3. **CDN 没锁版本** —— `supabase-js@2` 取的是最新 2.x,upstream 出破坏性变更就可能白屏;
   而且只有 jsdelivr 一个源,连不上就打不开。

上线验证(2026-11-19 14:30,真实浏览器打开 https://runadops.com):
页面正常、登录页可见、零 JS 报错、supabase 库从锁定版本的 jsdelivr 加载成功。

回滚:`cd /var/www/runadops && cp index.html.bak index.html`

## index.fixed.html

上面三个问题的修订版,只改了 3 处,其余与 `index.html` 完全一致
(`diff -u index.html index.fixed.html` 只有 3 个 hunk)。

实测结果(假 Supabase 后端 + Chromium):

| | 原版 | 修订版 |
|---|---|---|
| 库里 1500 条记录 | 只加载 1000 条,界面无提示 | 1500 条全部加载 |
| 点「备份」 | 存成无扩展名的 `download` | `runadops-backup-2026-11-19.json` |
| jsdelivr 不可达 | 白屏,`window.supabase` undefined,控制台报错 | 自动走 unpkg,正常进登录页 |

锁定的 2.119.1 就是现在线上 `@2` 解析到的版本,所以锁版本本身不改变行为。

上线:`scp index.fixed.html root@139.180.210.215:/var/www/runadops/index.html`
回滚:`scp index.html root@139.180.210.215:/var/www/runadops/index.html`

另:线上版读的配置全局变量是 `window.CONFIG`,而 `console-v2/` 读的是
`window.RUNADOPS_CONFIG`,两边的 config.js 不能互换。
