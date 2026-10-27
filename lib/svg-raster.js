/**
 * 零依赖 SVG → PNG 栅格化器（专为 zdic 字形 SVG 设计，但按通用子集实现）。
 *
 * 为什么需要它：OBI 算法服务是 PIL，只认位图；zdic 只提供 SVG（实测服务端对 SVG 返回
 * 500 `cannot identify image file`）。故必须本地栅格化后才能把 zdic 字形喂进 OBI。
 *
 * 实测语法覆盖面（采样 11 个字形，覆盖 甲骨文/金文/楚系简帛/说文小篆/秦系简牍/隶书/
 * 传抄古文/楷书/康熙/宋体 十类）：
 *   元素：仅 `svg` `g` `path`（无 rect/circle/use）
 *   属性：无 `transform`；`viewBox` 恒为 `0 0 400 400`
 *   路径命令：`m c l h v z s`（全相对）；另有隶书样本**无 fill 属性**（须按默认黑处理）
 *   颜色：近黑 `#01xxxx` 系与近白 `#fb/fa/fc` 系两种
 * 为实现稳健，本模块额外支持绝对命令与 `q t`；`a`（圆弧）在样本中未出现，
 * 真遇到会退化处理并记入 `warnings`。
 *
 * 渲染契约（用户确认）：**黑字白底**。按文档顺序逐路径绘制（zdic 的 SVG 是
 * 先画近白「挖空」笔画、再画黑色字形本体，顺序有意义），画布初始为白。
 */

import { deflateSync } from 'node:zlib'

// ---------------------------------------------------------------------------
// CRC32 / PNG 编码
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buffer) {
  let crc = -1
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ -1) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeAndData = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData), 0)
  return Buffer.concat([length, typeAndData, crc])
}

