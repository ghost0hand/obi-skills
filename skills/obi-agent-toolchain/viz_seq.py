# -*- coding: utf-8 -*-
"""把 §13 阅读顺序预测的结果可视化（字体感知）。

为什么需要它：模型给出的判读字里有大量生僻/扩展区字形（㱿、㞢、𡆥…），
用系统默认字体（微软雅黑）画出来就是**豆腐块**，等于把模型结果画丢了。
`render_rules/rules.json` 本来就给出每个字头「该用哪个字体」，字体文件在同目录 `fonts/`，
本脚本按它逐字选字体渲染。

用法：
    python viz_seq.py <seq.json> [-o 输出目录] [--image 原图] [--title 标题]

输入＝`seq_tools.py read --out` 写出的 JSON（project_id/filename/annotations/release）。

产出：
    <out>/<stem>_poster.png   左拓片（按句着色 + 句内序号 + 顺序连线 + 放大插窗）／右逐句释文面板
    <out>/<stem>_order.png    只带标注的整片图
    <out>/<stem>_pred.html    自包含页面（字形全部栅格化为内嵌 PNG，**换机器也不会变豆腐块**）

三条渲染约定（与 SKILL.md §13.3 一致）：
  · 释文串＝逐字 `字头表 隶定[0]`。无隶定／私用区 → 显示 `[未释]`；
  · 置信度 < 0.40 的框画虚线：大概率误检，先标出来，别让释文串把错字藏住；
  · 颜色＝句。**链与链之间的先后没有语义**（句号只是节点下标枚举序）。
"""
from __future__ import annotations

import base64
import io
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from seq_tools import ZitouIndex, is_private_use  # noqa: E402

PALETTE = ["#d7191c", "#2b83ba", "#1a9641", "#f46d43", "#7b3294", "#e6ab02",
           "#008695", "#b2182b", "#4d9221", "#c51b7d", "#01665e", "#8c510a",
           "#2166ac", "#d6604d", "#5aae61", "#9970ab", "#878787", "#404040"]

FALLBACK_FONTS = [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf",
                  r"C:\Windows\Fonts\simsun.ttc"]
# 覆盖汉字扩展区的候选（按覆盖面从大到小的经验顺序）
EXT_FONTS = ["FSung-2.ttf", "FSung-m.ttf", "FSung-X.ttf", "FSung-1.ttf", "FSung-3.ttf",
             "FSung-F.ttf", "FSung-p.ttf", "mingliub.ttc", "simsunb.ttf", "SimsunExtG.ttf"]


class FontBook:
    """逐字选字体：优先 `render_rules` 指定的字体，其次按 cmap 覆盖面挑。"""

    def __init__(self, rules_dir: str | None = None, rules: dict | None = None):
        self.dir = rules_dir or ""
        self.rules = rules or {}
        self._cov: dict[str, set] = {}
        self._pil: dict[tuple, ImageFont.FreeTypeFont] = {}
        self._resolved: dict[str, str | None] = {}

    # ---- 候选字体路径
    def _path(self, name: str) -> str:
        if os.path.isabs(name) and os.path.exists(name):
            return name
        p = os.path.join(self.dir, name)
        if os.path.exists(p):
            return p
        win = os.path.join(r"C:\Windows\Fonts", name)
        return win if os.path.exists(win) else ""

    def _codepoints(self, path: str) -> set:
        if path not in self._cov:
            try:
                from fontTools.ttLib import TTFont
                f = TTFont(path, fontNumber=0, lazy=True)
                cmap = set()
                for t in f["cmap"].tables:
                    cmap |= set(t.cmap.keys())
                f.close()
                self._cov[path] = cmap
            except Exception:
                self._cov[path] = set()
        return self._cov[path]

    def covers(self, path: str, ch: str) -> bool:
        return path and ord(ch) in self._codepoints(path)

    def font_for(self, ch: str, rule_font: str | None) -> str:
        """该字用哪个字体文件。rule_font 优先（但必须先确认它真覆盖这个字）。"""
        if ch in self._resolved:
            return self._resolved[ch] or ""
        order = ([rule_font] if rule_font else []) + EXT_FONTS
        for name in order:
            if not name:
                continue
            p = self._path(str(name).strip())
            if p and self.covers(p, ch):
                self._resolved[ch] = p
                return p
        self._resolved[ch] = None
        return ""

    def pil(self, path: str, size: int):
        key = (path, size)
        if key not in self._pil:
            try:
                self._pil[key] = ImageFont.truetype(path, size)
            except Exception:
                self._pil[key] = self.default(size)
        return self._pil[key]

    def default(self, size: int):
        path = next((f for f in FALLBACK_FONTS if os.path.exists(f)), "")
        key = (path or "<default>", size)
        if key not in self._pil:
            self._pil[key] = ImageFont.truetype(path, size) if path else ImageFont.load_default()
        return self._pil[key]


