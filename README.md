<p align="center">
  <img src="docs/cdobi-seal.png" width="136" alt="数字甲骨共创中心（CDOBI）">
</p>

<h1 align="center">甲骨文研究工具链</h1>

<p align="center">DeepSeek Harness 插件 · 数字甲骨共创中心（CDOBI）</p>

<p align="center">
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-plugin-4D6BFE?style=flat-square" alt="DeepSeek Harness 插件">
  <img src="https://img.shields.io/badge/version-1.2.2-555555?style=flat-square" alt="v1.2.2">
  <img src="https://img.shields.io/badge/tools-19-2E7D32?style=flat-square" alt="19 个工具">
  <img src="https://img.shields.io/badge/skill-obi--research-8E44AD?style=flat-square" alt="obi-research 技能">
  <img src="https://img.shields.io/badge/license-MIT-34495E?style=flat-square" alt="MIT">
</p>

<p align="center">
  <a href="#功能">功能</a> ·
  <a href="#安装">安装</a> ·
  <a href="CHANGELOG.md">进展</a> ·
  <a href="INSTALL.md">安装说明</a> ·
  <a href="skills/obi-research/SKILL.md">技能正文</a>
</p>

---

## 功能

DeepSeek Harness（DSH）插件 `dsh-plugin-obi-toolchain`，在会话中提供一份技能 `obi-research` 和 19 个原生工具。

| 工具 | 来源 | 功能 |
|---|---|---|
| `obi_*`（10 个） | 甲骨文算法服务（模型推理与语料检索） | 拓片/摹本分类、单字识别候选、构件拆解、相似度比对、图搜图、语料与释文检索、按哈希名取图、整片逐字检测 |
| `zdic_*`（9 个） | 汉典 zdic.net（第三方编纂） | 字头档案、释义、康熙/说文/段注、音韵方言、七段字形谱系、甲骨著录号（合集号）、字形 SVG→PNG、索引与 sitemap |

技能正文包括考释方法、证据使用规则、工具参数与典型流程；接口说明和实测记录放在技能目录的 `reference/` 下。

两类工具可以组合使用：例如将汉典站点的字形 SVG 栅格化后送入算法服务识别，或以站点给出的合集号调用 `obi_interpretation` 检索释文。各工具的返回属于参考材料，部分工具会在输出中附上来源与证据类型说明。

## 安装

### 1. 复制到 profile

```powershell
$dest = "$env:USERPROFILE\.dsh\profiles\<profile>\node_modules\dsh-plugin-obi-toolchain"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item <包目录>\lib, <包目录>\skills, <包目录>\package.json, <包目录>\README.md, <包目录>\INSTALL.md -Destination $dest -Recurse -Force
```

`<profile>` 为实际使用的 profile（桌面版为 `desktop`，`dsh web` 为 `web`）。需要复制整个 `lib` 与 `skills` 目录。

### 2. 在 profile 的补丁层中注册

编辑 `~\.dsh\profiles\<profile>\cordis.patch.yml`，加入：

```yaml
- insert:
    - id: obi-toolchain
      # 使用绝对 file:/// URL。cordis loader 只在宿主安装目录（app.asar）内解析裸包名，
      # 不会查找 profile 的 node_modules；裸包名会因 ERR_MODULE_NOT_FOUND 被跳过。
      name: 'file:///C:/Users/<用户名>/.dsh/profiles/<profile>/node_modules/dsh-plugin-obi-toolchain/lib/index.js'
      config:
        baseUrl: 'https://<模型算法服务地址>/<prefix>'   # 模型推理/检索服务
        registerTools: true            # obi_* 工具
        registerZdicTools: true        # zdic_* 工具
        logFile: ''                    # 可写路径，用于记录加载日志
```

完整字段见 [`cordis.patch.example.yml`](cordis.patch.example.yml)（含抓取间隔、缓存、离线等选项）。

配置项中 `baseUrl` 指模型算法服务。另有字库/语料数据服务（字形向量、构件库、知识图谱、释文），其数据不公开，不在本仓库中，插件不依赖该服务；整片语序服务（`workflow_pipeline`，端口 8800）由 `seq_tools.py` 使用。

### 3. 生效

- 桌面版：重启 DeepSeek Harness。
- `dsh web`：profile 默认 `patchReload: live`，保存补丁层后生效；修改 `lib/*.js` 后需在 `name` 末尾递增 `?v=N` 以重新导入模块（ESM 按 URL 缓存）。

---

## 验证

```bash
node test/smoke.mjs --offline   # 仅检查注册契约，不发起网络请求
node test/smoke.mjs             # 另外实际调用算法服务
```

配置 `logFile` 后，每次 `apply` 会写入：

```
apply: baseUrl=… obiTools=true zdicTools=true
apply: 已注册 10 个 obi_* 工具
apply: 已注册 9 个 zdic_* 工具
skill: 已注册 obi-research（resourceBase=…）
```

也可以直接询问模型已注册的工具：「列一下 `obi_` 和 `zdic_` 开头的工具」。

---

## 卸载

删除补丁层中的 `- insert:` 段（热生效），或同时删除 `node_modules\dsh-plugin-obi-toolchain`。

配置、合规约束、设计说明与算法服务契约见 [`INSTALL.md`](INSTALL.md) 及技能目录下的 `reference/`；
字库整合、OBIMD 扩充与智能体进展见 [`CHANGELOG.md`](CHANGELOG.md)；
在 WorkBuddy、Claude、ChatGPT（Codex）中安装见 [`docs/install-other-agents.md`](docs/install-other-agents.md)。

---

<p align="center">
  <sub>数字甲骨共创中心 · Collaboratory for Digital Oracle Bone Inscriptions（CDOBI）</sub>
</p>
