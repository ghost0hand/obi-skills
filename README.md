# dsh-plugin-obi-toolchain

把**甲骨文（Oracle Bone Script）研究工具链**注册成 DeepSeek Harness（DSH）的一个插件。

装上之后：

1. **两个技能**：`obi-agent-toolchain`（簇 A 的方法论与算法契约）与 `zdic-toolchain`（簇 B 的站点结构、解析契约与合规须知）出现在会话技能目录里。
2. **20 个原生工具**：10 个 `obi_*`（簇 A，直接用 HTTP 调甲骨文算法服务，不再需要 Python）＋ 9 个 `zdic_*`（簇 B，抓取并解析汉典 zdic.net）＋ 1 个跨簇桥接 `crosscheck_zdic_obi`。

---

## 〇、先读：这是一个「空间集合（space）」，内含**两个互不相同的簇**

**这不是一个同质的工具集。** 本插件里的工具分属两个来源、可靠性来源、失败模式都**完全不同**的簇，外加一个不属于任何一簇的桥接：

| 簇 | 工具前缀 | 来源 | 它"知道"什么 | 典型失败模式 |
|---|---|---|---|---|
| **簇 A** | `obi_*` | 甲骨文**算法服务**（模型推理 + 语料检索） | 形近候选、相似度、语料内的释文与组类统计 | 相似度是启发式而非判据；字形匹配返回**形近邻域**不是本字出现处；语料未覆盖的著录查不到释文 |
| **簇 B** | `zdic_*` | 汉典 **zdic.net**（第三方字典网站抓取） | 拼音音韵、字书条目、历代字形谱系、拓片著录号 | 字形归属与分期标签由该站编者判定，可能有误；转录可能有排版错漏；可能滞后 |
| **桥接** | `crosscheck_*` | 无（只搬运） | —— | 只并列呈现；**一致 ≠ 证明**，两源可能同源于同一错误 |

**两簇不是一个东西**，不得互相代替、不得把一簇的结论当成对另一簇的验证通过。

### 为什么把它们放在同一个插件里？

唯一的理由是两簇**可以互相取信息**，而不是为了让结论合并：

```
簇 B 出「今字 → 甲骨文合集号」 ──→ 簇 A 的 obi_interpretation 取辞例
簇 B 出字形 SVG ──栅格化──→ 簇 A 的 obi_recognize / obi_compare / obi_char_search 判读
```

两条通道**都已实测跑通**（见 `skills/zdic-toolchain/SKILL.md` §10.2 / §10.3）：
「好」的 31 个合集号里 **61.3% 在簇 A 库内有释文、51.6% 释文确实出现「好」**；
甲骨文字形栅格化后交给簇 A 识别，**「好」「我」两例 top1 全中**（好为最高档「高度相似」）。

但这些数字**不构成证明**——它们只说明两个独立来源指向同一结论。跨簇调用由 `crosscheck_zdic_obi` 承担，而桥接工具**自身不产生结论**。

### 证据的怀疑原则（**对所有来源一律适用**）

> 完整正文见 `lib/epistemics.js` 的 `DOCTRINE` 常量，并**逐字**写进两份技能正文（`zdic-toolchain` §2、`obi-agent-toolchain` 前置章节）。三处内容须保持一致，改动需同步。

**任何输出都不是结论，只是线索。** 无论它来自算法模型、著录释文、传世字书还是学术论文，都可能出错；任何**单一**来源都不足以定论。必须遵守的六条：

1. **单一来源不定论**：任何判读至少要有**两个独立来源一致**才可暂定，且须写明各自的证据强度。
2. **主动找反证**：这个字形是否也可能读作别的字？是否与某字同形？有无反例？——找不到反证与没有反证是两回事。
3. **区分「未命中」与「否定」**：`库内无释文`、`无候选`、`查不到` 都只说明**该来源没有覆盖**，不构成对任何假设的否定。
   （本插件曾因把「成功返回」误判成「无释文」而出错，正是此类错误的样本。）
