# -*- coding: utf-8 -*-
"""生成分享站落地页 index.html。

自动枚举 dist/ 下**所有版本目录**（dist/<版本>/ 以及 dist/ 根），
每个版本里的分发包（zip/tgz/rar/7z）全部上架，最新版排在最前，
并注入大小与 SHA256。输出 dist/index.html（顶层一份，供分享目录使用）。
"""
from __future__ import annotations
import datetime
import hashlib
import json
import os
import re

HOME = r"C:\path\to\workspace"
DIST = os.path.join(HOME, "dist")
PLUGIN = os.path.join(HOME, "dsh-plugin-obi")

pkg = json.load(open(os.path.join(PLUGIN, "package.json"), encoding="utf-8"))
VER, NAME = pkg["version"], pkg["name"]

API_BASE = os.environ.get("OBI_API_BASE", "http://127.0.0.1:8791")
API_BASE_LAN = os.environ.get("OBI_API_BASE_LAN", "http://127.0.0.1:8791")
try:
    API_KEY = open(os.path.join(HOME, "obi_api_server", ".api_key"), encoding="ascii").read().strip()
except Exception:
    API_KEY = os.environ.get("OBI_API_KEY", "")

EXTS = (".zip", ".tgz", ".tar.gz", ".rar", ".7z")
EXT_LABEL = {"zip": "Windows 友好，解压即得顶层目录", "tgz": "tar.gz（Linux/macOS 友好）",
             "rar": "RAR 压缩包", "7z": "7z 压缩包"}


def vkey(v: str):
    return tuple(int(x) for x in re.findall(r"\d+", v)) or (0,)


def sha256(p: str) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for c in iter(lambda: f.read(1 << 20), b""):
            h.update(c)
    return h.hexdigest()


def collect(d: str) -> list[dict]:
    out = []
    if not os.path.isdir(d):
        return out
    for f in sorted(os.listdir(d)):
        p = os.path.join(d, f)
        if os.path.isfile(p) and os.path.splitext(f)[1].lower() in EXTS:
            out.append({"name": f, "kb": os.path.getsize(p) / 1024, "sha": sha256(p),
                        "ext": os.path.splitext(f)[1].lstrip(".").lower()})
    return out


# 顶层 dist/ 直接放的包 → 归到「无版本目录」
sections = []
root_packs = collect(DIST)
if root_packs:
    sections.append({"ver": "", "packs": root_packs})
for d in sorted(os.listdir(DIST)):
    sub = os.path.join(DIST, d)
    if os.path.isdir(sub) and re.match(r"^v?\d+(\.\d+)*$", d):
        packs = collect(sub)
        if packs:
            sections.append({"ver": d.lstrip("v"), "packs": packs})
sections.sort(key=lambda s: vkey(s["ver"]), reverse=True)

rows_all = []
for i, s in enumerate(sections):
    tag = ("　<b style='color:#2f7d54'>← 最新</b>" if (i == 0 and s["ver"]) else
           ("　<span class='sub'>（旧版，保留可用）</span>" if s["ver"] else ""))
    title = f"v{s['ver']}" if s["ver"] else "未标版本"
    rows_all.append(f'<tr><th colspan="3" style="background:#f6f3ef">{title}{tag}</th></tr>')
    for p in s["packs"]:
        rows_all.append(
            f'<tr><td><a href="files/{p["name"]}">{p["name"]}</a><br>'
            f'<span class="sub">{EXT_LABEL.get(p["ext"], "")}</span></td>'
            f'<td>{p["kb"]:.0f} KB</td><td class="sha">{p["sha"]}</td></tr>')
rows = "".join(rows_all)

# 附加材料（讲解 PPT 等）：本地存在才列
PPT_DIR = os.path.join(HOME, "ppt")
extras = []
for fn, desc in (("甲骨字「舞」及其形近字.pptx", "★ 主讲义：甲骨字「舞」及其形近字（14 页，PowerPoint）"),
                 ("甲骨字「舞」及其形近字.pdf", "★ 主讲义 PDF 版"),
                 ("甲骨字U60119_人机协作实录.pptx", "备选：人机协作实录（15 页，问答推进过程）"),
                 ("甲骨字U60119_AI工具链实践.pptx", "备选：工具链总览（20 页，方法与工程经验）")):
    p = os.path.join(PPT_DIR, fn)
    if os.path.exists(p):
        extras.append(f'<tr><td><a href="files/{fn}">{fn}</a></td>'
                      f'<td>{os.path.getsize(p)/1024:.0f} KB</td><td>{desc}</td></tr>')
