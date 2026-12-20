# 在其他 Agent 中安装 obi-research

Claude、Codex（ChatGPT）和 WorkBuddy 都使用 Agent Skills 的同一套目录格式：
一个以技能命名的文件夹，内含带 YAML frontmatter（`name`、`description`）的 `SKILL.md`，以及可选的 `reference/` 和脚本。区别只在各家的加载路径和入口。

## 安装位置

| 产品 | 用户级（本机所有项目） | 项目级 | 调用方式 |
|---|---|---|---|
| WorkBuddy | `%USERPROFILE%\.workbuddy\skills\<name>\SKILL.md` | `<工作区>\.workbuddy\skills\<name>\` | 技能页 / 对话自动匹配 |
| Claude Code | `~/.claude/skills/<name>/SKILL.md` | `.claude/skills/<name>/` | `/<name>` 或自动 |
| Claude 网页 / 桌面 / Cowork | 上传 ZIP（见下） | — | 自动 |
| Codex CLI / IDE、ChatGPT 桌面 | `~/.agents/skills/<name>/SKILL.md` | `<仓库>/.agents/skills/<name>/` | `$<name>`，或 `/skills` 列表 |
| ChatGPT 网页 / 移动 | 上传（见下） | — | `@` 选技能，或自动 |

要点：

- **WorkBuddy**（腾讯）：用户目录 `~/.workbuddy/skills/`。界面里「技能 → 添加技能 → 上传技能」可导入本地技能包，导入后自动生效，无需重启；直接复制文件夹到该目录也可（本机旧版技能就是这样装的）。
- **Claude Code**：个人技能放 `~/.claude/skills/<name>/SKILL.md`，项目技能放仓库的 `.claude/skills/`；放进去后在会话里 `/reload-skills`，用 `/<name>` 调用。目录可以是指向别处的符号链接。
- **Claude 网页版 / 桌面 / Cowork**：把技能文件夹打成 ZIP，点侧栏 **Plugins → Add → Upload plugin**；旧界面是 **Customize → Skills → + → Create skill → Upload a skill**。
- **Codex CLI / IDE / ChatGPT 桌面**：用户级 `~/.agents/skills/`，仓库级 `.agents/skills/`（从当前目录向上扫描到仓库根）。支持符号链接。旧文档里的 `~/.codex/skills` 已不是当前推荐路径。
- **ChatGPT 网页 / 移动**：侧栏 **Plugins → Skills → Add → Upload from your computer**。目前面向 Business / Enterprise / Healthcare / Edu 工作区，普通个人账号不一定有入口；上传后会先做安全扫描。

## 本机安装命令

把仓库里的技能复制到三个本地目录：

```powershell
$src = "F:\tools\obi_agent\skills\dsh-plugin-obi\skills\obi-research"
foreach ($d in "$env:USERPROFILE\.workbuddy\skills", "$env:USERPROFILE\.claude\skills", "$env:USERPROFILE\.agents\skills") {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
  Copy-Item $src (Join-Path $d "obi-research") -Recurse -Force
}
```

生成给 Claude / ChatGPT 上传的 ZIP（压缩包内顶层就是 `obi-research/`）：

```powershell
Compress-Archive -Path "F:\tools\obi_agent\skills\dsh-plugin-obi\skills\obi-research" `
                 -DestinationPath "$env:TEMP\obi-research.zip" -Force
```

## 注意：工具的可用性

当前 `obi-research` 的技能正文是按 **DSH 原生工具**（`obi_*`、`zdic_*`，由 `dsh-plugin-obi-toolchain` 插件注册）写的。
Claude、Codex、ChatGPT、WorkBuddy 里没有这些工具。

- 技能目录里带了 Python 客户端 `obi_tools.py`（`ObiToolClient`，可直接 `import`），可脱离 DSH 调算法服务；
  但仓库版本的 `API_BASE_URL` 是占位值 `https://obi-gateway.example.com/obi`，需要改成真实地址或构造时传入。
- `seq_tools.py`、`analyze_glyph.py`、`parts_annotate.py`、`viz_seq.py` 是独立脚本，不依赖 DSH。
- 本机 WorkBuddy 目录里另有一份 2026-09 的旧适配（`obi-agent-toolchain`、`zdic-toolchain`，带 `scripts/obi_wb.py`、`scripts/zdic_cli.mjs`），是当时为 WorkBuddy 单独改的；它与现在合并后的 `obi-research` 不是同一份。
- 若要让 `obi-research` 在这些宿主里完整可用，需要补一层适配：把 `obi_*` 调用映射到 Python 脚本、`zdic_*` 映射到 node 客户端，或以 MCP 形式提供这些工具。

## 参考

- Claude Code skills：https://code.claude.com/docs/zh-CN/skills
- Claude 应用内使用 skills：https://support.claude.com/en/articles/12512180-use-skills-in-claude
- ChatGPT 中的 Skills：https://help.openai.com/en/articles/20001066-skills-in-chatgpt
- Codex 构建技能（含本地加载位置）：https://learn.chatgpt.com/zh-Hans/docs/build-skills
- WorkBuddy 技能：https://www.workbuddy.ai/docs/zh/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Skills
