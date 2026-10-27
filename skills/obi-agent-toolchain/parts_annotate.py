# -*- coding: utf-8 -*-
"""把「部件框」清单画成标注图 + 自包含 HTML 页面。

用法：
    python parts_annotate.py <图片路径> <parts.json> [-o 输出目录]

parts.json 格式（坐标为**原图像素**，左上原点）：
    {
      "title": "合25581 部件标注",
      "subtitle": "可选副标题",
      "image_size": [250, 250],
      "allow_overlap": true,
      "parts": [
        {"id": "c", "name": "自 U5000C", "box": [88, 50, 148, 114], "color": "#1965d7",
         "note": "中部含点的独立形体"},
        ...
      ],
      "sections": [{"heading": "逐字标注", "html": "<p>…</p>"}]
    }

产出：
    <输出目录>/<图片名>_boxes.png    带框放大图（原图 3 倍）
    <输出目录>/<图片名>_parts.html   自包含页面（图片内嵌 base64，SVG 覆盖层画框）

要点（踩过的坑）：
  · 框务必先用 analyze_glyph.py 的连通块/跨度数据推出，再填进 json——**不要目测**；
  · 允许交叠时（allow_overlap=true）页面会提示「框交叠不是标错」，因为笔画常互相穿插；
  · HTML 必须内嵌 base64，否则换目录/换机器就看不见图。
"""
import sys
import os
import json
import base64

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit("需要 PIL：pip install pillow")

SCALE = 3
FONT_CANDIDATES = [
    r'C:\Windows\Fonts\msyh.ttc', r'C:\Windows\Fonts\simhei.ttf',
    r'C:\Windows\Fonts\simsun.ttc', '/System/Library/Fonts/PingFang.ttc',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
]


def load_font(size):
    for f in FONT_CANDIDATES:
        if os.path.exists(f):
            try:
                return ImageFont.truetype(f, size)
            except Exception:
                pass
    return ImageFont.load_default()


def data_uri(path):
    with open(path, 'rb') as f:
        return 'data:image/png;base64,' + base64.b64encode(f.read()).decode()


def draw_boxes(img_path, parts, out_png, scale=SCALE):
    src = Image.open(img_path).convert('RGB')
    big = src.resize((src.width * scale, src.height * scale), Image.LANCZOS)
    d = ImageDraw.Draw(big)
    font = load_font(max(14, int(11 * scale / 3) + 8))
    for p in parts:
        x0, y0, x1, y1 = p['box']
        col = p.get('color', '#d7191c')
        d.rectangle([x0 * scale, y0 * scale, x1 * scale, y1 * scale], outline=col, width=3)
        label = f"{p.get('id', '')} {p.get('name', '')}".strip()
        tx, ty = x0 * scale, max(0, y0 * scale - (font.size + 4))
        bb = d.textbbox((tx, ty), label, font=font)
        d.rectangle([bb[0] - 3, bb[1] - 1, bb[2] + 3, bb[3] + 1], fill=(255, 255, 255))
        d.text((tx, ty), label, fill=col, font=font)
    big.save(out_png)
    return out_png


