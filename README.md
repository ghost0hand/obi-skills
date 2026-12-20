<p align="center">
  <img src="docs/cdobi-seal.png" width="136" alt="数字甲骨共创中心（CDOBI）">
</p>

<h1 align="center">甲骨文研究工具链</h1>

<p align="center">面向 DeepSeek Harness 的甲骨文研究插件</p>

<p align="center">
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-plugin-4D6BFE?style=flat-square" alt="DeepSeek Harness 插件">
  <img src="https://img.shields.io/badge/version-1.2.2-555555?style=flat-square" alt="v1.2.2">
  <img src="https://img.shields.io/badge/tools-19-2E7D32?style=flat-square" alt="19 个工具">
  <img src="https://img.shields.io/badge/skill-obi--research-8E44AD?style=flat-square" alt="obi-research 技能">
  <img src="https://img.shields.io/badge/license-MIT-34495E?style=flat-square" alt="MIT">
</p>

<p align="center">
  <a href="#做什么">做什么</a> ·
  <a href="#安装">安装</a> ·
  <a href="CHANGELOG.md">进展</a> ·
  <a href="INSTALL.md">安装说明</a> ·
  <a href="skills/obi-research/SKILL.md">技能正文</a>
</p>

---

## 做什么

数字甲骨共创中心（CDOBI）的甲骨文研究插件。装上以后，会话里多出 **1 份技能 `obi-research`** 和 **19 个原生工具**：

- **技能**：专家考释方法、六条证据规则、19 个工具速查与典型链路；深度细节放在 `reference/`，按需读。
- **工具**，两类来源：

| 工具 | 来源 | 能做什么 |
|---|---|---|
| `obi_*` × 10 | 甲骨文算法服务（模型推理 + 语料检索） | 拓片/摹本分类、单字识别候选、构件拆解、相似度比对、图搜图、语料与释文检索、按哈希名取图、整片逐字检测 |
| `zdic_*` × 9 | 汉典 zdic.net（第三方编纂） | 字头档案、释义、康熙/说文/段注、音韵方言、七段字形谱系、甲骨著录号（合集号）、字形 SVG→PNG、索引与 sitemap |

两类来源可以互相喂输入（站点出的合集号拿去取辞例；站点出的字形栅格化后拿去判读），但**结论不合并**——工具返回的是线索，不是结论。

典型用法：认一个甲骨字（识别 → 查辞例 → 查字形谱系与音义 → 按证据强度写结论）；把单字拆成部件并标注像素框；整片拓片一次拿到「逐字框 + 语序 + 释文串」。

---

## 安装

### 1. 把包放进 profile

```powershell
$dest = "$env:USERPROFILE\.dsh\profiles\<profile>\node_modules\dsh-plugin-obi-toolchain"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item <包目录>\lib, <包目录>\skills, <包目录>\package.json, <包目录>\README.md, <包目录>\INSTALL.md -Destination $dest -Recurse -Force
```

`<profile>` 是你实际在用的 profile（本机桌面版是 `desktop`，用 `dsh web` 时是 `web`）。**要拷整个 `lib` 与 `skills` 目录**，不要只拷单个文件。

### 2. 在 profile 的补丁层里注册

编辑 `~\.dsh\profiles\<profile>\cordis.patch.yml`，追加：

```yaml
- insert:
    - id: obi-toolchain
      # 用绝对 file:/// URL，不要写裸包名：
      # cordis loader 只在宿主安装目录（app.asar）里解析裸包名，不会去 profile 的 node_modules 找，
      # 裸名会 ERR_MODULE_NOT_FOUND，插件被静默跳过（既没有 obi_* 工具，也没有 skill）。
      name: 'file:///C:/Users/<用户名>/.dsh/profiles/<profile>/node_modules/dsh-plugin-obi-toolchain/lib/index.js'
      config:
        baseUrl: 'https://<模型算法服务地址>/<prefix>'   # 模型推理/检索服务（识别、比对、语料检索…），不是字库数据服务
        registerTools: true            # obi_* 工具
        registerZdicTools: true        # zdic_* 工具
        logFile: ''                    # 填一个可写路径可看到加载日志
```

完整的可复制示例见 [`cordis.patch.example.yml`](cordis.patch.example.yml)（含抓取限速、缓存、离线等全部字段）。

### 3. 生效

- 桌面版：**重启 DeepSeek Harness**；
- `dsh web`：profile 默认 `patchReload: live`，保存补丁层即热应用；改了 `lib/*.js` 需要在 `name` 末尾递增 `?v=N` 强制重新 import（ESM 按 URL 缓存）。

> **三个不同的服务，别混**：`baseUrl` 指的是**模型算法服务**（10 个 `obi_*` 工具用它）；**字库/语料数据服务**（字形向量、构件库、知识图谱、释文）数据不可开源、不在本仓库，插件也不依赖它；**整片语序服务**（`workflow_pipeline`，端口 8800）只有 `seq_tools.py` 用。

---

## 验证

```bash
node test/smoke.mjs --offline   # 只查注册契约，不发网络请求
node test/smoke.mjs             # 额外真实调用算法服务
```

配了 `logFile` 后，插件每次 `apply` 会写：

```
apply: baseUrl=… obiTools=true zdicTools=true
apply: 已注册 10 个 obi_* 工具
apply: 已注册 9 个 zdic_* 工具
skill: 已注册 obi-research（resourceBase=…）
```

日志有增长就说明插件真的加载了。也可以直接问模型：「列一下 `obi_` 和 `zdic_` 开头的工具」。

---

## 卸载

删掉补丁层里那段 `- insert:`（热生效），或连同 `node_modules\dsh-plugin-obi-toolchain` 一起删掉。

更多细节（配置全表、合规约束、设计取舍、算法服务契约）见 [`INSTALL.md`](INSTALL.md) 与技能目录下的 `reference/`。
字库整合、OBIMD 扩充与智能体（序列预测、部件标注、prompt）的进展，见 [`CHANGELOG.md`](CHANGELOG.md)。

---

<p align="center">
  <sub>数字甲骨共创中心 · Collaboratory for Digital Oracle Bone Inscriptions（CDOBI）</sub>
</p>
