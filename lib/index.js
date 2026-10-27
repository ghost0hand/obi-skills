/**
 * dsh-plugin-obi-toolchain — 甲骨文（Oracle Bone Script）研究工具链 DSH 插件
 *
 * ## 这是一个「空间集合」，内含两个**互不相同的簇**
 *
 *   **簇 A** `obi_*`  —— 甲骨文**算法服务**簇（模型推理 + 语料检索）
 *   **簇 B** `zdic_*` —— 汉典 **zdic.net 站点**簇（第三方字典网站抓取与栅格化）
 *   另有 `crosscheck_zdic_obi` 为**跨簇桥接**，不属于任一簇。
 *
 * 两簇**来源不同、可靠性来源不同、失败模式不同**，必须分别评估、不得互相代替。
 * 它们同处一个插件空间的唯一理由是**可以互相调用取信息**：
 *   * 簇 B 出「今字→甲骨文合集号」→ 喂簇 A 的 `obi_interpretation` 取辞例；
 *   * 簇 B 出字形 SVG → 栅格化成 PNG → 喂簇 A 的 `obi_recognize` / `obi_compare` 做识别或比对。
 * 桥接工具只做**搬运与并列**，不产生结论。
 *
 * ## 怀疑原则（对所有来源一律适用）
 *
 * 任何来源（算法、著录释文、字典网站、学术论文）都可能出错，**单一来源不定论**。
 * 短版提示 {@link DOUBT} 会注入到每一个工具的 description；完整版见 `./epistemics.js`
 * 的 {@link DOCTRINE}，并同步写在两份技能正文里。三处内容须保持一致。
 *
 * ## 原有契约（簇 A）
 *
 * 服务契约以 `obi-agent-toolchain/SKILL.md` 的实测记录为准，要点：
 *   * `image_base64` 必须是 data URL（裸 base64 → 400）；
 *   * `image_path` 只接受**服务端图片资源目录下的哈希名**，不接受客户端本地路径；
 *   * 比对类接口两张图**必须同一种入参形式**（本插件自动统一）；
 *   * `GET {baseUrl}/images/{哈希名}` 取回原始图片字节，未物化的名字返回 404。
 *
 * 只依赖 Node 内置模块 + DSH 自身的 `@deepseek-ai/schemastery` 与
 * `@deepseek-ai/dsh-tools`（作为 peerDependencies，由 profile 提供）。
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { AsyncLocalStorage } from 'node:async_hooks'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'

import { CLUSTER, DOUBT, DOCTRINE } from './epistemics.js'
import { registerZdicTools } from './zdic-tools.js'

// ---------------------------------------------------------------------------
// 插件元数据
// ---------------------------------------------------------------------------

/** Cordis 插件名（非包名，仅用于日志与识别）。 */
export const name = 'obi-toolchain'

/** 需要 `ctx.tools` 与 `ctx.skills` 两个服务；缺失则本插件不会启动。 */
export const inject = ['tools', 'skills']

export { CLUSTER, DOUBT, DOCTRINE }

/** 默认算法服务根地址（部署环境不同时用 config.baseUrl 覆盖）。 */
const DEFAULT_BASE_URL = 'https://obi-gateway.example.com/obi'

/** 插件自带的技能目录：<plugin>/skills/<name>。 */
const HERE = dirname(fileURLToPath(import.meta.url))
const BUNDLED_SKILL_DIR = resolve(HERE, '..', 'skills', 'obi-agent-toolchain')
const BUNDLED_ZDIC_SKILL_DIR = resolve(HERE, '..', 'skills', 'zdic-toolchain')

/** 算法返回的图片哈希名：约 16–48 位小写字母 + 图片扩展名。 */
const HASH_NAME_RE = /^[a-z]{16,48}\.(?:jpg|jpeg|png|webp|bmp|gif)$/i

/**
 * 文献图静态 CDN（腾讯甲骨文项目，`jgw`＝甲骨文）。
 *
 * 算法服务的 `GET /images/{哈希名}` 只服务**服务自身生成**的图片（字库渲染图、检测切图）；
 * 文献语料图（105 本着录、143 万字库）的字节在这个静态 CDN 上，路径为
 * `{CDN_BASE}/{4位分桶}/{哈希名}`，分桶规则 = `sha256(文件名) % CDN_FOLDERS`，桶名补零到 4 位。
 *
 * 规则经两点交叉验证：
 *   sha256("xnxspwvmoftvvtwbwmqbovofpuxa.jpg") % 100 + 1 -> 0061
 *   sha256("bsemzzdnjegpqujoxdvxowsobsuc.jpg") % 100 + 1 -> 0076
 *
 * 注意：只对**纯哈希名**成立；数据集 asset 路径（如 `1-诂林1182-cff266uh7y.png`）不适用。
 */
const CDN_BASE = 'https://aigc-static.jgw.qq.com'
const CDN_FOLDERS = 100

/** 哈希名 → 文献图 CDN URL。 */
function cdnUrl(hashName) {
  const name = String(hashName).replace(/^\/+/, '')
  const digest = createHash('sha256').update(name, 'utf8').digest('hex')
  const index = Number(BigInt(`0x${digest}`) % BigInt(CDN_FOLDERS))
  return `${CDN_BASE}/${String(index + 1).padStart(4, '0')}/${name}`
}

/** 扩展名 → MIME。 */
const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
}