def draw_runs(d: ImageDraw.ImageDraw, xy, text: str, size: int, fill, book: FontBook,
              rule_fonts: list | None = None):
    """逐字选字体画一串文本，返回总宽（高＝size）。

    rule_fonts 允许比 text 短（如 `[未释]` 这种占位串只有 1 个 length-1 的字体提示）。
    """
    x, y = xy
    rfs = list(rule_fonts or [])
    for i, ch in enumerate(text):
        rf = rfs[i] if i < len(rfs) else (rfs[0] if rfs else None)
        if ch.isascii():
            path = ""            # ASCII / 方括号占位用系统字体
        else:
            path = book.font_for(ch, rf)
        f = book.pil(path, size) if path else book.default(size)
        d.text((x, y), ch, font=f, fill=fill)
        x += d.textlength(ch, font=f)
    return x - xy[0]


def text_png(text: str, size: int, color: str, book: FontBook, rule_fonts=None,
             bg=(250, 249, 246)) -> str:
    """把一串字渲染成 PNG 的 data URI（HTML 用，保证换机器不变豆腐块）。"""
    tmp = Image.new("RGB", (max(1, len(text) * size + 8), int(size * 1.6)), bg)
    d = ImageDraw.Draw(tmp)
    draw_runs(d, (2, int(size * 0.15)), text, size, color, book, rule_fonts)
    buf = io.BytesIO()
    tmp.save(buf, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


class Model:
    """把 seq.json 拆成句/字的结构（含显示串与所用字体）。"""

    def __init__(self, data: dict, idx: ZitouIndex, book: FontBook):
        self.idx, self.book = idx, book
        ann = data["annotations"]
        chars = {int(c["id"]): c for c in ann["characters"]}
        self.n_chars = len(chars)
        self.sentences = []
        for ci, chain in enumerate(ann.get("chains") or []):
            items = []
            for o, cid in enumerate(chain):
                c = chars.get(int(cid))
                if c is None:
                    continue
                cat = str(c.get("category", ""))
                rule = idx.render_rule(cat)
                ld = idx.lidings(cat)
                disp = idx.display(cat) or ""
                bad = (not disp) or is_private_use(disp) or (rule.get("text") or "").startswith("[UNK")
                if bad:
                    disp = "[未释]"
                rf = None if disp == "[未释]" else (rule.get("font") or (ld[0] if ld else None))
                conf = float(c.get("confidence") or 0)
                items.append({
                    "order": o, "bbox": [float(v) for v in c["bbox"]], "conf": conf,
                    "disp": disp, "cat": cat, "rule_font": rf,
                    "unrel": bad, "low": conf < 0.40,
                    "codepoint": idx.codepoint(cat), "lidings": ld,
                })
            self.sentences.append({
                "i": ci, "items": items, "color": PALETTE[ci % len(PALETTE)],
                "text": "".join(x["disp"] for x in items),
            })

    def rule_fonts(self, s) -> list:
        return [x["rule_font"] for x in s["items"]]

    def all_disp(self) -> list:
        return [x for s in self.sentences for x in s["items"]]


def build_canvas(img_path: str, model: Model, corpus: list | None, title: str, subtitle: str):
    from PIL import Image as _I
    src = _I.open(img_path).convert("RGB")
    W, H = src.size
    book = model.book
    PANEL, HEAD, FOOT = 640, 106, 48
    canvas = _I.new("RGB", (W + PANEL, H + HEAD + FOOT), "#faf9f6")
    canvas.paste(src, (0, HEAD))
    d = ImageDraw.Draw(canvas, "RGBA")
    F = lambda n: book.default(n)  # 面板文字用系统字体足够

    # 阅读顺序连线（压在框下）
    for s in model.sentences:
        pts = [((y["bbox"][0] + y["bbox"][2] / 2), HEAD + y["bbox"][1] + y["bbox"][3] / 2) for y in s["items"]]
        for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
            d.line([x0, y0, x1, y1], fill=s["color"] + "B4", width=2)

    # 框 / 序号 / 判读字
    fo = F(13)
    for s in model.sentences:
        for it in s["items"]:
            x, y, w, h = it["bbox"]
            y += HEAD
            if it["unrel"]:
                d.rectangle([x - 1, y - 1, x + w + 1, y + h + 1], outline="#c0392b", width=3)
            elif it["low"]:
                d.rectangle([x, y, x + w, y + h], outline="#b8860b", width=2)
            else:
                d.rectangle([x, y, x + w, y + h], outline=s["color"], width=2)
            d.rectangle([x, y, x + 14, y + 14], fill=s["color"])
            d.text((x + 3, y + 1), str(it["order"]), fill="white", font=fo)
            fs = 17
            cb = d.textbbox((0, 0), it["disp"], font=book.default(fs))
            ly = y + h + 1
            d.rectangle([x, ly, x + cb[2] + 6, ly + (cb[3] - cb[1]) + 6], fill=(255, 255, 255, 240))
            draw_runs(d, (x + 3, ly + 2), it["disp"], fs,
                      "#c0392b" if it["unrel"] else "#111111", book, [it["rule_font"]])

    # 放大插窗：窗口**按数据自适应**（取字数最多的那句的外接框并夹到图内）。
    # 早期版本写死 (726,226,910,444)，遇到窄长拓片（如《屯》3629 只有 480px 宽）窗口整个落在图外，
    # 画出来就是一个空白框 + 一块黑块。放不大（scale<1）就干脆不画。
    ix, iy = W + 18, HEAD + 900
    avail_w = canvas.width - ix - 20
    avail_h = canvas.height - iy - 56
    inset_info = None
    cand = max(model.sentences, key=lambda s: len(s["items"]), default=None)
    if cand and cand["items"] and avail_w > 80 and avail_h > 80:
        xs0 = min(i["bbox"][0] for i in cand["items"])
        ys0 = min(i["bbox"][1] for i in cand["items"])
        xs1 = max(i["bbox"][0] + i["bbox"][2] for i in cand["items"])
        ys1 = max(i["bbox"][1] + i["bbox"][3] for i in cand["items"])
        pad = 14
        zx0, zy0 = max(0.0, xs0 - pad), max(0.0, ys0 - pad)
        zx1, zy1 = min(float(W), xs1 + pad), min(float(H), ys1 + pad)
        cw, chh = zx1 - zx0, zy1 - zy0
        scale_z = min(avail_w / max(cw, 1), avail_h / max(chh, 1), 3.0)
        if cw >= 40 and chh >= 40 and scale_z >= 1.0:
            inset_info = (zx0, zy0, zx1, zy1, scale_z, cand)

    if inset_info:
        zx0, zy0, zx1, zy1, scale_z, zsent = inset_info
        inset = src.crop((int(zx0), int(zy0), int(zx1), int(zy1)))
        inset = inset.resize((max(1, int(inset.width * scale_z)), max(1, int(inset.height * scale_z))), _I.LANCZOS)
        d.text((ix, iy - 24), f"放大 ×{scale_z:.1f} ＝ 句{zsent['i'] + 1}", fill="#2f5d50", font=F(15))
        canvas.paste(inset, (ix, iy))
        d.rectangle([ix - 3, iy - 3, ix + inset.width + 3, iy + inset.height + 3], outline="#2f5d50", width=2)
        d.rectangle([zx0, HEAD + zy0, zx1, HEAD + zy1], outline="#2f5d50", width=2)
        d.line([zx1, HEAD + zy1, ix + inset.width, iy + 6], fill="#2f5d50", width=2)
        fi = book.default(13)
        for s in model.sentences:
            for it in s["items"]:
                x, y, w, h = it["bbox"]
                if zx0 - 4 <= x <= zx1 and zy0 - 4 <= y <= zy1:
                    bx, by = ix + (x - zx0) * scale_z, iy + (y - zy0) * scale_z
                    d.rectangle([bx, by, bx + w * scale_z, by + h * scale_z], outline=s["color"], width=3)
                    d.rectangle([bx, by, bx + 19, by + 19], fill=s["color"])
                    d.text((bx + 4, by + 2), str(it["order"]), fill="white", font=fo)
        ty = iy + inset.height + 10
        d.text((ix, ty), f"放大＝句{zsent['i'] + 1}（框内数字为句内序号）：", fill="#2f5d50", font=F(14))
        draw_runs(d, (ix, ty + 24), zsent["text"], 22, "#111111", book, model.rule_fonts(zsent))

    # 页眉
    d.rectangle([0, 0, canvas.width, HEAD - 6], fill="#2f5d50")
    book_d = ImageDraw.Draw(canvas)
    d.text((18, 12), title, fill="white", font=F(27))
    n_un = sum(1 for s in model.sentences for i in s["items"] if i["unrel"])
    n_low = sum(1 for s in model.sentences for i in s["items"] if i["low"])
    d.text((20, 50), subtitle, fill="#dff0e8", font=F(14.5))
    d.text((20, 76), f"检出 {model.n_chars} 字位 · {len(model.sentences)} 句 · 未释 {n_un} · 置信度<0.40 共 {n_low} 个"
                     "　|　框内数字＝该字在句中的第几位；同色＝同一句；链与链的先后无语义",
           fill="#ffe9a8", font=F(14))

    # 右面板：逐句
    px = W + 18
    d.text((px, HEAD + 2), "逐句释文（按 隶定[0] 拼）", fill="#1b1b1b", font=F(19))
    d.line([px, HEAD + 32, canvas.width - 16, HEAD + 32], fill="#d8d2c6", width=2)
    y = HEAD + 42
    corpus_n = [c.translate(str.maketrans({"有": "㞢", "憂": "𡆥", "祖": "且", "咎": "求"}))
                .replace("□", "").replace("…", "") for c in (corpus or [])]
    for s in model.sentences:
        if y > HEAD + 880:
            d.text((px, y), f"… 其余 {len(model.sentences) - s['i']} 句见 HTML 页", fill="#888", font=F(13))
            break
        flags = []
        if any(i["unrel"] for i in s["items"]):
            flags.append("未释")
        if s["items"] and min(i["conf"] for i in s["items"]) < 0.40:
            flags.append(f"低置信{min(i['conf'] for i in s['items']):.2f}")
        if corpus and s["text"] in corpus_n:
            flags.append("✓与著录吻合")
        d.rectangle([px, y + 4, px + 12, y + 16], fill=s["color"])
        d.text((px + 20, y + 1), f"句{s['i'] + 1}", fill="#444", font=F(13))
        draw_runs(d, (px + 74, y - 4), s["text"], 21, "#111111", book, model.rule_fonts(s))
        d.text((px + 74, y + 24), f"{len(s['items'])} 字位" + ("　" + "　".join(flags) if flags else ""),
               fill="#c0392b" if "未释" in flags else ("#8a6100" if flags and flags[0].startswith("低") else "#2f7d4f"),
               font=F(12.5))
        y += 47

    d.text((16, canvas.height - 32),
           "⚠ 本图为模型预测的可视化，是线索而非结论：释文串＝YOLO 判读 × 字头表查表，检测错一字整串即错；"
           "须回辞例与字形复核（SKILL.md §2④⑥、§13.6）。", fill="#8a2b22", font=F(13))
    return canvas


def build_html(img_path, model: Model, corpus, title, subtitle, out_html):
    W, H = Image.open(img_path).size
    with open(img_path, "rb") as f:
        uri = "data:image/jpeg;base64," + base64.b64encode(f.read()).decode()
    book = model.book

    rects, labels, arrows = [], [], []
    for s in model.sentences:
        pts = []
        for it in s["items"]:
            x, y, w, h = it["bbox"]
            stroke, dash = (("#c0392b", ' stroke-dasharray="5 3"') if it["unrel"]
                            else ("#b8860b", ' stroke-dasharray="3 3"') if it["low"]
                            else (s["color"], ""))
            rects.append(f'<rect class="box" x="{x:.0f}" y="{y:.0f}" width="{w:.0f}" height="{h:.0f}" '
                         f'fill="none" stroke="{stroke}" stroke-width="2.4"{dash} rx="2"/>')
            g = text_png(it["disp"], 26, "#c0392b" if it["unrel"] else "#111111", book, [it["rule_font"]])
            gw = len(it["disp"]) * 26 + 8
            labels.append(
                f'<g class="lbl"><rect x="{x:.0f}" y="{y:.0f}" width="15" height="15" fill="{s["color"]}" rx="2"/>'
                f'<text x="{x + 3:.0f}" y="{y + 12:.0f}" font-size="11" fill="#fff" font-weight="700" '
                f'font-family="Consolas,monospace">{it["order"]}</text>'
                f'<image x="{x + w / 2 - gw / 2:.0f}" y="{y + h + 1:.0f}" width="{gw}" height="{int(26 * 1.6)}" '
                f'href="{g}"/></g>')
            pts.append((x + w / 2, y + h / 2))
        for (x0, y0), (x1, y1) in zip(pts[:-1], pts[1:]):
            arrows.append(f'<line class="arr" x1="{x0:.0f}" y1="{y0:.0f}" x2="{x1:.0f}" y2="{y1:.0f}" '
                          f'stroke="{s["color"]}" stroke-width="1.6" opacity="0.6" marker-end="url(#ah)"/>')

    corpus_n = [c.translate(str.maketrans({"有": "㞢", "憂": "𡆥", "祖": "且", "咎": "求"}))
                .replace("□", "").replace("…", "") for c in (corpus or [])]
    rows = []
    for s in model.sentences:
        cells = "".join(
            f'<span class="cw" title="{i["cat"]}｜码点={i["codepoint"]!r}｜置信度={i["conf"]:.2f}'
            + (f'｜隶定={i["lidings"]}' if i["lidings"] else "｜无隶定（未释）")
            + f'">{i["disp"]}<sub>{i["conf"]:.2f}</sub></span>' for i in s["items"])
        flags = []
        if any(i["unrel"] for i in s["items"]):
            flags.append('<span class="flag red">含未释字</span>')
        if s["items"] and min(i["conf"] for i in s["items"]) < 0.40:
            flags.append(f'<span class="flag amber">最低置信 {min(i["conf"] for i in s["items"]):.2f}</span>')
        if corpus and s["text"] in corpus_n:
            flags.append('<span class="flag green">✓与著录吻合</span>')
        txt_img = text_png(s["text"], 30, "#111111", book, model.rule_fonts(s))
        tw = len(s["text"]) * 30 + 10
        rows.append(
            f'<tr><td><span class="dot" style="background:{s["color"]}"></span>{s["i"] + 1}</td>'
            f'<td class="chars">{cells}</td>'
            f'<td><img class="sent" src="{txt_img}" width="{tw}" height="{int(30 * 1.6)}" alt="{s["text"]}"></td>'
            f'<td class="mono">{len(s["items"])}</td><td>{" ".join(flags)}</td></tr>')

    corpus_html = ""
    if corpus:
        corpus_html = ("<h2>对照：《合集》17409正 的著录释文（簇 A 语料库，独立来源）</h2>"
                       "<ol class='corpus'>" + "".join(f"<li>{c}</li>" for c in corpus) + "</ol>"
                       "<div class='note'>两源一致只提高可信度、<b>不构成证明</b>；且两边转写习惯不同"
                       "（语料写「有／憂／祖／咎」，模型按 <code>隶定[0]</code> 写「㞢／𡆥／且／求」）。"
                       "语料释文亦为第三方转录，未核原书。</div>")

    html = f"""<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8">
<title>{title}</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
 :root{{--ink:#1b1b1b;--dim:#666;--line:#e3ded5;--bg:#faf9f6}}
 *{{box-sizing:border-box}}
 body{{margin:0;padding:26px 20px 60px;background:var(--bg);color:var(--ink);
      font:15px/1.75 "Microsoft YaHei",system-ui,-apple-system,sans-serif}}
 h1{{font-size:22px;margin:0 0 6px}} .sub{{color:var(--dim);font-size:13px;margin-bottom:12px}}
 h2{{font-size:17px;margin:30px 0 10px;border-left:6px solid #2f5d50;padding-left:10px}}
 .bar{{display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin:10px 0 14px;font-size:13.5px}}
 .bar label{{cursor:pointer;user-select:none}}
 .stage{{position:relative;width:min(780px,96vw);background:#fff;border:1px solid var(--line);border-radius:8px;padding:6px}}
 .stage img{{width:100%;display:block}}
 .overlay{{position:absolute;inset:6px;width:calc(100% - 12px);height:auto}}
 body.hide-arr .arr{{display:none}} body.hide-lbl .lbl{{display:none}} body.hide-box .box{{display:none}}
 table{{border-collapse:collapse;width:100%;font-size:13px;background:#fff;margin-top:8px}}
 th,td{{border:1px solid var(--line);padding:6px 9px;text-align:left;vertical-align:top}}
 th{{background:#eef3f1}} .mono{{font-family:Consolas,monospace;font-size:12px;white-space:nowrap}}
 .dot{{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}}
 .chars{{line-height:2;max-width:380px}} .cw{{display:inline-block;padding:0 3px;border-radius:3px}}
 .cw:hover{{background:#eef3f1}} .cw sub{{font-size:9px;color:#888}}
 img.sent{{background:var(--bg)}}
 .flag{{display:inline-block;font-size:11.5px;padding:1px 6px;border-radius:9px;margin:1px 4px 1px 0}}
 .flag.red{{background:#fdecea;color:#c0392b}} .flag.amber{{background:#fff6e0;color:#8a6100}}
 .flag.green{{background:#e8f6ee;color:#2f7d4f}}
 .corpus{{background:#fff;border:1px solid var(--line);border-radius:8px;padding:10px 14px 10px 34px;font-size:14px;line-height:2}}
 .note{{background:#fff8e6;border:1px solid #f0dfae;border-radius:6px;padding:9px 14px;font-size:13px;color:#6b5a20;margin:14px 0}}
 .warn{{background:#fdf3f3;border-left:4px solid #c0392b;padding:10px 14px;font-size:13.5px;margin-top:24px}}
 code{{background:#eef2f0;padding:1px 4px;border-radius:3px;font-size:12.5px}}
 .legend span{{margin-right:10px;font-size:12.5px}}
</style></head><body>
<h1>{title}</h1><div class="sub">{subtitle}</div>
<div class="bar">
 <label><input type="checkbox" id="cbArr" checked> 阅读顺序连线</label>
 <label><input type="checkbox" id="cbLbl" checked> 逐字判读</label>
 <label><input type="checkbox" id="cbBox" checked> 框</label>
 <span class="legend"><span style="color:#c0392b">▉ 未释字</span>
 <span style="color:#b8860b">▉ 置信度&lt;0.40（疑误检）</span>
 <span>逐字判读已按 <code>render_rules</code> 指定的字体栅格化，故不受本机字体影响</span></span>
</div>
<div class="stage"><img src="{uri}" alt="{title}">
 <svg class="overlay" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid meet">
  <defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5"
    orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#666"/></marker></defs>
  <g id="gArr">{''.join(arrows)}</g><g id="gBox">{''.join(rects)}</g><g id="gLbl">{''.join(labels)}</g>
 </svg></div>
<div class="note"><b>颜色＝句</b>（模型预测的「一句」＝一条链）。<b>链与链之间的先后没有语义</b>——
链编号只是节点下标的枚举序；比较预测与真值请按<b>句子集合</b>比，不要按句号对齐。</div>
<h2>逐句结果（{len(model.sentences)} 句）</h2>
<table><tr><th>#</th><th>逐字（下标＝置信度，悬停看字头 id/码点/隶定）</th><th>释文串</th><th>字位</th><th>提示</th></tr>
{''.join(rows)}</table>
{corpus_html}
<div class="warn">本页为<b>模型预测的可视化，是线索而非结论</b>：释文串＝「YOLO 判读 + 字头表查表」的乘积，
检测错一个字整串就错一个字，而串本身看不出错在哪——所以才把逐字清单与置信度一并列出。
判读须回到辞例与字形复核。</div>
<script>
 const b=document.body;
 document.getElementById('cbArr').onchange=e=>b.classList.toggle('hide-arr',!e.target.checked);
 document.getElementById('cbLbl').onchange=e=>b.classList.toggle('hide-lbl',!e.target.checked);
 document.getElementById('cbBox').onchange=e=>b.classList.toggle('hide-box',!e.target.checked);
</script></body></html>"""
    with open(out_html, "w", encoding="utf-8") as f:
        f.write(html)
    return out_html


def main(argv=None):
    import argparse
    ap = argparse.ArgumentParser(description="阅读顺序预测结果可视化（字体感知）")
    ap.add_argument("seq_json")
    ap.add_argument("-o", "--outdir", default=None)
    ap.add_argument("--image", default=None, help="原图（默认取 seq.json 同目录的 <stem>.jpg）")
    ap.add_argument("--title", default=None)
    ap.add_argument("--corpus", default=None, help="可选：著录释文 JSON（字符串数组），用于标出逐字吻合的句")
    ap.add_argument("--no-poster", action="store_true")
    args = ap.parse_args(argv)

    data = json.load(open(args.seq_json, encoding="utf-8"))
    idx = ZitouIndex()
    rules_dir = os.path.join(os.path.dirname(idx.rules_path), "fonts") if idx.rules_path else ""
    book = FontBook(rules_dir, idx.rules)
    model = Model(data, idx, book)

    stem = os.path.splitext(os.path.basename(args.seq_json))[0]
    outdir = args.outdir or os.path.dirname(os.path.abspath(args.seq_json))
    os.makedirs(outdir, exist_ok=True)
    img = args.image
    if not img:
        base = stem.replace("_seq", "")
        for cand in (os.path.join(outdir, base + ".jpg"), os.path.join(outdir, base + ".png")):
            if os.path.exists(cand):
                img = cand
                break
    if not img or not os.path.exists(img):
        raise SystemExit(f"找不到原图，请用 --image 指定（当前推断：{img}）")

    corpus = None
    if args.corpus and os.path.exists(args.corpus):
        corpus = json.load(open(args.corpus, encoding="utf-8"))

    title = args.title or f"{os.path.basename(img)} — 阅读顺序预测结果"
    subtitle = (f"RubbingDet(YOLO 两阶段) → GNN v5 语序 → 字头表隶定拼串　|　"
                f"字体按 render_rules/rules.json 逐字选择（{os.path.basename(rules_dir) or '未找到字体目录'}）")
    outs = []
    if not args.no_poster:
        poster = build_canvas(img, model, corpus, title, subtitle)
        p = os.path.join(outdir, stem + "_poster.png")
        poster.save(p)
        outs.append(p)
    html = build_html(img, model, corpus, title, subtitle, os.path.join(outdir, stem + "_pred.html"))
    outs.append(html)
    covered = sum(1 for i in model.all_disp() if not i["unrel"] and book.font_for(i["disp"][0] if i["disp"] else "", i["rule_font"]))
    print("产出：")
    for o in outs:
        print("  ", o)
    print(f"句={len(model.sentences)} 字位={model.n_chars} "
          f"未释={sum(1 for i in model.all_disp() if i['unrel'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
