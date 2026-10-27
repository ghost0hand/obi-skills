# 安装说明（给接收方）

本包是 **DeepSeek Harness（DSH）插件** `dsh-plugin-obi-toolchain` **v1.2.0**，内含 1 份技能与 19 个工具：

| 内容 | 说明 |
|---|---|
| 技能 `obi-research` | 方法论 + 证据规则 + 19 个工具速查；深度参考在 `skills/obi-research/reference/`（`obi-service.md` 算法服务契约、`zdic-site.md` 站点解析与合规） |
| 工具 `obi_*`（10 个） | 甲骨文算法服务：识别、比对、语料检索、释文、取图、检测 |
| 工具 `zdic_*`（9 个） | 汉典 zdic.net：字头、释义、字书、音韵、字形谱系、甲骨著录号、字形栅格化、索引 |
| 附件 | `client.py`（远程数据服务客户端）、`obi_tools.py`（Python 客户端）、`seq_tools.py`（整片语序）、`rubbing_abbr.md`（著录缩写表） |

---

## 一、前提

- 已安装 **DeepSeek Harness**，并知道自己的 **profile 目录**（本文以 `web` profile 为例）：
  - Windows：`%USERPROFILE%\.dsh\profiles\web\`
  - Linux/macOS：`~/.dsh/profiles/web/`
- **Node.js ≥ 18**（插件是 ESM 模块；用于冒烟测试）。
- 可选：`pnpm`（用 `dsh plugin add` 的方式安装时需要）。
- 插件运行依赖 **父级 profile 的 `node_modules`** 里已有的 `@deepseek-ai/*` 包
  （`@deepseek-ai/cordis`、`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-skill`、`@deepseek-ai/schemastery`），
  这些由 DSH 自身提供，**本包不需要 `npm install`**。

---

## 二、安装（方式 A：手工放入 profile，推荐，不需要 pnpm）

```powershell
# 1) 解压后进入包目录（解压出来是 dsh-plugin-obi-toolchain-1.2.0/）
$pkg = "C:\path\to\dsh-plugin-obi-toolchain-1.2.0"
$dest = "$env:USERPROFILE\.dsh\profiles\web\node_modules\dsh-plugin-obi-toolchain"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item "$pkg\lib","$pkg\skills","$pkg\package.json","$pkg\README.md","$pkg\cordis.patch.example.yml" $dest -Recurse -Force
```

> **必须整目录拷 `lib` 与 `skills`**（`lib` 5 个文件、`skills` 2 个技能目录）。
> 漏拷任一个文件，插件会在**加载期直接抛错**，不会静默降级。

Linux/macOS 等价命令：`cp -r lib skills package.json README.md cordis.patch.example.yml ~/.dsh/profiles/web/node_modules/dsh-plugin-obi-toolchain/`

### 2) 在 profile 的补丁文件里注册插件

编辑 `%USERPROFILE%\.dsh\profiles\web\cordis.patch.yml`，加入（内容同包内 `cordis.patch.example.yml`）：

```yaml
- insert:
    - id: obi-toolchain
      name: 'dsh-plugin-obi-toolchain'
      config:
        # 模型算法服务根地址（obi_* 工具走它；与下面 §四 的字库数据服务 obi-data-api 无关）
        baseUrl: 'https://obi-gateway.example.com/obi'
        hashNameMode: 'path'
        registerZdicTools: true
        logFile: ''            # 填一个可写路径即可看到加载日志，例如 C:\temp\obi-plugin.log
```

**改完代码后要热加载**（Node 的 ESM 按 URL 缓存）时，把 `name` 写成带版本参数的形式，每次改代码把 `?v=` 加一：

```yaml
      name: 'file:///C:/Users/你的用户名/.dsh/profiles/web/node_modules/dsh-plugin-obi-toolchain/lib/index.js?v=1'
```

> 只改 `skills/**` 的正文或 `config` 值不需要换 URL——它们在 `apply()` 时从磁盘读，改任一 config 值即可触发重新 apply。
> web profile 默认 `patchReload: live`，保存补丁文件即热生效（无需重启 `dsh web`）。

### 3) 确认加载成功

```bash
node <包目录>/test/smoke.mjs --offline     # 只查注册契约，不发网络请求
```
或直接看 `logFile` 里新增的这几行：

```
apply: baseUrl=… obiTools=true zdicTools=true
apply: 已注册 10 个 obi_* 工具
apply: 已注册 9 个 zdic_* 工具
skill: 已注册 obi-research（resourceBase=…）
```

也可以下一轮对话直接问模型：「列一下 `obi_` 和 `zdic_` 开头的工具」「读一下 obi-research 技能」。

---

## 三、方式 B：用 pnpm（若已装）

```bash
npm i -g pnpm                                  # 若未装
dsh plugin --profile web add file:/path/to/dsh-plugin-obi-toolchain-1.2.0
```

---

## 四、远程数据服务（技能 §11 用到的第三个来源）

技能 §11 描述的三个数据源（字形向量库 22 万条 / 构件部首库 / 知识图谱 699,346 字位）**不在本包内**，通过 HTTP 服务访问：

| 项 | 值 |
|---|---|
| 地址 | 由部署方提供（形如 https://<host>/<prefix>）；本机默认 http://127.0.0.1:8791 |
| 鉴权 | 请求头 `X-API-Key: <密钥>`（密钥由服务部署方提供；`/health` 免鉴权） |
| 客户端 | 包内 `skills/obi-research/client.py`；或环境变量 `OBI_API_KEY` |

```python
import sys; sys.path.insert(0, "<包目录>/skills/obi-research")
from client import ObiDataClient
c = ObiDataClient(api_key="<密钥>")
print(c.health())                       # 三源规模
print(c.investigate("glyph.png"))       # 一条链：形近→今字→构件→知识图谱
```

> 若拿不到服务或网络不通，**本插件的其余功能不受影响**：`obi_*`（算法服务）与 `zdic_*`（汉典站点）照常可用；
> 这一节只多一层"候选/证据"，不是必需依赖。

---

## 五、卸载

```powershell
# 方式一（热生效）：删掉 cordis.patch.yml 里那段 - insert: 的 obi-toolchain
# 方式二（连包一起卸）：
Remove-Item "$env:USERPROFILE\.dsh\profiles\web\node_modules\dsh-plugin-obi-toolchain" -Recurse -Force
```

---

## 六、包内文件清单（v1.2.0）

```
dsh-plugin-obi-toolchain-1.2.0/
├─ package.json                    # name=dsh-plugin-obi-toolchain, version=1.2.0
├─ README.md                       # 完整设计与实现说明（含配置项、合规约束、设计取舍）
├─ INSTALL.md                       # 本文件
├─ cordis.patch.example.yml         # 补丁层示例（算法服务 / 网点抓取 / 通用三段）
├─ lib/
│   ├─ index.js                     # 插件入口：obi_* 的 10 个工具、配置
│   ├─ epistemics.js                # 来源与证据类型表（noteFor() 生成工具描述注记）
│   ├─ zdic.js                      # 站点层（抓取、解析、缓存）
│   ├─ zdic-tools.js                # zdic_* 的 9 个工具
│   └─ svg-raster.js                # 零依赖 SVG→PNG 栅格化
├─ skills/
│   └─ obi-research/
│       ├─ SKILL.md                 # 主技能正文（来源表 → 证据规则 → 工具速查 → 链路 → 参考索引）
│       ├─ reference/
│       │   ├─ obi-service.md       # 算法服务完整契约与实测记录
│       │   └─ zdic-site.md         # 站点结构、解析契约、robots 与栅格化
│       ├─ obi_tools.py             # Python 客户端（可直接 import）
│       ├─ client.py                # 远程数据服务客户端
│       ├─ seq_tools.py             # 整片语序与释文
│       ├─ analyze_glyph.py / parts_annotate.py / viz_seq.py
│       └─ rubbing_abbr.md          # 拓片著录缩写对照表
└─ test/                            # 冒烟与解析测试（可选，用于自检）
    ├─ smoke.mjs  sync-doctrine.mjs  zdic-parse.test.mjs  debug-xxjs.mjs
```