/** 插件配置 schema（全部给默认值，profile 里可只写需要覆盖的字段）。 */
export const Config = z.object({
  /** 算法服务根地址（簇 A）。 */
  baseUrl: z.string().default(DEFAULT_BASE_URL),
  /** 单次 HTTP 超时（毫秒）。 */
  timeoutMs: z.number().default(120000),
  /** 工具返回给模型的文本上限（字符），超出截断并附提示。 */
  maxResultChars: z.number().default(12000),
  /** `obi_get_image` / `zdic_glyph_image` 的落盘目录；留空则用 <os tmp>/dsh-obi-images。 */
  imageDir: z.string().default(''),
  /** 哈希名作为图片入参时的方式：'path'（交服务端取，默认）或 'data'（先下载再上传）。 */
  hashNameMode: z.string().default('path'),
  /** 是否注册**簇 A** `obi_*` 工具（甲骨文算法服务）。 */
  registerTools: z.boolean().default(true),
  /** 是否注册 `obi-agent-toolchain` 技能（簇 A 的方法论与契约）。 */
  registerSkill: z.boolean().default(true),
  /** 技能目录覆盖（默认用插件自带的 skills/obi-agent-toolchain）。 */
  skillDir: z.string().default(''),

  // ── 簇 B：汉典 zdic.net 站点簇（与簇 A **不是一回事**，可独立开关）──────────
  /** 是否注册**簇 B** `zdic_*` 工具（汉典站点抓取与字形栅格化）。 */
  registerZdicTools: z.boolean().default(true),
  /** 是否注册 `zdic-toolchain` 技能（簇 B 的站点结构、解析契约与合规须知）。 */
  registerZdicSkill: z.boolean().default(true),
  /** 簇 B 技能目录覆盖。 */
  zdicSkillDir: z.string().default(''),
  /** 是否注册跨簇桥接工具 `crosscheck_zdic_obi`（需两簇同时开启才有意义）。 */
  registerBridgeTools: z.boolean().default(true),
  /** 簇 B 抓取参数：最小请求间隔（毫秒，串行）。 */
  zdicMinIntervalMs: z.number().default(350),
  /** 簇 B 抓取参数：单个请求的重试次数（该站首个 TLS 连接常被 RST，必须重试）。 */
  zdicRetries: z.number().default(4),
  /** 簇 B 抓取参数：单次请求超时（毫秒）。 */
  zdicTimeoutMs: z.number().default(30000),
  /** 簇 B 抓取参数：磁盘缓存目录；留空则用 <os tmp>/dsh-zdic-cache。 */
  zdicCacheDir: z.string().default(''),
  /** 簇 B 抓取参数：缓存有效期（毫秒），默认 7 天。 */
  zdicCacheTtlMs: z.number().default(7 * 24 * 3600 * 1000),
  /** 簇 B 抓取参数：离线模式（只用缓存，不发请求）。 */
  zdicOffline: z.boolean().default(false),

  /** 诊断日志文件；留空不写。用于确认插件是否真的加载成功。 */
  logFile: z.string().default(''),
})

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

/** 第 5 个要点之后追加：当前工具执行的取消信号（AsyncLocalStorage 跨 await 传播）。 */
const executionSignal = new AsyncLocalStorage()

/** 取当前工具执行的取消信号（无则 undefined）。 */
function currentSignal() {
  return executionSignal.getStore()
}

/** 追加一行诊断日志（config.logFile 为空时静默）。 */
async function log(config, message) {
  if (!config.logFile) return
  try {
    await mkdir(dirname(config.logFile), { recursive: true })
    await appendFile(config.logFile, `[${new Date().toISOString()}] ${message}\n`, 'utf8')
  } catch {
    /* 诊断日志失败不得影响插件 */
  }
}

/** 去掉算法返回文本中的 <tag_x>…</tag_x> 外壳，保留值。 */
function stripTags(text) {
  return String(text ?? '').replace(/<tag_[a-z_]+>(.*?)<\/tag_[a-z_]+>/gs, '$1')
}

/** 从文本中抽出所有图片哈希名（`<tag_*_hash_name>` 等的值）。 */
function hashNames(text) {
  const out = []
  for (const match of String(text ?? '').matchAll(/<tag_[a-z_]+>([^<]+)<\/tag_[a-z_]+>/g)) {
    const value = match[1].trim()
    if (HASH_NAME_RE.test(value) && !out.includes(value)) out.push(value)
  }
  return out
}

/** 按魔数猜 MIME，失败时退回扩展名。 */
function sniffMime(buffer, fallbackExt = '') {
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.length > 6 && buffer.subarray(0, 3).toString('latin1') === 'GIF') return 'image/gif'
  if (buffer.length > 12 && buffer.subarray(0, 4).toString('latin1') === 'RIFF') return 'image/webp'
  return MIME_BY_EXT[String(fallbackExt).toLowerCase()] ?? 'image/png'
}

/** 截断过长的模型可见文本。 */
function clip(text, config) {
  const limit = Number.isFinite(config.maxResultChars) && config.maxResultChars > 0 ? config.maxResultChars : 12000
  return text.length <= limit ? text : `${text.slice(0, limit)}\n…（已截断，原文 ${text.length} 字符；缩小 top_k 或改用 obi_get_image 取图）`
}