/** 8 位灰度像素缓冲 → PNG（color type 0）。 */
export function encodePngGray(gray, width, height) {
  const stride = width + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0 // filter: None
    gray.copy(raw, y * stride + 1, y * width, y * width + width)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 0 // color type: grayscale
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------------------------------------------------------------------------
// 路径解析
// ---------------------------------------------------------------------------

/** `d` 字符串 → [{ number | cmd }] 记号流。 */
function tokenizePath(d) {
  const tokens = []
  const re = /([MmLlHhVvCcSsQqTtAaZz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g
  let m
  while ((m = re.exec(d)) !== null) {
    if (m[1]) tokens.push({ cmd: m[1] })
    else tokens.push({ num: Number.parseFloat(m[2]) })
  }
  return tokens
}

const ARITY = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }

/**
 * `d` → 子路径多边形列表（每项为 {x,y} 点数组，已展平贝塞尔）。
 * `tolerance` 为展平容差（viewBox 单位）。
 */
export function pathToPolygons(d, tolerance = 0.35) {
  const tokens = tokenizePath(d)
  const polygons = []
  let current = null
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  let lastCtrl = null // 用于 S/s、T/t 的隐式控制点
  let lastCmd = ''
  let i = 0

  const startSubpath = () => { current = [{ x: cx, y: cy }]; polygons.push(current) }
  const push = (x, y) => { if (!current) startSubpath(); current.push({ x, y }) }

  /** 三次贝塞尔展平（按控制多边形长度定段数）。 */
  const cubic = (x0, y0, x1, y1, x2, y2, x3, y3) => {
    const approx = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2)
    const steps = Math.min(96, Math.max(3, Math.ceil(approx / Math.max(0.4, tolerance * 6))))
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps
      const u = 1 - t
      const x = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3
      const y = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3
      push(x, y)
    }
  }

  const quad = (x0, y0, x1, y1, x2, y2) => {
    // 二次 → 三次
    cubic(x0, y0, x0 + (2 / 3) * (x1 - x0), y0 + (2 / 3) * (y1 - y0), x2 + (2 / 3) * (x1 - x2), y2 + (2 / 3) * (y1 - y2), x2, y2)
  }

  const warnings = new Set()

  while (i < tokens.length) {
    let cmd = lastCmd
    if (tokens[i].cmd) {
      cmd = tokens[i].cmd
      i += 1
      if (cmd === 'Z' || cmd === 'z') {
        if (current && current.length) { current.push({ x: sx, y: sy }); cx = sx; cy = sy }
        lastCtrl = null
        lastCmd = cmd
        continue
      }
    } else if (!lastCmd) {
      i += 1 // 前导数字，忽略
      continue
    }
    const lower = cmd.toLowerCase()
    const relative = cmd === lower
    const arity = ARITY[lower]
    if (arity === undefined || i + arity > tokens.length) break

    const a = []
    for (let k = 0; k < arity; k += 1) {
      if (tokens[i + k]?.num === undefined) { i = tokens.length; break }
      a.push(tokens[i + k].num)
    }
    i += arity

    const ax = (v) => (relative ? cx + v : v)
    const ay = (v) => (relative ? cy + v : v)

    switch (lower) {
      case 'm': {
        const x = ax(a[0]); const y = ay(a[1])
        cx = x; cy = y; sx = x; sy = y
        startSubpath()
        lastCtrl = null
        lastCmd = relative ? 'l' : 'L' // 后续隐式 lineto
        continue
      }
      case 'l': {
        const x = ax(a[0]); const y = ay(a[1])
        push(x, y); cx = x; cy = y; lastCtrl = null
        break
      }
      case 'h': {
        const x = ax(a[0])
        push(x, cy); cx = x; lastCtrl = null
        break
      }
      case 'v': {
        const y = ay(a[0])
        push(cx, y); cy = y; lastCtrl = null
        break
      }
      case 'c': {
        const x1 = ax(a[0]); const y1 = ay(a[1]); const x2 = ax(a[2]); const y2 = ay(a[3]); const x = ax(a[4]); const y = ay(a[5])
        cubic(cx, cy, x1, y1, x2, y2, x, y)
        lastCtrl = { x: x2, y: y2 }; cx = x; cy = y
        break
      }
      case 's': {
        const x2 = ax(a[0]); const y2 = ay(a[1]); const x = ax(a[2]); const y = ay(a[3])
        const x1 = lastCtrl ? 2 * cx - lastCtrl.x : cx
        const y1 = lastCtrl ? 2 * cy - lastCtrl.y : cy
        cubic(cx, cy, x1, y1, x2, y2, x, y)
        lastCtrl = { x: x2, y: y2 }; cx = x; cy = y
        break
      }
      case 'q': {
        const x1 = ax(a[0]); const y1 = ay(a[1]); const x = ax(a[2]); const y = ay(a[3])
        quad(cx, cy, x1, y1, x, y)
        lastCtrl = { x: x1, y: y1 }; cx = x; cy = y
        break
      }
      case 't': {
        const x = ax(a[0]); const y = ay(a[1])
        const x1 = lastCtrl ? 2 * cx - lastCtrl.x : cx
        const y1 = lastCtrl ? 2 * cy - lastCtrl.y : cy
        quad(cx, cy, x1, y1, x, y)
        lastCtrl = { x: x1, y: y1 }; cx = x; cy = y
        break
      }
      case 'a': {
        // 样本中未出现；退化：直线到终点并告警（不静默失真）
        const x = ax(a[5]); const y = ay(a[6])
        warnings.add('路径含圆弧命令 a/A（zdic 字形样本中未出现过），已退化为直线，渲染可能失真')
        push(x, y); cx = x; cy = y; lastCtrl = null
        break
      }
      default:
        break
    }
    lastCmd = cmd
  }

  return { polygons, warnings: [...warnings] }
}

// ---------------------------------------------------------------------------
// 扫描线填充（nonzero 环绕规则）
// ---------------------------------------------------------------------------

/**
 * 多边形列表 → 边缘表 `[x0, y0, x1, y1, dir]`（只保留非水平边）。
 * `dir` 是**原始方向**的符号——nonzero 规则靠它区分外轮廓与内孔，
 * 丢了方向就会把洞填实（务必保留）。
 */
