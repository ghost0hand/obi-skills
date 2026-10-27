# -*- coding: utf-8 -*-
"""甲骨单字「部件框」几何分析（零依赖 PIL）。

用法：
    python analyze_glyph.py <图片路径>

输出（stdout + 同名 .analysis.txt）：
  1. 连通块清单（大小 / 像素框 / 中心）
  2. 每个块的逐行跨度（每 6px）——用来判断一个块里到底包含哪几个部件
  3. 空白行区间——**有空白行才可以用横切线切分部件**
  4. 逐列墨迹范围——用来找「长竖」这类硬边界

为什么要自己算：算法返回的 `code -> Uxxxxx` 是**偏旁拆解**，只给「有哪些构件」，
既不给方位、也不给 box；`/api/detection/*` 又是**整片**检测，对单字图属超范围使用。
所以部件框只能从像素几何自己推。
"""
import sys
import os

try:
    from PIL import Image
except ImportError:
    sys.exit("需要 PIL：pip install pillow")

TH = 128          # 二值化阈值
ROW_STEP = 6      # 逐行跨度的打印步长
MIN_BLOCK = 4     # 小于此像素数的连通块忽略


def load_ink(path):
    im = Image.open(path).convert('L')
    W, H = im.size
    px = im.load()
    ink = [[1 if px[x, y] < TH else 0 for x in range(W)] for y in range(H)]
    return ink, W, H


def connected_blocks(ink, W, H):
    lab = [[0] * W for _ in range(H)]
    blocks, cur = [], 0
    for y0 in range(H):
        for x0 in range(W):
            if ink[y0][x0] and lab[y0][x0] == 0:
                cur += 1
                stack = [(x0, y0)]
                lab[y0][x0] = cur
                pts = []
                while stack:
                    x, y = stack.pop()
                    pts.append((x, y))
                    for dy in (-1, 0, 1):
                        for dx in (-1, 0, 1):
                            nx, ny = x + dx, y + dy
                            if 0 <= nx < W and 0 <= ny < H and ink[ny][nx] and lab[ny][nx] == 0:
                                lab[ny][nx] = cur
                                stack.append((nx, ny))
                xs = [p[0] for p in pts]
                ys = [p[1] for p in pts]
                blocks.append(dict(id=cur, n=len(pts), x0=min(xs), x1=max(xs),
                                   y0=min(ys), y1=max(ys), pts=pts))
    blocks.sort(key=lambda b: -b['n'])
    return blocks


def runs_of(seq):
    """把升序整数序列切成连续区间。"""
    out = []
    if not seq:
        return out
    s = prev = seq[0]
    for v in seq[1:]:
        if v == prev + 1:
            prev = v
        else:
            out.append((s, prev))
            s = prev = v
    out.append((s, prev))
    return out


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    path = sys.argv[1]
    ink, W, H = load_ink(path)
    lines = []
    P = lambda *a: (print(*a), lines.append(' '.join(str(x) for x in a)))

    allx = [x for y in range(H) for x in range(W) if ink[y][x]]
    ally = [y for x in range(W) for y in range(H) if ink[y][x]]
    P(f'# 图像 {W}x{H}  墨迹 {sum(sum(r) for r in ink)}px')
    if not allx:
        P('！（全白，无墨迹）')
        return
    P(f'# 全局墨迹框 ({min(allx)},{min(ally)})-({max(allx)},{max(ally)})')

    blocks = connected_blocks(ink, W, H)
    blocks = [b for b in blocks if b['n'] >= MIN_BLOCK]
    P(f'\n## 1. 连通块（>= {MIN_BLOCK}px）：{len(blocks)} 个')
    P('  id      n   box                    尺寸      中心')
    for b in blocks:
        P(f"  #{b['id']:<4} {b['n']:>6}  ({b['x0']},{b['y0']})-({b['x1']},{b['y1']})  "
          f"{b['x1']-b['x0']+1:>3}x{b['y1']-b['y0']+1:<3}  "
          f"({(b['x0']+b['x1'])//2},{(b['y0']+b['y1'])//2})")

    P('\n## 2. 每个连通块的逐行跨度（判断块内含有哪几个部件）')
    for b in blocks:
        if b['n'] < 20:
            continue
        P(f"\n### 块 #{b['id']}  n={b['n']}  box=({b['x0']},{b['y0']})-({b['x1']},{b['y1']})")
        rows = {}
        for (x, y) in b['pts']:
            rows.setdefault(y, []).append(x)
        for y in sorted(rows):
            if y % ROW_STEP:
                continue
            P(f"   y={y:3d}: " + '  '.join(f'{a}-{b_}' for a, b_ in runs_of(sorted(rows[y]))))

    P('\n## 3. 空白行区间（**只有空白行才能当横切边界**）')
    blank, found = None, 0
    for y in range(H):
        if sum(ink[y]) == 0:
            if blank is None:
                blank = y
        else:
            if blank is not None and y - blank >= 3:
                P(f'   空白 y={blank}..{y-1}  厚 {y-blank}')
                found += 1
            blank = None
    if blank is not None:
        P(f'   空白 y={blank}..{H-1}')
    if not found:
        P('   （无空白行 —— 墨迹全连通，**不能**用横切线切分部件，必须沿笔画走向划界）')

    P('\n## 4. 逐列墨迹范围（找「长竖」等硬边界；每 5px 一列）')
    for x in range(W):
        col = [y for y in range(H) if ink[y][x]]
        if col and x % 5 == 0:
            P(f'   x={x:3d}: y {min(col)}-{max(col)}  n={len(col)}')

    out = os.path.splitext(path)[0] + '.analysis.txt'
    with open(out, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines))
    print(f'\n→ 已写出 {out}')


if __name__ == '__main__':
    main()