/** 每个工具统一的输出契约：一段紧凑文本（DSH 值 schema DSL 用「属性级 required」）。 */
function textOutput() {
  return {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', required: true },
      },
    },
    render: (_args, value) => [{ type: 'text', text: value.text }],
  }
}

// ---------------------------------------------------------------------------
// 图片入参归一化（与 SKILL.md / obi_tools.py 的约定一致）
// ---------------------------------------------------------------------------

/**
 * 取回哈希名对应的图片。
 *
 * 先试服务端资源目录 `GET {baseUrl}/images/{哈希名}`（服务自身生成的图片）；
 * 404 时**自动回退**到文献图静态 CDN（见 `cdnUrl`）。返回 `{ buffer, url }`，
 * `url` 为实际命中的来源，供日志与工具输出展示。
 */
async function fetchHashImage(config, hashName) {
  const name = String(hashName).replace(/^\/+/, '')
  const direct = `${config.baseUrl.replace(/\/+$/, '')}/images/${name}`
  const mirrored = cdnUrl(name)
  const timeout = AbortSignal.timeout(config.timeoutMs)
  const signal = currentSignal()
  const grab = async (url) => {
    const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    if (!res.ok) return null
    return Buffer.from(await res.arrayBuffer())
  }
  const fromDirect = await grab(direct)
  if (fromDirect) return { buffer: fromDirect, url: direct }
  const fromCdn = await grab(mirrored)
  if (fromCdn) return { buffer: fromCdn, url: mirrored }
  throw new Error(
    `图片不可取：GET /images/${name} 与文献 CDN ${mirrored} 均失败。` +
    '该哈希名既未物化、也不在文献 CDN 上（数据集 asset 路径不适用本规则）。',
  )
}