rows += "".join(extras)

newest = sections[0]["packs"] if sections else []
btns = "".join(f'<a class="dl{" alt" if i else ""}" href="files/{p["name"]}">下载 .{p["ext"]}'
               f'（{p["kb"]:.0f} KB）</a>' for i, p in enumerate(newest))
sums = "".join(f"{p['sha']}  {p['name']}\n" for s in sections for p in s["packs"])
open(os.path.join(DIST, "SHA256SUMS.txt"), "w", encoding="ascii").write(sums)
n_all = sum(len(s["packs"]) for s in sections)

HTML = f"""<!DOCTYPE html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>甲骨文研究工具链 · DSH 插件 v{VER} · 下载</title>
<style>
 body{{font-family:"Microsoft YaHei",system-ui,-apple-system,sans-serif;line-height:1.75;max-width:900px;
      margin:0 auto;padding:32px 22px;color:#1b1b1b;background:#fbfbfa}}
 h1{{font-size:26px;margin:0 0 6px;border-bottom:3px solid #2f5d50;padding-bottom:10px}}
 h2{{font-size:19px;margin-top:32px;border-left:6px solid #2f5d50;padding-left:11px}}
 .sub{{color:#666;font-size:14px;margin-top:8px}}
 table{{border-collapse:collapse;width:100%;font-size:14px;margin:12px 0}}
 th,td{{border:1px solid #dcd8d0;padding:7px 10px;text-align:left;vertical-align:top}}
 th{{background:#eaf2ef}}
 code{{background:#eef2f0;padding:1px 5px;border-radius:3px;font-size:13px}}
 pre{{background:#f4f6f5;border:1px solid #e0e4e2;border-radius:6px;padding:12px;overflow:auto;font-size:13px}}
 a.dl{{display:inline-block;background:#2f5d50;color:#fff;text-decoration:none;padding:9px 18px;
       border-radius:6px;margin:4px 10px 4px 0;font-size:15px}}
 a.dl.alt{{background:#6b3f1d}}
 .sha{{font-family:Consolas,monospace;font-size:11.5px;color:#555;word-break:break-all}}
 .warn{{background:#fdf3f3;border-left:4px solid #c0392b;padding:8px 13px;font-size:13.5px}}
 .ok{{background:#f1f8f4;border-left:4px solid #2f7d54;padding:8px 13px;font-size:13.5px}}
</style></head><body>

<h1>甲骨文研究工具链 · DSH 插件</h1>
<p class="sub">包名 <code>{NAME}</code>　最新版本 <code>{VER}</code>　许可证 MIT　· 本页即下载入口（共 {n_all} 个包，{len(sections)} 个版本）</p>

<div class="ok"><b>这是什么</b>：一个 DeepSeek Harness（DSH）插件。装上后会话技能目录里会多出一份技能 <b>obi-research</b>
（方法论 + 证据规则 + 19 个工具速查，深度细节见技能目录下的 <code>reference/</code>），以及 <b>19 个原生工具</b>：<br>
· <code>obi_*</code> 10 个（甲骨文算法服务：识别、比对、语料检索、释文、取图、检测）<br>
· <code>zdic_*</code> 9 个（汉典 zdic.net：字头、释义、字书、音韵、字形谱系、著录号、字形栅格化、索引）<br>
两类来源可以互相喂输入，但结论不合并。</div>

<h2>一、下载</h2>
<table>
<tr><th>文件</th><th>大小</th><th>SHA256</th></tr>
{rows}
<tr><td><a href="SHA256SUMS.txt">SHA256SUMS.txt</a></td><td>—</td><td>全部包校验和</td></tr>
<tr><td><a href="INSTALL.md">INSTALL.md</a></td><td>—</td><td>给接收方的完整安装说明</td></tr>
</table>
<p>{btns}<a class="dl" style="background:#555" href="INSTALL.md">看安装说明</a></p>
<p class="sub">建议用最新版 <b>v{VER}</b>；旧版一并在列，方便对照与回退。</p>

<h2>二、安装（三步）</h2>
<pre>1) 解压后，把 lib、skills、package.json、README.md、cordis.patch.example.yml
   整目录拷进：&lt;你的 profile&gt;\\node_modules\\dsh-plugin-obi-toolchain\\

2) 在 &lt;你的 profile&gt;\\cordis.patch.yml 里加入（内容同包内 cordis.patch.example.yml）：
   - insert:
       - id: obi-toolchain
         name: 'dsh-plugin-obi-toolchain'
         config:
           baseUrl: 'https://obi-gateway.example.com/obi'
           hashNameMode: 'path'
           registerZdicTools: true
           logFile: ''

3) 验证：node &lt;包目录&gt;/test/smoke.mjs --offline      # 应全部 PASS
   或下一轮对话直接问：「列一下 obi_ 和 zdic_ 开头的工具」</pre>
<p class="sub">前提：已装 DSH 与 Node ≥ 18。<b>不需要 npm install</b>（<code>@deepseek-ai/*</code> 由 DSH 父级 node_modules 提供）。
完整说明（含 Linux/macOS 命令、热加载 <code>?v=N</code> 原理、卸载）见 <a href="INSTALL.md">INSTALL.md</a>。</p>

<h2>三、配套数据服务（技能 §11 用到，密钥已直接给出）</h2>
<table>
<tr><th>项</th><th>值</th></tr>
<tr><td>地址</td><td><code>{API_BASE}</code>（校园网）／<code>{API_BASE_LAN}</code>（局域网）</td></tr>
<tr><td><b>密钥</b></td><td><code id="k">{API_KEY}</code>　<span class="sub">（临时服务，仅校园网使用）</span></td></tr>
<tr><td>鉴权方式</td><td>请求头 <code>X-API-Key: {API_KEY}</code>，或 <code>Authorization: Bearer {API_KEY}</code>；<code>/health</code> 免鉴权</td></tr>
<tr><td>能力</td><td>
<b>① 字形向量库</b> 220,473 条（跨来源形近检索）<br>
<b>② 构件·部首库</b> 6,753 字形（构件分解 / 构件反查 / 构件图渲染）<br>
<b>③ 知识图谱</b> 15,098 实体、699,346 字位（字位级辞例、异体关系）<br>
<b>④ 释文数据库</b> 145,780 句 / 779,446 字（义类关键词 413 类、AI 翻译与分析、逐字词性字义）</td></tr>
<tr><td>客户端</td><td>包内 <code>skills/obi-research/client.py</code></td></tr>
</table>

<p><b>三行跑通</b>：</p>
<pre>curl -H "X-API-Key: {API_KEY}" "{API_BASE}/comp/char?code=U60119"
# → {{"found":true,"components_raw":"U50001-1,U500AE-2", ...}}

curl -H "X-API-Key: {API_KEY}" "{API_BASE}/txt/fragment?fragment_id=H28209"
# → 3 句释文 + AI 翻译 + 逐字词性/字义

python -c "import sys; sys.path.insert(0,'skills/obi-research'); \
from client import ObiDataClient; \
c=ObiDataClient('{API_BASE}', api_key='{API_KEY}'); \
print(c.health()); print(c.investigate('glyph.png'))"</pre>

<div class="warn"><b>注意</b>：数据服务是<b>可选增强</b>，不是插件运行的必需依赖。拿不到服务或网络不通时，
<code>obi_*</code>（算法服务）与 <code>zdic_*</code>（汉典站点）照常可用；这一节只是多一层"候选/证据"。</div>

<h2>四、在线预览技能正文</h2>
<ul>
<li><a href="docs/obi-research_SKILL.md">obi-research / SKILL.md</a>（主技能：来源表 → 证据规则 → 工具速查 → 链路）</li>
<li><a href="docs/obi-service.md">reference/obi-service.md</a>（算法服务完整契约与实测记录）</li>
<li><a href="docs/zdic-site.md">reference/zdic-site.md</a>（站点结构、解析契约、robots 与栅格化）</li>
<li><a href="docs/README_plugin.md">插件 README</a>（完整设计与配置说明）</li>
</ul>

<h2>五、关于证据的怀疑原则（摘自技能）</h2>
<p class="sub">本工具链的任何输出<b>都不是结论，只是线索</b>。无论来自算法模型、著录释文、传世字书还是论文，都可能出错；
任何单一来源都不足以定论，至少两个独立来源一致才可暂定，并须主动寻找反证。结论请按
<b>已证／暂定／存疑／未定</b> 四级呈现。详见技能正文开头。</p>

<hr style="margin-top:36px;border:none;border-top:1px solid #ddd">
<p class="sub">最新 v{VER}　构建于 {datetime.date.today().isoformat()}　发布目录 <code>{DIST}</code></p>
</body></html>"""

open(os.path.join(DIST, "index.html"), "w", encoding="utf-8").write(HTML)
print("已生成:", os.path.join(DIST, "index.html"))
for s in sections:
    print(f"  [{s['ver'] or '未标版本'}] " + ", ".join(f"{p['name']}({p['kb']:.0f}KB)" for p in s["packs"]))