function buildEdges(polygons) {
  const edges = []
  for (const poly of polygons) {
    if (poly.length < 2) continue
    for (let i = 0; i < poly.length; i += 1) {
      const p = poly[i]
      const q = poly[(i + 1) % poly.length]
      if (p.y === q.y) continue
      const dir = q.y > p.y ? 1 : -1
      edges.push(p.y < q.y ? [p.x, p.y, q.x, q.y, dir] : [q.x, q.y, p.x, p.y, dir])
    }
  }
  return edges
}

/**
 * 把一组边缘按 nonzero 规则填到 8 位灰度画布上（值 0 = 黑，255 = 白）。
 * `shade` 为 0..255 的填充灰度。
 */
function fillEdgesNonzero(gray, width, height, edges, shade) {
  const xs = []
  const dirs = []
  for (let y = 0; y < height; y += 1) {
    const yc = y + 0.5
    xs.length = 0
    dirs.length = 0
    for (let e = 0; e < edges.length; e += 1) {
      const edge = edges[e]
      const y0 = edge[1]
      const y1 = edge[3]
      if (yc < y0 || yc >= y1) continue
      const t = (yc - y0) / (y1 - y0)
      xs.push(edge[0] + t * (edge[2] - edge[0]))
      dirs.push(edge[4])
    }
    if (!xs.length) continue
    // 按 x 排序（同时带着方向）
    const order = xs.map((_, k) => k).sort((p, q) => xs[p] - xs[q])
    let winding = 0
    let spanStart = 0
    for (let k = 0; k < order.length; k += 1) {
      const idx = order[k]
      const wasInside = winding !== 0
      winding += dirs[idx]
      const isInside = winding !== 0
      if (!wasInside && isInside) {
        spanStart = xs[idx]
      } else if (wasInside && !isInside) {
        // 填充 [spanStart, xs[idx]]
        let sx = Math.max(0, Math.ceil(spanStart - 0.5))
        let ex = Math.min(width - 1, Math.floor(xs[idx] - 0.5))
        if (ex < sx) { // 亚像素跨度：至少染一像素，保细笔画
          sx = Math.max(0, Math.min(width - 1, Math.round(spanStart)))
          ex = sx
        }
        const rowOffset = y * width
        for (let x = sx; x <= ex; x += 1) gray[rowOffset + x] = shade
      }
    }
  }
}

// ---------------------------------------------------------------------------
// SVG 解析 + 渲染
// ---------------------------------------------------------------------------