/** 任意图片输入 → data URL。 */
async function toDataUrl(config, input) {
  const raw = String(input).trim()
  if (raw.startsWith('data:')) return raw
  if (/^https?:\/\//i.test(raw)) {
    const timeout = AbortSignal.timeout(config.timeoutMs)
    const signal = currentSignal()
    const res = await fetch(raw, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    if (!res.ok) throw new Error(`下载图片失败：${raw} -> ${res.status}`)
    const buffer = Buffer.from(await res.arrayBuffer())
    return `data:${sniffMime(buffer, extname(new URL(raw).pathname))};base64,${buffer.toString('base64')}`
  }
  if (existsSync(raw)) {
    const buffer = await readFile(raw)
    return `data:${sniffMime(buffer, extname(raw))};base64,${buffer.toString('base64')}`
  }
  if (HASH_NAME_RE.test(raw)) {
    const { buffer } = await fetchHashImage(config, raw)
    return `data:${sniffMime(buffer)};base64,${buffer.toString('base64')}`
  }
  if (raw.length > 64) return `data:image/png;base64,${raw}`
  throw new Error(`无法识别的图片输入：${raw.slice(0, 80)}（支持本地路径 / http(s) URL / 哈希名 / data URL / 裸 base64）`)
}

/**
 * 单个图片入参 → `{image_base64|image_url|image_path: …}`。
 * 返回的 `kind` 用于比对接口判断两张图是否同形式。
 */
async function imageField(config, input, field = 'image') {
  const raw = String(input).trim()
  if (raw.startsWith('data:')) return { kind: 'base64', payload: { [`${field}_base64`]: raw } }
  if (/^https?:\/\//i.test(raw)) return { kind: 'url', payload: { [`${field}_url`]: raw } }
  if (!existsSync(raw) && HASH_NAME_RE.test(raw)) {
    if (config.hashNameMode === 'data') {
      return { kind: 'base64', payload: { [`${field}_base64`]: await toDataUrl(config, raw) } }
    }
    return { kind: 'path', payload: { [`${field}_path`]: raw } }
  }
  return { kind: 'base64', payload: { [`${field}_base64`]: await toDataUrl(config, raw) } }
}

/**
 * 比对接口的双图入参：服务端要求两图**同一种形式**，混用会 400
 * 「图片只能选择全部用 url 或者 base64 或者路径，不能混用」，此处自动统一为 base64。
 */
async function imagePair(config, first, second) {
  const a = await imageField(config, first, 'image1')
  const b = await imageField(config, second, 'image2')
  if (a.kind === b.kind) return { ...a.payload, ...b.payload }
  return {
    image1_base64: await toDataUrl(config, first),
    image2_base64: await toDataUrl(config, second),
  }
}

// ---------------------------------------------------------------------------
// 算法服务调用
// ---------------------------------------------------------------------------

/** POST 一个算法端点，保留服务端 detail 便于定位；`signal` 为工具调用方的取消信号。 */
async function api(config, path, payload, signal) {
  const timeout = AbortSignal.timeout(config.timeoutMs)
  const cancel = signal ?? currentSignal()
  const res = await fetch(`${config.baseUrl.replace(/\/+$/, '')}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: cancel ? AbortSignal.any([cancel, timeout]) : timeout,
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${res.status} ${path} -> ${text.slice(0, 300)}`)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${path} 返回了非 JSON 内容：${text.slice(0, 200)}`)
  }
}

/** 统一解析服务端返回体里的 data。 */
function dataOf(response) {
  return response && typeof response === 'object' && 'data' in response ? response.data : response
}

/** 识别候选 → 紧凑清单。 */
function formatCandidates(list) {
  if (!Array.isArray(list)) return '（无候选）'
  return list
    .map((item, index) => {
      const code = stripTags(item.code ?? '')
      const han = item.infos?.['漢字（简）'] ?? item.infos?.['漢字（繁）'] ?? '暂无'
      const radicals = item.extra_info?.radical_code_infos?.length
        ? ` 部首构件=${item.extra_info.radical_code_infos.map((r) => stripTags(r)).join('、')}`
        : ''
      const image = hashNames(`<tag_x>${item.image ?? ''}</tag_x>`)[0]
      return `${index + 1}. ${code} [${item.score ?? '?'}] 今字=${han}${radicals}${image ? ` 图=${image}` : ''}`
    })
    .join('\n')
}

/** char_retrieval（字形匹配-大库）→ 命中统计 + 组类分布 + 辞例 + 前若干片。 */
function formatCharRetrieval(data) {
  const results = data?.results ?? data ?? {}
  const obimd = results.obimd
  const lines = []
  const histogram = new Map()
  const plates = []
  if (obimd && typeof obimd === 'object' && !Array.isArray(obimd)) {
    for (const [plate, body] of Object.entries(obimd)) {
      const annotate = body?.annotate ?? {}
      const hits = Array.isArray(body?.hit) ? body.hit : []
      const tokens = []
      for (const hit of hits) {
        const seq = annotate[hit.group]
        const token = seq?.[0]?.[hit.index]
        if (typeof token === 'string') {
          tokens.push(token)
          histogram.set(token, (histogram.get(token) ?? 0) + 1)
        }
      }
      plates.push(`${plate}（${body?.tpCategory ?? '?'}/${body?.tpCategoryFolder ?? '?'}）命中字=${[...new Set(tokens)].join('、') || '—'}`)
    }
  }
  const total = [...histogram.values()].reduce((sum, n) => sum + n, 0)
  lines.push(`命中拓片 ${plates.length} 片，命中字元 ${total} 个`)
  if (histogram.size) {
    const top = [...histogram.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
    lines.push(`命中字分布（库内转录字）：${top.map(([k, v]) => `${k}×${v}`).join('、')}`)
  }

  // 服务端 statistic（分期组类统计，原为前端表格用）
  const statistic = results.statistic ?? data?.statistic
  if (statistic && typeof statistic === 'object' && !Array.isArray(statistic)) {
    const rows = Object.entries(statistic)
      .filter(([, v]) => v && typeof v === 'object')
      .sort((a, b) => Number(b[1].count ?? 0) - Number(a[1].count ?? 0))
    if (rows.length) {
      lines.push('组类分布（服务端统计）：')
      lines.push(...rows.map(([group, v]) => `  ${group}：${v.count ?? '?'} 条，占 ${v.percent ?? '?'}`))
    }
  }

  // agent_infos[].annotate ＝ 含本字的完整释文；{"tag":X} 标出本字在句中的位置
  const agentInfos = results.agent_infos ?? data?.agent_infos
  if (Array.isArray(agentInfos) && agentInfos.length) {
    const seen = new Set()
    const rendered = []
    for (const info of agentInfos) {
      const plate = info?.rubbing_name ?? '(片名未知)'
      const sentences = Array.isArray(info?.annotate) ? info.annotate : []
      const body = sentences.slice(0, 3).map(renderAnnotateLine).filter(Boolean).join(' ／ ')
      if (!body) continue
      const key = `${plate}|${body}`
      if (seen.has(key)) continue
      seen.add(key)
      rendered.push(`  · ${plate}：${body}`)
    }
    if (rendered.length) {
      lines.push('', `含本字的辞例 ${rendered.length} 条（**加粗**处即本字形所在位置）：`)
      lines.push(...rendered.slice(0, 8))
      if (rendered.length > 8) lines.push(`  …（去重后共 ${rendered.length} 条，已列前 8 条）`)
    }
  }

  lines.push('前 20 片：')
  lines.push(...plates.slice(0, 20).map((line) => `  ${line}`))
  const simpleChar = results.simple_char ?? data?.simple_char
  if (simpleChar) lines.push(`库内字头码：${simpleChar}`)
  lines.push('⚠️ 这些是**形近邻域**（库内最像的字形及其转录字），不等于本字的出现处；孤例字尤须谨慎。')
  return lines.join('\n')
}

/** 一条释文（token 数组，`{"tag":X}` 为被查字位置）→ 纯文本，位置就地加粗。 */
function renderAnnotateLine(sentence) {
  if (typeof sentence === 'string') return sentence
  if (!Array.isArray(sentence)) return ''
  return sentence
    .map((token) => {
      if (typeof token === 'string') return token
      if (token && typeof token === 'object') {
        const tagged = token.tag ?? token.Tag ?? token.text
        return tagged ? `**${tagged}**` : ''
      }
      return ''
    })
    .join('')
}

/**
 * interpretation-text 响应 → 释文清单。
 * 实测形态：`data.interpretation = { name, interpretation: [释文…], retrieval: [模糊候选…] }`；
 * 为防服务端改版，同时兼容 `data.interpretation` 直接是数组、以及 `data` 自带这三个字段的形态。
 */
function formatInterpretation(data, args) {
  if (data === null || data === undefined) return `（${`${args?.name ?? ''}${args?.id ?? ''}`} 库内无释文）`
  const block = data.interpretation && !Array.isArray(data.interpretation) ? data.interpretation : data
  const name = block?.name ?? data?.name ?? `${args?.name ?? ''}${args?.id ?? ''}`
  const asList = (value) => (Array.isArray(value) ? value : [])
  const lines = asList(block?.interpretation)
  if (!lines.length && Array.isArray(data?.interpretation)) lines.push(...data.interpretation)
  const cands = asList(block?.retrieval).length ? asList(block.retrieval) : asList(data?.retrieval)
  if (!lines.length && !cands.length) return `（${name} 库内无释文）`
  const out = []
  if (lines.length) {
    out.push(`【${name}】释文 ${lines.length} 条：`)
    lines.forEach((line, index) => out.push(`${index + 1}. ${renderAnnotateLine(line) || String(line)}`))
  } else {
    out.push(`【${name}】`)
  }
  if (cands.length) {
    out.push('', `释文模糊检索候选 ${cands.length} 条：`)
    cands.forEach((cand, index) => out.push(`${index + 1}. ${renderCandidate(cand)}`))
  }
  return out.join('\n')
}

/** 释文模糊检索候选 → 一行文本（实测形态 `{ collection, text }`）。 */
function renderCandidate(cand) {
  if (typeof cand === 'string') return cand
  if (!cand || typeof cand !== 'object') return String(cand)
  const labelKey = ['collection', 'rubbing_name', 'name', 'plate', 'source'].find((k) => typeof cand[k] === 'string' && cand[k])
  const bodyKey = ['text', 'interpretation', 'sentence', 'content'].find((k) => typeof cand[k] === 'string' && cand[k])
  if (labelKey || bodyKey) {
    const label = labelKey ? `【${stripTags(cand[labelKey])}】` : ''
    const body = bodyKey ? stripTags(cand[bodyKey]) : ''
    return `${label}${body}`
  }
  const picked = []
  for (const [key, value] of Object.entries(cand)) {
    if (value === undefined || value === null) continue
    const text = Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('') : String(value)
    if (text) picked.push(`${key}=${stripTags(text)}`)
  }
  return picked.length ? picked.join(' | ') : '(空候选)'
}

/** retrieve_image（以图搜图）→ 文档/页码/得分/哈希名。 */
function formatImageSearch(data) {
  const results = data?.results ?? []
  if (!results.length) return '（无命中）'
  const lines = []
  for (const item of results) {
    const doc = stripTags(item.name ?? '')
    lines.push(`《${doc}》`)
    for (const file of item.content?.file_names ?? []) {
      const hash = stripTags(file.tag_name ?? '')
      const cdn = HASH_NAME_RE.test(hash) ? ` url=${cdnUrl(hash)}` : ''
      lines.push(`  - score=${Number(file.score).toFixed(4)} 页=${file.pdf_page ?? '?'} 类=${file.class ?? '?'} 图=${hash}${cdn}`)
    }
    const snippet = stripTags(item.content?.text?.[0] ?? '').replace(/\s+/g, ' ').slice(0, 400)
    if (snippet) lines.push(`    正文片段：${snippet}…`)
  }
  return lines.join('\n')
}

/** retrieve_text → 标题 + 片段。 */
function formatTextSearch(data) {
  const results = data?.retrieval_results ?? []
  if (!results.length) return '（无命中）'
  return results
    .map((item, index) => {
      const title = stripTags(item.text?.title ?? '')
      const content = stripTags(item.text?.content ?? '').replace(/\s+/g, ' ')
      return `${index + 1}. 《${title}》\n   ${content.slice(0, 600)}${content.length > 600 ? '…' : ''}`
    })
    .join('\n')
}

/** 检测结果 → boxes + 切图哈希名。 */
function formatDetection(data) {
  const boxes = data?.boxes
  if (!Array.isArray(boxes) || !boxes.length) return '（未检出目标）'
  return boxes
    .map((box, index) => {
      if (Array.isArray(box)) return `${index + 1}. box=${JSON.stringify(box)}`
      const hash = stripTags(box.image ?? '')
      return `${index + 1}. box=${JSON.stringify(box.box)} code=${box.code ?? '?'}${hash ? ` 图=${hash}` : ''}`
    })
    .join('\n')
}

/** 图片类参数的统一说明。 */
const IMAGE_PARAM = '图片输入，四种形式任选：本地文件路径、http(s) 图片 URL、算法返回的哈希名（如 bmrfvifjzieqejoazrmvxbuolwmh.jpg）、data URL/裸 base64。'

// ---------------------------------------------------------------------------
// 技能注册
// ---------------------------------------------------------------------------

/** 解析 SKILL.md 的 YAML frontmatter（只需要 name/description/whenToUse 三个标量）。 */
function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!match) return { attrs: {}, body: text }
  const attrs = {}
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (!kv) continue
    let value = kv[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (value) attrs[kv[1]] = value
  }
  return { attrs, body: text.slice(match[0].length) }
}

/**
 * 同步读取插件自带的技能包（SKILL.md 很小，apply 期读盘最简单也最可诊断）。
 * 缺文件或 frontmatter 不合法则返回 undefined 并记日志，不阻断工具注册。
 */
function loadSkillBundle(config, dir) {
  const file = join(dir, 'SKILL.md')
  if (!existsSync(file)) {
    void log(config, `skill: SKILL.md 不存在，跳过（${file}）`)
    return undefined
  }
  const { attrs, body } = parseFrontmatter(readFileSync(file, 'utf8'))
  const skillName = attrs.name
  if (!skillName) {
    void log(config, `skill: frontmatter 缺少 name，跳过（${file}）`)
    return undefined
  }
  return { dir, skillName, description: attrs.description ?? '甲骨文研究工具链', whenToUse: attrs.whenToUse, body }
}

// ---------------------------------------------------------------------------
// 工具注册
// ---------------------------------------------------------------------------

/** 注册全部簇 A（`obi_*`）工具，返回各注册的 disposer。 */
function registerTools(ctx, config) {
  const disposers = []
  const tool = (definition) => {
    const userExecute = definition.execute
    disposers.push(ctx.tools.register(defineTool({
      output: textOutput(),
      ...definition,
      // 分簇标注与怀疑提示**由这里统一注入**，避免逐个工具漏写
      description: `${CLUSTER.OBI} ${definition.description} ${DOUBT}`,
      // 把工具调用的取消信号放进 AsyncLocalStorage，供 api()/取图 转发（跨 await 生效）
      execute: (args, exec) => executionSignal.run(exec?.signal, () => userExecute(args, exec)),
    })))
  }

  tool({
    name: 'obi_classify',
    description: '判断一张甲骨图片是「拓片」还是「摹本」（以及其他预测类别）。调用甲骨文算法服务的 /api/classification。',
    parameters: { image: { type: 'string', required: true, description: IMAGE_PARAM } },
    async execute(args) {
      const { payload } = await imageField(config, args.image)
      const data = dataOf(await api(config, '/api/classification', payload))
      await log(config, 'tool: obi_classify ok')
      return { text: `预测类别：${data?.['预测类别'] ?? JSON.stringify(data)}` }
    },
  })

  tool({
    name: 'obi_recognize',
    description:
      '单字识别：返回今字候选与相似度（候选带乔老师字库编码与对应图哈希名）；include_qpc=true 时同时给出' +
      '「字头同字匹配」结果（simple_char + 数据集同组 asset），后者是判定「同一个字」最硬的证据。',
    parameters: {
      image: { type: 'string', required: true, description: IMAGE_PARAM },
      include_qpc: { type: 'boolean', description: '是否同时做字头同字匹配（默认 false）' },
      qpc_top_k: { type: 'integer', description: '字头同字匹配返回的字头组数，服务端默认仅 5，建议 10–20（仅 include_qpc=true 时生效）' },
    },
    async execute(args) {
      const { payload } = await imageField(config, args.image)
      const candidates = dataOf(await api(config, '/api/recognize/glyph-matching-single', payload))
      const lines = ['【识别候选】', formatCandidates(candidates)]
      if (args.include_qpc) {
        const groups = dataOf(await api(config, '/api/recognize/glyph-matching-single-qpc', {
          ...payload,
          top_k: args.qpc_top_k ?? 10,
        }))
        lines.push('', '【字头同字匹配】')
        if (Array.isArray(groups)) {
          for (const group of groups) {
            lines.push(`- 字头 ${group.simple_char ?? '?'}：组内样本 ${Array.isArray(group.path) ? group.path.length : 0} 个`)
            for (const path of group.path ?? []) lines.push(`    ${path}`)
          }
          lines.push('（top1 组内同时出现的样本＝平台认定为同一个字）')
        } else {
          lines.push(JSON.stringify(groups))
        }
      }
      await log(config, 'tool: obi_recognize ok')
      return { text: clip(lines.join('\n'), config) }
    },
  })

  tool({
    name: 'obi_radical',
    description: '部首识别：返回该甲骨字的部首（可能多个）与得分（越高越好，最高 1）。用于拆构件、锁形类。',
    parameters: { image: { type: 'string', required: true, description: IMAGE_PARAM } },
    async execute(args) {
      const { payload } = await imageField(config, args.image)
      const data = dataOf(await api(config, '/api/recognize/radical', payload))
      const infos = data?.radical_infos ?? []
      const scores = data?.scores ?? []
      const text = infos
        .map((info, index) => `${index + 1}. ${(info['主要含义'] ?? []).join('/')} score=${Number(scores[index] ?? 0).toFixed(6)} 其他=${info['其他含义'] ?? '暂无'}`)
        .join('\n') || JSON.stringify(data)
      await log(config, 'tool: obi_radical ok')
      return { text }
    },
  })

  tool({
    name: 'obi_compare',
    description:
      '比较两个甲骨单字的相似度（欧氏距离，越小越像；<0.8 才可信同字）。两张图的入参形式可以不同，插件会自动统一。' +
      '建议先用同一张图自比作为 0 基线。仅支持摹本比对（服务端已不再提供拓片比对端点）；拓片单字请先转摹本再比。',
    parameters: {
      image1: { type: 'string', required: true, description: IMAGE_PARAM },
      image2: { type: 'string', required: true, description: IMAGE_PARAM },
    },
    async execute(args) {
      const payload = await imagePair(config, args.image1, args.image2)
      const path = '/api/recognize/glyph-compare'
      const data = dataOf(await api(config, path, payload))
      const distance = Number(data?.distance)
      const verdict = Number.isFinite(distance)
        ? distance < 0.8 ? '距离 < 0.8 → 可判「同字」（仍需形/用证据互证）' : '距离 ≥ 0.8 → 不足以判同字'
        : '未返回 distance'
      await log(config, `tool: obi_compare ${path} distance=${distance}`)
      return { text: `distance=${distance}\n${verdict}` }
    },
  })

  tool({
    name: 'obi_char_search',
    description:
      '字形匹配（大库）：主输出是 143 万字库的形近字形匹配，并附该字形在 105 本著录中的辞例命中' +
      '（含分期组类统计 statistic 与逐条释文 agent_infos）。' +
      '⚠️ 命中的是**形近邻域**，不是本字的出现处；孤例字尤须谨慎。',
    parameters: { image: { type: 'string', required: true, description: IMAGE_PARAM } },
    async execute(args) {
      const { payload } = await imageField(config, args.image)
      const data = dataOf(await api(config, '/api/recognize/glyph-matching-db', payload))
      await log(config, 'tool: obi_char_search ok')
      return { text: clip(formatCharRetrieval(data), config) }
    },
  })

  tool({
    name: 'obi_image_search',
    description:
      '以图搜图：在文献语料中找同形/近形字所在片段，返回文档名、PDF 页码、相似度（越低越像，>0.9 可信度大降）与图片哈希名。' +
      '命中整页正文会一并给出，是「前人如何释此字」最直接的证据来源。',
    parameters: {
      image: { type: 'string', required: true, description: IMAGE_PARAM },
      top_k: { type: 'integer', description: '返回文献数，默认 10，建议 ≤10' },
    },
    async execute(args) {
      const { payload } = await imageField(config, args.image)
      const data = dataOf(await api(config, '/api/retrieval/image', { ...payload, top_k: args.top_k ?? 10 }))
      await log(config, 'tool: obi_image_search ok')
      return { text: clip(formatImageSearch(data), config) }
    },
  })

  tool({
    name: 'obi_text_search',
    description: '文本检索：在甲骨学文献库里查该主题的论述与辞例。查询一次只含一个主题（如「御 从彳从午」「合集16229 令 戠」）。',
    parameters: {
      query: { type: 'string', required: true, description: '检索式，只含一个主题' },
      top_k: { type: 'integer', description: '返回条数，默认 5，建议 ≤10' },
    },
    async execute(args) {
      const data = dataOf(await api(config, '/api/retrieval/text', { text: args.query, top_k: args.top_k ?? 5 }))
      await log(config, 'tool: obi_text_search ok')
      return { text: clip(formatTextSearch(data), config) }
    },
  })

  tool({
    name: 'obi_interpretation',
    description:
      '按著录名 + 编号取释文：name 支持「合集/合补/花东/屯南」等（可模糊，如「合」），id 如 2、3反、123正。' +
      'id 传空字符串 "" 则按 name 作「释文模糊检索」，返回含该串的辞例候选。' +
      '输出「库内无释文」表示该版确实没有释文（此时改用 obi_text_search 查二次文献）。',
    parameters: {
      name: { type: 'string', required: true, description: '著录名，如 合集 / 合补 / 花东 / 屯南 / 合；作释文模糊检索时填要检索的释文串' },
      id: { type: 'string', required: true, description: '编号，如 16229、3反、123正；作释文模糊检索时传空字符串 ""' },
    },
    async execute(args) {
      const data = dataOf(await api(config, '/api/retrieval/interpretation-text', { name: args.name, id: args.id }))
      await log(config, 'tool: obi_interpretation ok')
      return { text: clip(formatInterpretation(data, args), config) }
    },
  })

  tool({
    name: 'obi_get_image',
    description:
      '把算法返回的图片哈希名取回成本地图片文件，返回保存路径、大小与实际来源 URL，供阅读/插入报告。' +
      '先试服务端资源目录 GET /images/{哈希名}；404 时**自动回退**到文献图静态 CDN（分桶规则见 cdnUrl），' +
      '因此文献摹本/著录页图同样可取回。两者皆失败才报错（数据集 asset 路径不适用本规则）。',
    parameters: {
      hash_name: { type: 'string', required: true, description: '算法返回的图片哈希名，如 bmrfvifjzieqejoazrmvxbuolwmh.jpg' },
      out_path: { type: 'string', description: '保存路径；省略则存到配置的 imageDir' },
    },
    async execute(args) {
      const hashName = stripTags(args.hash_name).trim()
      const { buffer, url } = await fetchHashImage(config, hashName)
      const dir = config.imageDir ? resolve(config.imageDir) : join(tmpdir(), 'dsh-obi-images')
      await mkdir(dir, { recursive: true })
      const target = args.out_path ? resolve(args.out_path) : join(dir, hashName.replace(/^\/+/, ''))
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, buffer)
      await log(config, `tool: obi_get_image ${hashName} -> ${target} (${buffer.length} bytes, ${url})`)
      return { text: `已保存：${target}\n大小：${buffer.length} 字节\n来源：${url}` }
    },
  })

  tool({
    name: 'obi_detect',
    description:
      '目标检测：输入必须是**整片**——拓片整图（mode="拓片"）或摹本整图（mode="摹本"，默认），' +
      '输出整片上的逐字框（含各框判读 code 与切图哈希名）。**不可用于单字图**（单字请直接用 obi_recognize / obi_radical）。' +
      '框坐标系由服务端定义、未见文档；需要按框裁图时优先改用返回的切图哈希名。',
    parameters: {
      image: { type: 'string', required: true, description: IMAGE_PARAM },
      mode: { type: 'string', enum: ['摹本', '拓片'], description: '输入类型，默认「摹本」' },
    },
    async execute(args) {
      const { payload } = await imageField(config, args.image)
      const path = args.mode === '拓片' ? '/api/detection/rubbing' : '/api/detection/fasical'
      const data = dataOf(await api(config, path, payload))
      await log(config, 'tool: obi_detect ok')
      return { text: clip(formatDetections(data), config) }
    },
  })

  return disposers
}

/** 检测结果两种形态（`{boxes:[...]}` 或 `{interpretation:{boxes:[...]}}`）都能格式化。 */
function formatDetections(data) {
  const boxes = Array.isArray(data?.boxes) ? data.boxes : data?.interpretation?.boxes
  return formatDetection({ boxes })
}

// ---------------------------------------------------------------------------
// 插件入口
// ---------------------------------------------------------------------------

/**
 * 挂载插件：注册两个**互相独立**的簇 + 跨簇桥接。
 *
 * @param ctx - 携带 `tools` 与 `skills` 服务的注册上下文。
 * @param config - 已由 {@link Config} 校验的部署配置。
 */
export function apply(ctx, config) {
  const resolved = {
    baseUrl: config?.baseUrl ?? DEFAULT_BASE_URL,
    timeoutMs: config?.timeoutMs ?? 120000,
    maxResultChars: config?.maxResultChars ?? 12000,
    imageDir: config?.imageDir ?? '',
    hashNameMode: config?.hashNameMode ?? 'path',
    registerTools: config?.registerTools ?? true,
    registerSkill: config?.registerSkill ?? true,
    skillDir: config?.skillDir ?? '',
    registerZdicTools: config?.registerZdicTools ?? true,
    registerZdicSkill: config?.registerZdicSkill ?? true,
    zdicSkillDir: config?.zdicSkillDir ?? '',
    registerBridgeTools: config?.registerBridgeTools ?? true,
    logFile: config?.logFile ?? '',
    zdic: {
      minIntervalMs: config?.zdicMinIntervalMs ?? 350,
      retries: config?.zdicRetries ?? 4,
      timeoutMs: config?.zdicTimeoutMs ?? 30000,
      cacheDir: config?.zdicCacheDir ?? '',
      cacheTtlMs: config?.zdicCacheTtlMs ?? 7 * 24 * 3600 * 1000,
      offline: config?.zdicOffline ?? false,
    },
  }

  void log(resolved, `apply: clusterA.baseUrl=${resolved.baseUrl} clusterB=zdic.net `
    + `obiTools=${resolved.registerTools} zdicTools=${resolved.registerZdicTools} bridge=${resolved.registerBridgeTools}`)

  // ── 簇 A：甲骨文算法服务工具 ─────────────────────────────────────────────
  if (resolved.registerTools) {
    const disposers = registerTools(ctx, resolved)
    ctx.effect(() => () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          /* 单个工具释放失败不影响其余 */
        }
      }
    }, 'plugin-obi-toolchain: clusterA-tools')
    void log(resolved, `apply: 簇A 已注册 ${disposers.length} 个 obi_* 工具`)
  }

  // ── 簇 B：汉典站点工具 + 跨簇桥接 ────────────────────────────────────────
  if (resolved.registerZdicTools) {
    const disposers = registerZdicTools(ctx, resolved, {
      defineTool,
      textOutput,
      clip,
      stripTags,
      dataOf,
      obiPost: api,
      currentSignal,
      // 把簇 B 工具的 execute 也放进同一个 AsyncLocalStorage，否则
      // `currentSignal()` 在 zdic_* 内取不到值，工具调用的取消信号**不会传播**到站点抓取
      runWithSignal: (signal, fn) => executionSignal.run(signal, fn),
      log,
      // 桥接工具需要两簇同时在位才有意义
      enableBridge: resolved.registerBridgeTools && resolved.registerTools,
    })
    ctx.effect(() => () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          /* 单个工具释放失败不影响其余 */
        }
      }
    }, 'plugin-obi-toolchain: clusterB-tools')
    void log(resolved, `apply: 簇B 已注册 ${disposers.length} 个 zdic_*/桥接 工具`
      + `（bridge=${resolved.registerBridgeTools && resolved.registerTools}）`)
  }

  // ── 技能：两个簇各一份正文（同名文件系统技能优先级更高，不会覆盖用户自己的）──
  const registerSkill = (dir, fallbackDir, flag, effectName) => {
    if (!flag) return
    const bundle = loadSkillBundle(resolved, dir || fallbackDir)
    if (!bundle) return
    ctx.effect(() => ctx.skills.register({
      name: bundle.skillName,
      description: bundle.description,
      ...(bundle.whenToUse ? { whenToUse: bundle.whenToUse } : {}),
      // `source` 是注册契约的必填项（缺了会让消费方报 "source must be a string"）
      source: 'runtime',
      content: bundle.body,
      resourceBase: { kind: 'directory', path: bundle.dir },
      invocation: { modelInvocable: true, userInvocable: true },
    }), effectName)
    void log(resolved, `skill: 已注册 ${bundle.skillName}（resourceBase=${bundle.dir}）`)
  }

  registerSkill(resolved.skillDir, BUNDLED_SKILL_DIR, resolved.registerSkill, 'plugin-obi-toolchain: skillA')
  registerSkill(resolved.zdicSkillDir, BUNDLED_ZDIC_SKILL_DIR, resolved.registerZdicSkill, 'plugin-obi-toolchain: skillB')
}

export default { name, inject, Config, apply }