4. **区分「相似」与「同字」**：相似度、形近匹配、模糊检索都是**候选生成器**，不是判定器。
5. **不确定就写不确定**：如实写「形已明、义未定」「存疑」「证据不足」，**不得为了给出答案而降低证据标准**。
6. **引用必带局限**：写明来源（哪个工具／哪本书／哪一版）与其已知局限，不做权威化表述
   —— 避免「甲骨文就是……」这类口吻，改用「某来源认为……」。

结论建议按**证据强度分级**呈现，而不是给一个模糊的确定语气：**已证**（两个以上独立来源一致且已排查反证）／**暂定**（两源一致但未穷尽反证）／**存疑**（仅单一来源或来源冲突）／**未定**（证据不足，如实说明缺什么证据）。

> 实现上，短版提示 `DOUBT` 会**注入到每一个工具的 description**，簇 B 的每个工具还会在输出头部标注来源簇与「非定论」——让怀疑原则每次都出现在模型眼前，而不是只写在文档里。

---

## 一、它贡献了什么

### 技能

| 名称 | 簇 | 内容 |
|---|---|---|
| `obi-agent-toolchain` | A | 方法论 + 长程推理链路 + 工具说明 + 标签/哈希名可视化 + 实测校验记录（正文见 `skills/obi-agent-toolchain/SKILL.md`） |
| `zdic-toolchain` | B | 站点 URL 体系与 robots 边界 + DOM 契约与解析选择器 + 三个致命解析坑 + 七种字体 caption 语法与分期归一 + SVG→PNG 栅格化 + 合规抓取礼仪（正文见 `skills/zdic-toolchain/SKILL.md`） |

随簇 A 技能一起分发 `obi_tools.py`（Python 即用客户端）与 `rubbing_abbr.md`（155 条拓片著录缩写表）；簇 B 技能目录目前只含 `SKILL.md`。技能正文里用相对路径引用这些资源，DSH 会通过 `resourceBase` 告知模型它们在该技能目录中的位置。

### 工具（簇 A：甲骨文算法服务，10 个）

| 工具 | 作用 | 端点 |
|---|---|---|
| `obi_classify` | 拓片 / 摹本分类 | `/api/classification` |
| `obi_recognize` | 单字识别候选；`include_qpc=true` 时同时给出**字头同字匹配**（最硬的同字证据） | `/api/recognize/glyph-matching-single[-qpc]` |
| `obi_radical` | 部首识别（拆构件、锁形类） | `/api/recognize/radical` |
| `obi_compare` | 两字相似度（欧氏距离，<0.8 可信）；**仅摹本**——拓片比对端点已从现网下线 | `/api/recognize/glyph-compare` |
| `obi_char_search` | 字形匹配（大库）：143 万字库形近匹配 + 105 本著录辞例（组类统计、完整释文、字头） | `/api/recognize/glyph-matching-db` |
| `obi_image_search` | 以图搜图（文档名、PDF 页码、相似度、图片哈希名、正文片段） | `/api/retrieval/image` |
| `obi_text_search` | 文献文本检索（辞例、考释论述） | `/api/retrieval/text` |
| `obi_interpretation` | 按著录名+编号取释文；**`id=""` 为释文模糊检索** | `/api/retrieval/interpretation-text` |
| `obi_get_image` | 哈希名 → 本地图片文件（可视化） | `GET /images/{哈希名}` |
| `obi_detect` | **整片**目标检测（拓片整图/摹本整图 → 逐字框 + 切图哈希名；**不可用于单字图**） | `/api/detection/rubbing`、`/api/detection/fasical` |

**关于图片入参**：每个图片类参数都接受四种形式 —— 本地文件路径、`http(s)` URL、算法返回的**哈希名**（如 `bmrfvifjzieqejoazrmvxbuolwmh.jpg`）、data URL/裸 base64。插件内部按实测契约归一化：

- 本地文件 → 读盘转 **data URL**（服务端只接受 data URL；裸 base64 会 400）；
- 哈希名 → 默认作 `image_path` 交**服务端**取图（官方串联姿势，零下载），也可配置为 `hashNameMode: 'data'` 先下载再上传；
- 比对类工具的两张图**自动统一为同一种形式**（服务端拒绝混用，混用会 400）。