def build_html(spec, img_path, out_html):
    W, H = spec.get('image_size', Image.open(img_path).size)
    rects = []
    for p in spec['parts']:
        x0, y0, x1, y1 = p['box']
        col = p.get('color', '#d7191c')
        rects.append(f'<rect x="{x0}" y="{y0}" width="{x1-x0}" height="{y1-y0}" '
                     f'fill="none" stroke="{col}" stroke-width="2.2" rx="2"/>')
        ly = y0 - 3 if y0 - 3 >= 12 else y1 + 13
        rects.append(
            f'<text x="{x0}" y="{ly}" fill="{col}" font-size="12.5" font-weight="700" '
            f'font-family="Microsoft YaHei,system-ui,sans-serif" '
            f'style="paint-order:stroke;stroke:#fff;stroke-width:3px;stroke-linejoin:round">'
            f"{p.get('id','')} {p.get('name','')}</text>")
    rows = ''.join(
        f'<tr><td><span class="dot" style="background:{p.get("color","#d7191c")}"></span>'
        f'<b>{p.get("id","")}</b> {p.get("name","")}</td>'
        f'<td class="mono">({p["box"][0]},{p["box"][1]})–({p["box"][2]},{p["box"][3]})</td>'
        f'<td class="mono">{p["box"][2]-p["box"][0]}×{p["box"][3]-p["box"][1]}</td>'
        f'<td>{p.get("note","")}</td></tr>'
        for p in spec['parts'])
    extra = ''.join(f'<h2>{s.get("heading","")}</h2>{s.get("html","")}'
                    for s in spec.get('sections', []))
    overlap_note = ('<div class="note">各框允许交叠——笔画在拓本上互相穿插，'
                    '交叠区是真实重叠，不是标错。</div>') if spec.get('allow_overlap') else ''

    html = f"""<!doctype html>
<html lang="zh-Hans"><head><meta charset="utf-8">
<title>{spec.get('title','部件标注')}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
 :root{{--ink:#1b1b1b;--dim:#666;--line:#e3ded5;--bg:#faf9f6;}}
 *{{box-sizing:border-box}}
 body{{margin:0;padding:26px 20px 60px;background:var(--bg);color:var(--ink);
      font:15px/1.75 "Microsoft YaHei",system-ui,-apple-system,sans-serif}}
 h1{{font-size:22px;margin:0 0 6px}}
 .sub{{color:var(--dim);font-size:13px;margin-bottom:16px}}
 h2{{font-size:17px;margin:28px 0 10px;border-left:6px solid #2f5d50;padding-left:10px}}
 .wrap{{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start}}
 .stage{{position:relative;width:min(420px,92vw);background:#fff;border:1px solid var(--line);
         border-radius:8px;padding:6px}}
 .stage img{{width:100%;display:block}}
 .overlay{{position:absolute;inset:6px;width:calc(100% - 12px);height:auto}}
 table{{border-collapse:collapse;width:100%;font-size:13px;background:#fff;margin-top:8px}}
 th,td{{border:1px solid var(--line);padding:6px 9px;text-align:left;vertical-align:top}}
 th{{background:#eef3f1}}
 .mono{{font-family:Consolas,monospace;font-size:12px;white-space:nowrap}}
 .dot{{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}}
 .note{{background:#fff8e6;border:1px solid #f0dfae;border-radius:6px;padding:9px 14px;
        font-size:13px;color:#6b5a20;margin:14px 0}}
 .warn{{background:#fdf3f3;border-left:4px solid #c0392b;padding:10px 14px;font-size:13.5px;margin-top:22px}}
 code{{background:#eef2f0;padding:1px 4px;border-radius:3px;font-size:12.5px}}
</style></head><body>
<h1>{spec.get('title','部件标注')}</h1>
<div class="sub">{spec.get('subtitle','')}</div>
<div class="wrap">
  <div class="stage"><img src="{data_uri(img_path)}" alt="{spec.get('title','')}">
    <svg class="overlay" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid meet">{''.join(rects)}</svg>
  </div>
</div>
{overlap_note}
<h2>部件明细</h2>
<table><tr><th>部件</th><th>像素 box</th><th>尺寸</th><th>说明</th></tr>{rows}</table>
{extra}
<div class="warn">本页判读均为<b>线索而非结论</b>：构件归属来自 obi-data-api 构件库与簇 A 算法服务，
传世字书来自汉典 zdic.net，文献论述来自甲骨学语料检索——来源都可能出错；
「未释／未给今字」只说明该来源未覆盖，<b>不构成否定</b>。定论须核对原拓与权威考释。</div>
</body></html>"""
    with open(out_html, 'w', encoding='utf-8') as f:
        f.write(html)
    return out_html


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    img, spec_path = sys.argv[1], sys.argv[2]
    outdir = os.path.dirname(os.path.abspath(img))
    if '-o' in sys.argv:
        outdir = sys.argv[sys.argv.index('-o') + 1]
    os.makedirs(outdir, exist_ok=True)
    with open(spec_path, encoding='utf-8') as f:
        spec = json.load(f)
    stem = os.path.splitext(os.path.basename(img))[0]
    png = draw_boxes(img, spec['parts'], os.path.join(outdir, f'{stem}_boxes.png'))
    html = build_html(spec, img, os.path.join(outdir, f'{stem}_parts.html'))
    print('出图:', png)
    print('出页:', html)


if __name__ == '__main__':
    main()