/** `#rrggbb` / `#rgb` / `none` → 灰度 0..255；无法解析返回 null。 */
function parseFillColor(value) {
  if (!value) return null
  const v = String(value).trim().toLowerCase()
  if (v === 'none' || v === 'transparent') return null
  let hex = null
  if (/^#[0-9a-f]{6}$/.test(v)) hex = v.slice(1)
  else if (/^#[0-9a-f]{3}$/.test(v)) hex = v.slice(1).split('').map((c) => c + c).join('')
  else if (/^black$/.test(v)) hex = '000000'
  else if (/^white$/.test(v)) hex = 'ffffff'
  if (!hex) return 128
  const r = Number.parseInt(hex.slice(0, 2), 16)
  const g = Number.parseInt(hex.slice(2, 4), 16)
  const b = Number.parseInt(hex.slice(4, 6), 16)
  return Math.round(0.299 * r + 0.587 * g + 0.114 * b)
}

/**
 * 栅格化 SVG。
 * @param {string} svg SVG 文本
 * @param {{ size?: number, supersample?: number, opaque?: boolean }} [options]
 *   size: 输出边长（默认 256）；supersample: 超采样倍数（默认 3，用于抗锯齿）；
 *   opaque: true 时阈值化为纯黑白（默认 false，保留灰阶抗锯齿）
 * @returns {{ png: Buffer, width: number, height: number, warnings: string[], stats: object }}
 */
export function rasterizeSvg(svg, options = {}) {
  const size = options.size ?? 256
  const ss = Math.max(1, Math.min(4, options.supersample ?? 3))
  const warnings = []

  if (/transform=/.test(svg)) warnings.push('SVG 含 transform，本实现不解析变换，渲染可能失真')
  if (/<(rect|circle|ellipse|line|polygon|polyline|use|text|image)\b/i.test(svg)) {
    warnings.push('SVG 含 path 以外的图形元素，本实现只渲染 <path>')
  }

  const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1]
  let vbX = 0
  let vbY = 0
  let vbW = 400
  let vbH = 400
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number)
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) [vbX, vbY, vbW, vbH] = parts
  } else {
    warnings.push('SVG 无 viewBox，按 400×400 处理')
  }

  // 渲染尺寸（超采样）
  const renderSize = size * ss
  const scale = renderSize / Math.max(vbW, vbH)
  const offX = -vbX * scale
  const offY = -vbY * scale

  // 画布：白底
  let canvas = Buffer.alloc(renderSize * renderSize, 255)

  // 遍历 <path>：文档顺序 + 继承 <g fill>
  let count = 0
  let segEdges = 0
  const tagRe = /<(\/?)(g|path)\b([^>]*?)(\/?)>/g
  const groupFills = []
  let m
  while ((m = tagRe.exec(svg)) !== null) {
    const closing = m[1] === '/'
    const tag = m[2]
    const attrs = m[3]
    const selfClosing = m[4] === '/'
    if (tag === 'g') {
      if (closing) groupFills.pop()
      else {
        groupFills.push(/fill="([^"]*)"/.exec(attrs)?.[1] ?? null)
        if (selfClosing) groupFills.pop()
      }
      continue
    }
    // path
    const d = /\sd="([^"]*)"/.exec(attrs)?.[1] ?? /^d="([^"]*)"/.exec(attrs)?.[1]
    if (!d) continue
    const ownFill = /fill="([^"]*)"/.exec(attrs)?.[1] ?? null
    const inherited = [...groupFills].reverse().find((f) => f !== null) ?? null
    // 无 fill（隶书样本如此）→ 默认黑
    let shade = parseFillColor(ownFill ?? inherited ?? '#000000')
    if (shade === null) continue // fill="none"

    const { polygons, warnings: pw } = pathToPolygons(d, Math.max(0.2, 400 / renderSize * 0.3))
    for (const w of pw) if (!warnings.includes(w)) warnings.push(w)
    const edges = buildEdges(polygons)
    if (!edges.length) continue
    // 应用 viewBox → 渲染坐标变换（保留方向位）
    const scaled = edges.map(([x0, y0, x1, y1, dir]) => [x0 * scale + offX, y0 * scale + offY, x1 * scale + offX, y1 * scale + offY, dir])
    // 近白/近黑直接二值化：字形 SVG 只用两种色，量化后更接近摹本笔触
    const binarized = shade > 200 ? 255 : 0
    fillEdgesNonzero(canvas, renderSize, renderSize, scaled, binarized)
    count += 1
    segEdges += scaled.length
  }

  // 超采样降采样
  let out = canvas
  if (ss > 1) {
    out = Buffer.alloc(size * size, 255)
    const inv = 1 / (ss * ss)
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        let sum = 0
        for (let dy = 0; dy < ss; dy += 1) {
          const row = (y * ss + dy) * renderSize + x * ss
          for (let dx = 0; dx < ss; dx += 1) sum += canvas[row + dx]
        }
        out[y * size + x] = Math.round(sum * inv)
      }
    }
  }

  if (options.opaque) {
    const binary = Buffer.alloc(size * size)
    for (let k = 0; k < out.length; k += 1) binary[k] = out[k] < 128 ? 0 : 255
    out = binary
  }

  return {
    png: encodePngGray(out, size, size),
    width: size,
    height: size,
    warnings,
    stats: { paths: count, edges: segEdges, viewBox: [vbX, vbY, vbW, vbH], supersample: ss },
  }
}

/** 便捷：SVG 文本 → data URL（可直接喂 OBI 算法服务）。 */
export function svgToPngDataUrl(svg, options = {}) {
  const { png } = rasterizeSvg(svg, options)
  return `data:image/png;base64,${png.toString('base64')}`
}