### 工具（簇 B：汉典 zdic.net 站点，9 个）

| 工具 | 作用 | 关键参数 |
|---|---|---|
| `zdic_char` | 字头档案：拼音/注音（含发音 mp3）、部首与部外笔画、总笔画、统一码与码位、笔顺、字形结构、**字形分析**、五笔/仓颉/郑码/四角、异体字 | `char` |
| `zdic_explain` | 释义：基本解释（按读音分组的义项＋例词）＋详细解释（按词性分组的释义、**书证**、例词） | `char`、`citations` |
| `zdic_dictionary` | 传世字书：康熙字典、说文解字、**说文解字注（段注）**、國語辭典 | `char`、`which` |
| `zdic_phonology` | 音韵与方言：国际音标、唐代读音、中古音、上古音、近代音、日/韩/越读音、各方言 | `char` |
| `zdic_evolution` | **历史字形演变路径**：7 段代表字形链 ＋ 各阶段计数与预览 ＋ 字形对比（陆/港/台/日/韩）；`stages` 可拉某阶段**全量实例**并按 caption 分期**重排为时间线** | `char`、`stages`、`limit` |
| `zdic_oracle_refs` | **甲骨文实例清单**，归一成 `{旧著录号, 合集号, 组类/分期}`——**合集号可直接喂 `obi_interpretation`**；另附《甲骨文編》《甲骨文字詁林》等页码 | `char`、`limit` |
| `zdic_glyph_image` | 字形 **SVG → PNG（黑字白底）** 并落盘，返回的本地路径可直接喂簇 A 的识别/比对工具 | `char`、`script`、`index`、`size`、`out_path` |
| `zdic_related` | 形音类聚：同音字、同部首字、异体字（**候选池**，≠ 同字/通假） | `char` |
| `zdic_sitemap` | 官方 sitemap 枚举（**唯一合规的批量入口**） | `part`、`script`、`limit` |

### 工具（跨簇桥接，1 个——**不属于任何一簇**）

| 工具 | 作用 | 关键参数 |
|---|---|---|
| `crosscheck_zdic_obi` | **只做搬运与并列呈现，自身不产生结论**：先用簇 B 取该站认定的甲骨文合集号，再用簇 A 逐个取辞例，输出对照表（该版有无释文、释文是否真的出现该字、出现在什么句子里）；并可选把该站甲骨文字形栅格化后交给簇 A 识别 | `char`、`limit`、`glyph_checks` |

⚠️ 桥接工具的定位：

- 它**不属于簇 A，也不属于簇 B**，输出头部即标注「跨簇桥接·不属于任一簇」。
- **两源一致只提高可信度，仍不构成证明**；两源可能**同源于同一错误**（例如同一底本转录）。
- 若两源冲突，应**如实报告冲突**并检查是否分期/异体/转录差异所致，**不得择一而从**。
- 簇 A 未开启（`registerTools: false`）时本工具**不会注册**——它没有可搬运的第二端。

---

## 二、安装

### 方式 A：手工装进 profile（本机当前采用，无需 pnpm）

```powershell
# 1) 把包放进 profile 的 node_modules（父级 ~/.dsh/profiles/node_modules 提供 @deepseek-ai/* 依赖）
$dest = "$env:USERPROFILE\.dsh\profiles\web\node_modules\dsh-plugin-obi-toolchain"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item C:\path\to\dsh-plugin-obi\lib, C:\path\to\dsh-plugin-obi\skills,
          C:\path\to\dsh-plugin-obi\package.json, C:\path\to\dsh-plugin-obi\README.md $dest -Recurse -Force
```

