<p align="center">
  <img src="docs/cdobi-seal.png" width="136" alt="数字甲骨共创中心（CDOBI）">
</p>

<h1 align="center">甲骨文研究 Skills</h1>

<p align="center">数字甲骨共创中心（CDOBI）</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.2.2-555555?style=flat-square" alt="v1.2.2">
  <img src="https://img.shields.io/badge/tools-19-2E7D32?style=flat-square" alt="19 个工具">
  <img src="https://img.shields.io/badge/skill-obi--research-8E44AD?style=flat-square" alt="obi-research 技能">
  <img src="https://img.shields.io/badge/license-MIT-34495E?style=flat-square" alt="MIT">
</p>

<p align="center">
  <a href="#功能">功能</a> ·
  <a href="#安装">安装</a> ·
  <a href="CHANGELOG.md">进展</a> ·
  <a href="skills/obi-research/SKILL.md">技能正文</a>
</p>

---

## 功能

数字甲骨共创中心（CDOBI）的甲骨文研究工具链，以 Agent Skill 的形式提供：一份技能 `obi-research` 和 19 个工具。

| 工具 | 来源 | 功能 |
|---|---|---|
| `obi_*`（10 个） | 甲骨文算法服务（模型推理与语料检索） | 拓片/摹本分类、单字识别候选、构件拆解、相似度比对、图搜图、语料与释文检索、按哈希名取图、整片逐字检测 |
| `zdic_*`（9 个） | 汉典 zdic.net（第三方编纂） | 字头档案、释义、康熙/说文/段注、音韵方言、七段字形谱系、甲骨著录号（合集号）、字形 SVG→PNG、索引与 sitemap |

技能正文包括考释方法、证据使用规则、工具参数与典型流程；接口说明和实测记录放在技能目录的 `reference/` 下。技能目录同时附带 `obi_tools.py`（算法服务 Python 客户端）、`seq_tools.py`（整片语序服务）、`analyze_glyph.py`、`parts_annotate.py`、`viz_seq.py`、`rubbing_abbr.md`。

两类工具可以组合使用：例如将汉典站点的字形 SVG 栅格化后送入算法服务识别，或以站点给出的合集号调用 `obi_interpretation` 检索释文。各工具的返回属于参考材料，部分工具会在输出中附上来源与证据类型说明。

## 安装

技能使用 Agent Skills 目录格式：一个文件夹，内含 `SKILL.md`（YAML frontmatter 中的 `name`、`description`）和可选资源。把 `skills/obi-research/` 整个目录放到对应 agent 的技能目录即可。

| 产品 | 用户级目录（本机所有项目） | 项目级目录 |
|---|---|---|
| WorkBuddy | `%USERPROFILE%\.workbuddy\skills\obi-research\` | `<工作区>\.workbuddy\skills\obi-research\` |
| Claude Code | `~/.claude/skills/obi-research/` | `.claude/skills/obi-research/` |
| Codex CLI / IDE、ChatGPT 桌面 | `~/.agents/skills/obi-research/` | `<仓库>/.agents/skills/obi-research/` |
| Claude 网页版 / 桌面版 / Cowork | 上传 ZIP：**Plugins → Add → Upload plugin** | — |
| ChatGPT 网页版 / 移动 | 上传：**Plugins → Skills → Add → Upload from your computer** | — |

本机一次装到三个目录：

```powershell
$src = "skills\obi-research"   # 本仓库内的技能目录
foreach ($d in "$env:USERPROFILE\.workbuddy\skills", "$env:USERPROFILE\.claude\skills", "$env:USERPROFILE\.agents\skills") {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
  Copy-Item $src (Join-Path $d "obi-research") -Recurse -Force
}
```

给 Claude / ChatGPT 上传用的 ZIP（压缩包顶层为 `obi-research/`）：

```powershell
Compress-Archive -Path "skills\obi-research" -DestinationPath "$env:TEMP\obi-research.zip" -Force
```

安装细节、各产品的入口与调用方式见 [`docs/install-other-agents.md`](docs/install-other-agents.md)。

### 配置

- 算法服务地址：`skills/obi-research/obi_tools.py` 中的 `API_BASE_URL` 是占位值，使用前改为实际地址，或在构造 `ObiToolClient` 时传入。
- 整片语序服务：`seq_tools.py` 默认连接本机 8800 端口的 `workflow_pipeline`。
- 字库/语料数据服务（字形向量、构件库、知识图谱、释文）数据不公开，不在本仓库中。

---

### 参考

- [`skills/obi-research/SKILL.md`](skills/obi-research/SKILL.md)：技能正文
- [`skills/obi-research/reference/obi-service.md`](skills/obi-research/reference/obi-service.md)：算法服务契约与实测记录
- [`skills/obi-research/reference/zdic-site.md`](skills/obi-research/reference/zdic-site.md)：站点结构、解析契约与抓取约束
- [`CHANGELOG.md`](CHANGELOG.md)：字库整合、OBIMD 扩充与智能体进展
- [`docs/install-other-agents.md`](docs/install-other-agents.md)：WorkBuddy / Claude / ChatGPT（Codex）安装说明

---

<p align="center">
  <sub>数字甲骨共创中心 · Collaboratory for Digital Oracle Bone Inscriptions（CDOBI）</sub>
</p>