> **复制的是整个 `lib` 与 `skills` 目录，不是单个文件。**
> `lib/` 现在有 **5 个文件**：`index.js`（插件入口、簇 A 工具、配置）/ `epistemics.js`（分簇与怀疑原则常量）/
> `zdic.js`（簇 B 站点层：抓取、解析）/ `zdic-tools.js`（簇 B 工具 + 桥接）/ `svg-raster.js`（零依赖 SVG→PNG）。
> `skills/` 下现在有**两个**技能目录：`obi-agent-toolchain/` 与 `zdic-toolchain/`。
> 漏拷任一个新文件，插件会在加载期直接抛错（不是静默降级）。

也可以直接用随包脚本同步（它同时负责把工作区里的技能正文拷进插件包）：

```powershell
# 只同步技能正文到插件包内的 skills/
powershell -File C:\path\to\dsh-plugin-obi\sync-skill.ps1
# 连包一起发布到 profile，并把补丁层的 ?v= 提升到 3（触发 host 重新 import）
powershell -File C:\path\to\dsh-plugin-obi\sync-skill.ps1 -Publish -BumpVersion 3
```

> 技能正文的**单一事实来源是工作区** `C:\path\to\workspace\<技能名>\`；插件包内的 `skills/` 是**分发副本**。
> 改完技能正文记得跑一次同步，否则插件注册的仍是旧正文（本机曾因此踩过一次坑）。

然后在 `%USERPROFILE%\.dsh\profiles\web\cordis.patch.yml` 里加行（内容见 `cordis.patch.example.yml`，该示例已含簇 A / 簇 B / 通用三段）：

```yaml
- insert:
    - id: obi-toolchain
      name: 'dsh-plugin-obi-toolchain'        # 或见下方「关于 name 的两种写法」
      config:
        baseUrl: 'https://obi-gateway.example.com/obi'
        hashNameMode: 'path'
        registerZdicTools: true
        logFile: 'C:\path\to\dsh-plugin-obi\test\plugin.log'
```

web profile 的 `patchReload: live` 会让保存后的补丁层**热应用**（无需重启 `dsh web`）；技能目录与工具表在下一个模型步骤生效。技能目录与工具名可在下一轮对话里直接观察到（系统提示中的 available-skills 会多出 `obi-agent-toolchain` 与 `zdic-toolchain`）。

### 关于 `name` 的两种写法（重要）

| 写法 | 何时用 | 代价 |
|---|---|---|
| `dsh-plugin-obi-toolchain`（包名） | 常规安装；**重启 `dsh web` 后**用这种最规范 | 改了 `lib/*.js` 后必须重启才能生效（ESM 模块按 URL 缓存） |
| `file:///C:/Users/<用户名>/.dsh/profiles/web/node_modules/dsh-plugin-obi-toolchain/lib/index.js?v=N`（**本机当前用法**） | 需要在**不重启**的情况下加载最新代码 | 每次改代码要把 `?v=N` 递增一次 |

原因：Node 的 ESM 模块按 **URL** 缓存，插件一旦被导入过，改文件不会重新读取；换一个带 `?v=` 的 URL 就能强制重新导入。插件源码改动后：拷贝到 profile → 递增 `?v=` → 保存补丁文件即可热加载。
（只改 `skills/**` 里的技能正文或 `config` 值时不需要换 URL：它们是在 `apply()` 时从磁盘读的，改任一 config 值即可触发重新 apply。）

### 方式 B：用 pnpm（若已装 pnpm）

```bash
dsh plugin --profile web add file:C:\path\to\dsh-plugin-obi
```
本机未安装 pnpm，所以 `dsh plugin` 会报 `'pnpm' is not recognized`；先 `npm i -g pnpm` 再用这条。

### 确认加载成功

```bash
# 插件冒烟测试（注册契约 + 真实调用算法服务）
node C:\path\to\dsh-plugin-obi\test\smoke.mjs
node C:\path\to\dsh-plugin-obi\test\smoke.mjs --offline   # 只查注册契约，不发网络请求
```

运行期确认：配置 `logFile` 后，插件每次 `apply` 会写下若干行（两簇各一组）：

```
apply: clusterA.baseUrl=… clusterB=zdic.net obiTools=true zdicTools=true bridge=true
apply: 簇A 已注册 10 个 obi_* 工具
apply: 簇B 已注册 10 个 zdic_*/桥接 工具（bridge=true）
skill: 已注册 obi-agent-toolchain（resourceBase=…）
skill: 已注册 zdic-toolchain（resourceBase=…）
```

只要这个文件增长，就说明插件真的被加载/重新加载了。（也可以直接问模型「列一下 obi_ 和 zdic_ 开头的工具」。）

---

## 三、配置项

全部字段都有默认值，profile 里只写需要覆盖的即可。

### 簇 A（甲骨文算法服务）

| 字段 | 默认 | 说明 |
|---|---|---|
| `baseUrl` | 腾讯云网关地址 | 算法服务根地址 |
| `timeoutMs` | `120000` | 簇 A 单次 HTTP 超时 |
| `maxResultChars` | `12000` | 工具返回给模型的文本上限（超出截断并提示） |
| `imageDir` | `''`（系统临时目录） | `obi_get_image` / `zdic_glyph_image` 的落盘目录 |
| `hashNameMode` | `'path'` | `'path'` 交服务端取图 / `'data'` 先下载再上传 |
| `registerTools` | `true` | 是否注册**簇 A** `obi_*` 工具 |
| `registerSkill` | `true` | 是否注册 `obi-agent-toolchain` 技能 |
| `skillDir` | `''`（插件自带 `skills/obi-agent-toolchain`） | 簇 A 技能目录覆盖（可指向工作区里的开发副本） |

### 簇 B（汉典 zdic.net 站点）

| 字段 | 默认 | 说明 |
|---|---|---|
| `registerZdicTools` | `true` | 是否注册**簇 B** `zdic_*` 工具 |
| `registerZdicSkill` | `true` | 是否注册 `zdic-toolchain` 技能 |
| `zdicSkillDir` | `''`（插件自带 `skills/zdic-toolchain`） | 簇 B 技能目录覆盖 |
| `registerBridgeTools` | `true` | 是否注册 `crosscheck_zdic_obi`（**需 `registerTools` 同时为 true**） |
| `zdicMinIntervalMs` | `350` | 串行最小请求间隔（毫秒）——**请勿调太小** |
| `zdicRetries` | `4` | 单请求重试次数（该站首个 TLS 连接常被 RST，必须重试） |
| `zdicTimeoutMs` | `30000` | 簇 B 单次请求超时（毫秒） |
| `zdicCacheDir` | `''`（`<os tmp>/dsh-zdic-cache`） | 磁盘缓存目录 |
| `zdicCacheTtlMs` | `604800000`（7 天） | 缓存有效期（毫秒） |
| `zdicOffline` | `false` | 离线模式：只用缓存、不发请求（做可复现分析时可打开） |

### 通用

| 字段 | 默认 | 说明 |
|---|---|---|
| `logFile` | `''` | 诊断日志；留空不写。用于确认插件是否真的加载成功 |

---

## 四、合规与抓取礼仪（簇 B 的硬约束）

站点 `zdic.net/robots.txt`（2026 实测）：

```
User-agent: *
Disallow: /api/
Disallow: /e/
Disallow: /zadmin/
Disallow: /member/
Sitemap: https://zdic.net/sitemap.xml
```

插件按**白名单 + 黑名单双重**执行（`lib/zdic.js` 的 `assertRobotsAllowed`，命中即抛错，fail loud，不做静默降级）：

- `ROBOTS_DISALLOW = ['/api/', '/e/', '/zadmin/', '/member/']`
- `ROBOTS_ALLOW = ['/hans/', '/hant/', '/sitemap']` —— **不在白名单内也拒绝**

七条必须遵守：

1. **只走白名单**：`/hans/`、`/hant/`、`sitemap*`。**绝不改走站点内部接口取巧**——站点的搜索接口在 `/api/v3/search/*`，正是 robots 明令禁止的路径，插件主动拒绝。
2. **串行 + 最小间隔**：默认 ≥350 ms/请求（`zdicMinIntervalMs`），同实例内请求被强制串行化。站点无防护不等于可以滥用。
3. **必须重试**：该站首个 TLS 连接常被 `ECONNRESET`（约 1/3 概率），默认重试 4 次，退避 400 ms×尝试次数。
4. **本地磁盘缓存**：详情页 60–110 KB，重复抓取既浪费又不礼貌。默认缓存 7 天，未命中才发请求。
5. **UA 明示用途**：`dsh-plugin-obi-toolchain/<版本> (+oracle-bone-script research assistant; contact: local user)`，不伪装成搜索引擎或浏览器。
6. **`img.zdic.net` 必须带 `Referer: https://zdic.net/`**（实测不带会被 RST），且只允许该图片域。
7. **批量抓取前先抽样验证**：sitemap 可能滞后（`sitemap_indices.xml` 里 214 条 `/hans/bs/N/` 现已全部 404）。

批量枚举请用 `zdic_sitemap`（读官方 sitemap），**不要**去调站点搜索接口。

---

## 五、自检 / 测试

两个测试是**两件事**，用途不同：

| 命令 | 覆盖范围 | 是否联网 | 说明 |
|---|---|---|---|
| `node test/zdic-parse.test.mjs` | **簇 B 解析器**（离线） | **否** | 直喂工作区留档 HTML（`../zdic_probe/out/hao_full.html`、`hao_jiaguwen.decoded.html`），覆盖字头档案 / 基本解释 / 详细解释 / 字书（含段注）/ 音韵 / 演变链 / 字形对比 / 阶段预览 / 字形实例页 / 参考文献 / 侧栏 / caption 语法 / robots 合规 / 伪字还原，共 **68 项断言**。实测 68/68 通过。 |
| `node test/smoke.mjs [--offline]` | **插件注册契约 + 簇 A 真实调用** | 默认联网（`--offline` 只查契约） | 用 mock cordis 上下文 `apply()` 一次，检查工具/技能注册、`defineTool` DSL、以及若干 `obi_*` 的真实调用与取图链路。 |

留档 HTML 由 `zdic_probe/probe*.mjs` 生成；若缺留档，`zdic-parse.test.mjs` 会以退出码 2 提示先跑一次 `probe10.mjs`。

### 实测状态（本文档撰写时）

| 自检 | 结果 |
|---|---|
| `node test/zdic-parse.test.mjs` | **68 项断言全通过**（离线，覆盖簇 B 解析器） |
| `node test/smoke.mjs --offline` | **26 项检查全通过**（注册契约：簇 A 10 工具 / 簇 B 9 工具 / 桥接 1 / 2 个技能 / 分簇标注 / 怀疑原则注入 / effect 释放 / 日志写入 5 行） |
| `node test/smoke.mjs`（联网） | 另含簇 A 真实调用与取图链路（需可达算法服务） |

### ⚠️ 一处仍存在的实现差距（不影响加载）

- 簇 B 的工具**没有**像簇 A 那样用 `AsyncLocalStorage` 包住 `execute`（簇 A 见 `lib/index.js` 的
  `tool()` 辅助函数）。因此 `exec.currentSignal` 在簇 B 工具内取不到值，
  **工具调用的取消信号不会传播到站点抓取**（超时信号 `zdicTimeoutMs` 仍然有效，抓取不会卡死）。
- 对使用者的实际影响：中途取消一次 `zdic_*` 调用时，已发出的那一次 HTTP 请求会跑到超时才结束。
- 修法（与簇 A 对齐）：在 `lib/zdic-tools.js` 的 `tool()` 里把 `execute` 包一层
  `executionSignal.run(exec?.signal, () => userExecute(args, exec))`。

---

## 六、卸载

```yaml
# 方式一：把 cordis.patch.yml 里那一行 insert 删掉（热生效）
```
```bash
# 方式二：连包一起卸
dsh plugin --profile web remove dsh-plugin-obi-toolchain
```

插件注册的技能是**运行时技能**：若用户自己把同名技能放进 `<project>/.dsh/skills` 或 `~/.dsh/skills`，文件系统技能优先级更高，插件不会覆盖它。

---

## 七、设计说明

- **零运行时依赖**：只用 Node 内置模块（`fs` / `path` / `os` / `zlib` / `crypto` / `async_hooks` / 全局 `fetch`），仅把 `@deepseek-ai/schemastery` 与 `@deepseek-ai/dsh-tools` 列为 `peerDependencies`（由 profile 提供），因此不需要联网装依赖，也不会有版本漂移；`defineTool` 会把 `parameters`/`output` 的简化 DSL 编译成合法 JSON Schema，写错了在 `defineTool` 处直接抛错（fail loud）——
  两个 DSL 细节值得记：**`required` 只能写在属性上**（`{type:'string', required:true}`），不能写成顶层 `required: [...]`；**可选参数不要写 `required: false`**（写完必须为 `true`，可选就直接省略）。
- **两个簇彼此独立可开关**：`registerTools` / `registerZdicTools` 各自控制；桥接工具还要额外看 `registerTools`（少一端就没有意义）。**技能也各一份正文**，`skillDir` / `zdicSkillDir` 可分别覆盖。
- **运行时技能必须带 `source`**：`ctx.skills.register({...})` 的 `source` 是消费方校验的必填项，漏掉会让 `skill` 工具报 `loaded skill "…" source must be a string`。插件里写的是 `source: 'runtime'`。
- **怀疑原则是代码级的东西，不只是文档**：`lib/epistemics.js` 导出 `CLUSTER`（工具 description 前缀）、`CLUSTER_NOTE`（分簇一句话定位）、`DOUBT`（注入每个工具描述末尾的短提示）、`DOCTRINE`（长版，逐字嵌进两份技能正文）。新增工具时**必须**带上 `CLUSTER.*` 与 `DOUBT`。
- **合规写在代码里而不是写在注释里**：簇 B 的每一次抓取都先过 `assertRobotsAllowed`（白名单 + 黑名单双重，命中抛错），请求被强制串行 + 最小间隔，UA 明示用途，`img.zdic.net` 必带 `Referer`。想绕过合规得改代码，不可能靠「忘了」绕过。
- **栅格化是零依赖自实现的**：簇 A 的服务端是 PIL，只认位图（喂 SVG 会 500 `cannot identify image file`），而 zdic 只提供 SVG。`lib/svg-raster.js` 用「路径展平 + nonzero 扫描线填充 + zlib PNG 编码」自实现，**保留了边缘方向位**——否则内孔会被填实。256×256、3× 超采样下实测 14–36 ms/字形。
- **把踩过的坑写进了代码**：data URL 前缀不能剥、本地路径不能当服务端 `image_path`、比对不能混用入参形式、未物化的哈希名会 404、`sectionById` 必须按 `<section>` 深度配对、`.glyph-evolution` 类名被复用两次须锚定小标题、caption 闭合标签会被贪心正则吃掉 —— 这些都由插件内部处理，模型不必知道。
- **生命周期交给 cordis**：工具与技能注册的 disposer 都通过 `ctx.effect(...)` 返回，插件卸载时自动释放（两簇各一个 effect，互不影响）。
- **取消可传递**：工具调用的 `exec.signal` 经 `AsyncLocalStorage` 传播到每一次 `fetch`，与超时信号合并（`AbortSignal.any`）。（簇 B 侧目前缺这一层包装，见 §五「一处仍存在的实现差距」。）
- **输出面向模型**：所有工具返回一段紧凑文本（`{ text }`），而不是把上游几十万字符的 JSON 直接灌进上下文；重型结果会被汇总成统计摘要，并按 `maxResultChars` 截断。簇 B 的每个输出头部都标明来源 URL 与「第三方编纂、非定论」。
- **本地开发**：`dsh-plugin-obi/node_modules/@deepseek-ai` 是一个指向 `~/.dsh/profiles/node_modules/@deepseek-ai` 的目录联接（junction），只为让 `test/*.mjs` 能在工作区里直接跑（离线复用 profile 已装的依赖）；正式安装时该目录会被复制进 profile，不影响运行。
