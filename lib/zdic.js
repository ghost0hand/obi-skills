/**
 * 簇 B：汉典 zdic.net 站点层（抓取 + 解析）。
 *
 * 合规底线（**硬约束，不可绕过**）：
 *   1. 站点 robots.txt 的 Disallow 一律不碰——尤其 `/api/`（站点搜索走 `/api/v3/search/*`，
 *      本模块**主动拒绝**，绝不改走接口取巧）。只走服务端渲染的 `/hans/`、`/hant/` 与官方 sitemap。
 *   2. 串行 + 最小间隔（默认 350ms），不并发轰炸。
 *   3. 本地磁盘缓存，避免重复抓取（详情页 60–110 KB）。
 *   4. UA 明示用途，不伪装检索器。
 *   5. `img.zdic.net` 必须带 `Referer: https://zdic.net/`（实测不带会被 RST）。
 *
 * 实测可靠性陷阱（已在本模块处理）：
 *   * 该站从新进程发出的**首个 TLS 连接常被重置**（ECONNRESET），故必须重试。
 *   * `xxjs`/`gyjs` 带 `data-lazy` 属性但**内容仍是服务端直出**；若某一区块确实为空，
 *     本模块记为「站点未直出该区块」而**不**谎称「该书无此条」——符合怀疑原则。
 *   * `.glyph-evolution` 类名被**复用两次**（字源演变链 + 异体字块），解析必须锚定小标题。
 *   * 正文字库缺字处用 `<img song/cn/*.svg>` + 透明文字叠层伪装，须还原为真字符。
 */

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// ---------------------------------------------------------------------------
// 合规：robots 白名单
// ---------------------------------------------------------------------------

/** zdic.net/robots.txt 的 Disallow 列表（2026 实测）。 */
export const ROBOTS_DISALLOW = ['/api/', '/e/', '/zadmin/', '/member/']

/** 允许抓取的路径前缀（只放行服务端渲染的字典页与官方 sitemap）。 */
export const ROBOTS_ALLOW = ['/hans/', '/hant/', '/sitemap']

/** robots 检查：命中 Disallow 直接抛错（fail loud，不做静默降级）。 */
export function assertRobotsAllowed(rawUrl) {
  let pathname
  try {
    pathname = new URL(rawUrl).pathname
  } catch {
    throw new Error(`非法 URL：${rawUrl}`)
  }
  for (const bad of ROBOTS_DISALLOW) {
    if (pathname.startsWith(bad)) {
      throw new Error(
        `拒绝抓取 ${pathname}：zdic.net/robots.txt 的 Disallow 明确禁止该路径（规则 ${bad}）。`
        + '本工具只使用站点服务端渲染的 /hans/、/hant/ 页面与官方 sitemap，不接触站点内部接口。',
      )
    }
  }
  if (!ROBOTS_ALLOW.some((ok) => pathname.startsWith(ok))) {
    throw new Error(`拒绝抓取 ${pathname}：不在本工具的白名单前缀 ${ROBOTS_ALLOW.join(' / ')} 之内。`)
  }
  return pathname
}

/** img.zdic.net 的图片路径也需放行（字形 SVG）。 */
function assertImageAllowed(rawUrl) {
  const url = new URL(rawUrl)
  if (url.hostname !== 'img.zdic.net') throw new Error(`拒绝抓取非 zdic 图片域：${url.hostname}`)
  return url.pathname
}

// ---------------------------------------------------------------------------
// 抓取客户端（重试 / 限速 / 缓存）
// ---------------------------------------------------------------------------

const UA = 'dsh-plugin-obi-toolchain/1.1 (+oracle-bone-script research assistant; contact: local user)'
const ZDIC_ORIGIN = 'https://zdic.net'

/**
 * 建一个站点客户端。同一实例内**串行**发请求，保证最小间隔。
 * @param {{ zdic?: object, timeoutMs?: number }} config 插件配置
 * @param {() => AbortSignal|undefined} getSignal 取当前工具调用的取消信号
 */
export function createZdicClient(config = {}, getSignal = () => undefined) {
  const zdic = config.zdic ?? {}
  const minIntervalMs = Number.isFinite(zdic.minIntervalMs) ? zdic.minIntervalMs : 350
  const retries = Number.isFinite(zdic.retries) ? zdic.retries : 4
  const timeoutMs = Number.isFinite(zdic.timeoutMs) ? zdic.timeoutMs : 30000
  const cacheDir = zdic.cacheDir || join(tmpdir(), 'dsh-zdic-cache')
  const cacheTtlMs = Number.isFinite(zdic.cacheTtlMs) ? zdic.cacheTtlMs : 7 * 24 * 3600 * 1000
  const offline = zdic.offline === true

  const stats = { requests: 0, cacheHits: 0, retries: 0, failures: 0 }
  const memory = new Map()
  let queue = Promise.resolve()
  let lastAt = 0

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  /** 串行化 + 最小间隔。 */
  function serialize(task) {
    const run = queue.then(async () => {
      const wait = minIntervalMs - (Date.now() - lastAt)
      if (wait > 0) await sleep(wait)
      try {
        return await task()
      } finally {
        lastAt = Date.now()
      }
    })
    // 队列本身不因单个任务失败而断掉
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  function cachePathFor(url, ext) {
    const hash = createHash('sha256').update(url, 'utf8').digest('hex').slice(0, 24)
    return join(cacheDir, `${hash}${ext}`)
  }

  async function readCache(file) {
    try {
      const info = await import('node:fs/promises').then((fs) => fs.stat(file))
      if (Date.now() - info.mtimeMs > cacheTtlMs) return null
      return await readFile(file)
    } catch {
      return null
    }
  }

  /**
   * 抓一个 URL（带缓存 / 重试 / 限速）。返回 Buffer。
   * `kind`: 'html' | 'image' 决定缓存扩展名与合规检查。
   */
  async function fetchRaw(url, kind = 'html') {
    if (kind === 'html') assertRobotsAllowed(url)
    else assertImageAllowed(url)

    const ext = kind === 'image' ? '.bin' : '.html'
    const file = cachePathFor(url, ext)

    if (memory.has(url)) {
      stats.cacheHits += 1
      return memory.get(url)
    }
    const cached = await readCache(file)
    if (cached) {
      stats.cacheHits += 1
      memory.set(url, cached)
      return cached
    }
    if (offline) {
      throw new Error(`离线模式（zdic.offline=true）且缓存未命中：${url}`)
    }

    let lastError
    for (let attempt = 1; attempt <= retries; attempt += 1) {
      try {
        const buf = await serialize(async () => {
          const timeout = AbortSignal.timeout(timeoutMs)
          const signal = getSignal()
          const res = await fetch(url, {
            headers: {
              'User-Agent': UA,
              // 实测：img.zdic.net 不带 Referer 会被 RST
              Referer: `${ZDIC_ORIGIN}/`,
              'Accept-Language': 'zh-CN,zh;q=0.9',
            },
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          })
          stats.requests += 1
          if (!res.ok) throw new Error(`${res.status} ${res.statusText} <- ${url}`)
          return Buffer.from(await res.arrayBuffer())
        })
        await mkdir(cacheDir, { recursive: true })
        await writeFile(file, buf).catch(() => undefined)
        memory.set(url, buf)
        return buf
      } catch (error) {
        lastError = error
        // ECONNRESET / TLS 重置是该站的常态，必须重试
        if (attempt < retries) {
          stats.retries += 1
          await sleep(400 * attempt)
          continue
        }
      }
    }
    stats.failures += 1
    throw new Error(`抓取失败（已重试 ${retries} 次）：${url} —— ${lastError?.cause?.code ?? lastError?.message ?? '未知错误'}`)
  }

  const fetchHtml = async (url) => (await fetchRaw(url, 'html')).toString('utf8')
  const fetchImage = async (url) => fetchRaw(url, 'image')

  return { fetchHtml, fetchImage, stats, config: { minIntervalMs, retries, timeoutMs, cacheDir, cacheTtlMs, offline } }
}

// ---------------------------------------------------------------------------
// HTML 工具
// ---------------------------------------------------------------------------

/** 实体解码（只处理正文会出现的几个）。 */
function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/** HTML → 纯文本（含伪字还原）。 */
export function cleanText(html) {
  let s = String(html ?? '')
  // 字库缺字：<span><img song/cn/*.svg><span style="…color:transparent…">字</span></span> → 取真字符
  s = s.replace(
    /<span[^>]*>\s*<img[^>]*\/song\/cn\/[^>]*>\s*<span[^>]*>([^<]*)<\/span>\s*<\/span>/g,
    '$1',
  )
  // 其余图片：字形图占位（避免静默丢信息）
  s = s.replace(/<img[^>]*\/kxzd\/[^>]*>/g, '〔康熙字形〕')
  s = s.replace(/<img[^>]*\/swxz\/[^>]*>/g, '〔说文字形〕')
  s = s.replace(/<img[^>]*>/g, '')
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
  s = s.replace(/<br\s*\/?>/g, '\n')
  s = s.replace(/<\/(p|div|li|dd|dt|h[1-6]|tr)>/g, '\n')
  s = s.replace(/<[^>]+>/g, '')
  s = decodeEntities(s)
  return s.replace(/[ \t\u00a0]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 取某一个 `<section id="…">…</section>` 的片段。
 *
 * **必须按深度配对**：区块内部还有嵌套的 `<section>`（如 `#xxjs` 里的
 * `<section class="xxjs-pos-section">`），若用 `indexOf('</section>')` 取结尾，
 * 会被**第一个嵌套闭合标签截断**——实测「详细解释」因此只剩 1/4 内容（只有「形」一个词性）。
 */
export function sectionById(html, id) {
  const at = html.indexOf(`id="${id}"`)
  if (at < 0) return ''
  const open = html.lastIndexOf('<section', at)
  if (open < 0) return ''
  const tagEnd = html.indexOf('>', open)
  if (tagEnd < 0) return ''
  let depth = 1
  const re = /<section\b|<\/section>/g
  re.lastIndex = tagEnd + 1
  let m
  while ((m = re.exec(html)) !== null) {
    if (m[0] === '</section>') {
      depth -= 1
      if (depth === 0) return html.slice(open, m.index + '</section>'.length)
    } else {
      depth += 1
    }
  }
  return html.slice(open)
}

/** 取 `<h3 class="dict-sub-title">TITLE</h3>` 之后、下一个同级标题之前的内容。 */
export function subBlock(scopeHtml, title) {
  const re = new RegExp(`<h3[^>]*class="dict-sub-title"[^>]*>\\s*${title}\\s*</h3>`, 'i')
  const m = re.exec(scopeHtml)
  if (!m) return ''
  const rest = scopeHtml.slice(m.index + m[0].length)
  const next = /<h3[^>]*class="dict-sub-title"/i.exec(rest)
  const cut = next && next.index > 0 ? rest.slice(0, next.index) : rest
  return cut
}

/** 解析 meta-row 序列：`{label: value}`（详情页字头区与编码块同构）。 */
export function parseMetaRows(html) {
  const out = {}
  const badgeRe = /<span class="meta-badge"[^>]*>([\s\S]*?)<\/span>/g
  const badges = [...html.matchAll(badgeRe)]
  for (let i = 0; i < badges.length; i += 1) {
    const label = cleanText(badges[i][1])
    const from = badges[i].index + badges[i][0].length
    const to = i + 1 < badges.length ? badges[i + 1].index : html.length
    const chunk = html.slice(from, to)
    const values = [
      ...[...chunk.matchAll(/<span class="meta-(?:value|pinyin|zhuyin)[^"]*"[^>]*>([\s\S]*?)<\/span>/g)].map((m) => cleanText(m[1])),
      // 注意：radical 的 class 在 href 之后（`<a href="…" class="meta-radical">女</a>`），
      // 不能写成 `<a class="meta-radical"`，否则整个部首取不到
      ...[...chunk.matchAll(/<a[^>]*class="meta-radical"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => cleanText(m[1])),
    ].filter((v) => v !== '')
    if (!label) continue
    out[label] = values.length > 1 ? values : (values[0] ?? '')
  }
  return out
}

// ---------------------------------------------------------------------------
// 解析器：字头档案
// ---------------------------------------------------------------------------

/** `/hans/{字}` → 字头档案。 */
export function parseProfile(html) {
  const card = (() => {
    const s = html.indexOf('class="char-card"')
    if (s < 0) return html.slice(0, html.length)
    const e = html.indexOf('class="related-chars"', s)
    return e < 0 ? html.slice(s) : html.slice(s, e)
  })()
  const meta = parseMetaRows(card)
  const audio = [...card.matchAll(/data-audio="([^"]+)"/g)].map((m) => m[1].replace(/^\/\//, 'https://'))
  const unicodeMatch = /CJK\s+([0-9A-Fa-f]{4,6})/.exec(String(meta['统一码'] ?? ''))
  const variants = [...card.matchAll(/<a href="(\/hans\/[^"]+)" class="variant-link" title="([^"]*)"/g)]
    .map((m) => ({ char: m[2], href: m[1] }))

  return {
    char: /itemprop="name"\s+content="([^"]*)"/.exec(html)?.[1] ?? null,
    pinyin: meta['拼音'] ?? '',
    zhuyin: meta['注音'] ?? '',
    radical: meta['部首'] ?? '',
    radicalExtra: meta['部外'] ?? '',
    strokes: meta['总笔画'] ?? '',
    unicode: meta['统一码'] ?? '',
    codePoint: unicodeMatch ? unicodeMatch[1].toUpperCase() : null,
    strokeOrder: meta['笔顺'] ?? '',
    structure: meta['字形结构'] ?? '',
    analysis: meta['字形分析'] ?? '',
    wubi: meta['五笔'] ?? '',
    cangjie: meta['仓颉'] ?? '',
    zhengma: meta['郑码'] ?? '',
    sijiao: meta['四角号码'] ?? '',
    variants,
    audio,
  }
}

// ---------------------------------------------------------------------------
// 解析器：基本解释 / 详细解释 / 字书
// ---------------------------------------------------------------------------

/** 基本解释（`#jbjs`）：按读音分组 + 义项。 */
export function parseBasic(html) {
  const scope = sectionById(html, 'jbjs')
  if (!scope) return { groups: [], note: '站点未直出「基本解释」区块' }
  const groups = []
  for (const g of scope.matchAll(/<div class="jbjs-reading">([\s\S]*?)(?=<div class="jbjs-reading">|<\/div>\s*<\/div>\s*<\/section>|$)/g)) {
    const block = g[1]
    const items = [...block.matchAll(/<li class="jbjs-item">([\s\S]*?)<\/li>/g)].map((m) => ({
      def: cleanText(/<span class="jbjs-item__def">([\s\S]*?)<\/span>/.exec(m[1])?.[1]),
      example: cleanText(/<span class="jbjs-item__eg">([\s\S]*?)<\/span>/.exec(m[1])?.[1]),
    }))
    groups.push({
      char: cleanText(/<span class="jbjs-reading__char">([\s\S]*?)<\/span>/.exec(block)?.[1]),
      pinyin: cleanText(/<span class="jbjs-reading__py">([\s\S]*?)<\/span>/.exec(block)?.[1]),
      zhuyin: cleanText(/<span class="jbjs-reading__zy">([\s\S]*?)<\/span>/.exec(block)?.[1]),
      items,
    })
  }
  return { groups: groups.filter((g) => g.items.length), note: '' }
}

/** 详细解释（`#xxjs`）：按词性分组，每义项含释义、书证、例词。 */
export function parseDetailed(html) {
  const scope = sectionById(html, 'xxjs')
  if (!scope) return { readings: [], note: '站点未直出「详细解释」区块' }
  const readings = []
  for (const r of scope.matchAll(/<div class="xxjs-reading">([\s\S]*?)(?=<div class="xxjs-reading">|$)/g)) {
    const block = r[1]
    const pinyin = cleanText(/<span class="xxjs-reading__py">([\s\S]*?)<\/span>/.exec(block)?.[1])
    const sections = []
    for (const s of block.matchAll(/<section class="xxjs-pos-section">([\s\S]*?)(?=<section class="xxjs-pos-section">|$)/g)) {
      const sec = s[1]
      const pos = cleanText(/<span class="xxjs-pos-badge">([\s\S]*?)<\/span>/.exec(sec)?.[1])
      const items = [...sec.matchAll(/<li class="xxjs-item">([\s\S]*?)(?=<li class="xxjs-item">|<\/ol>)/g)].map((m) => {
        const item = m[1]
        const citations = [...item.matchAll(/<li class="xxjs-citation__item">([\s\S]*?)<\/li>/g)].map((c) => ({
          text: cleanText(/<span class="xxjs-citation__text">([\s\S]*?)<\/span>/.exec(c[1])?.[1]),
          source: cleanText(/<cite class="xxjs-citation__source">([\s\S]*?)<\/cite>/.exec(c[1])?.[1]),
          note: cleanText(/<span class="xxjs-citation__note">([\s\S]*?)<\/span>/.exec(c[1])?.[1]),
        })).filter((c) => c.text || c.source)
        return {
          def: cleanText(/<div class="xxjs-item__def">([\s\S]*?)<\/div>/.exec(item)?.[1]),
          citations,
          examples: cleanText(/<div class="xxjs-item__eg">([\s\S]*?)<\/div>/.exec(item)?.[1]),
        }
      }).filter((it) => it.def || it.citations.length)
      if (items.length) sections.push({ pos, items })
    }
    readings.push({ pinyin, sections })
  }
  return { readings: readings.filter((r) => r.sections.length), note: '' }
}

/**
 * 康熙字典（`#kxzd`）、说文解字 + 说文解字注（`#swjz`）、国语辞典（`#gyjs`）。
 *
 * `#swjz` 里「说文解字」与「说文解字注（段注）」是**两个并列的 `.dict-ancient` 块**，
 * 分列于两个 `dict-sub-title` 之下——只取第一个会漏掉段注（实测踩过）。
 * 故每块都按小标题切成 `blocks`，同时给出合并后的 `text`。
 */
export function parseDictionaries(html) {
  const pick = (id, label) => {
    const scope = sectionById(html, id)
    if (!scope) return { label, ref: '', text: '', blocks: [], note: '站点未直出该区块' }
    const blocks = []
    const titleRe = /<h3[^>]*class="dict-sub-title"[^>]*>([\s\S]*?)<\/h3>/g
    const titles = [...scope.matchAll(titleRe)]
    for (let i = 0; i < titles.length; i += 1) {
      const from = titles[i].index + titles[i][0].length
      const to = i + 1 < titles.length ? titles[i + 1].index : scope.length
      const seg = scope.slice(from, to)
      const ref = cleanText(/<p class="dict-ancient__ref">([\s\S]*?)<\/p>/.exec(seg)?.[1])
      const text = cleanText(seg.replace(/<a[^>]*feedback-link[\s\S]*$/, ''))
      if (text) blocks.push({ title: cleanText(titles[i][1]), ref, text })
    }
    // 没有小标题时（如 #kxzd），按正文首行当 ref
    if (!blocks.length) {
      const ref = cleanText(/<p class="dict-ancient__ref">([\s\S]*?)<\/p>/.exec(scope)?.[1])
      const body = cleanText(/<div class="dict-section__body">([\s\S]*)<\/div>\s*<\/section>/.exec(scope)?.[1] ?? scope)
      if (body) blocks.push({ title: label, ref, text: body })
    }
    const text = blocks.map((b) => b.text).join('\n\n')
    const ref = blocks.map((b) => b.ref).filter(Boolean).join(' ／ ')
    return { label, ref, text, blocks, note: text ? '' : '该区块未解析到内容（站点可能未直出）' }
  }
  return {
    kangxi: pick('kxzd', '康熙字典'),
    shuowen: pick('swjz', '说文解字'),
    guoyu: pick('gyjs', '國語辭典'),
  }
}

/** 音韵方言（`#yyfy`）：`dl.phon-defs` 的 dt/dd 对。 */
export function parsePhonology(html) {
  const scope = sectionById(html, 'yyfy')
  if (!scope) return { rows: [], note: '站点未直出「音韵方言」区块' }
  const rows = [...scope.matchAll(/<div class="phon-defs__row">([\s\S]*?)<\/div>/g)].map((m) => ({
    label: cleanText(/<dt class="phon-defs__label">([\s\S]*?)<\/dt>/.exec(m[1])?.[1]),
    value: cleanText(/<dd class="phon-defs__value">([\s\S]*?)<\/dd>/.exec(m[1])?.[1]),
  })).filter((r) => r.label && r.value)
  const groups = [...scope.matchAll(/<h3 class="dict-sub-title">([\s\S]*?)<\/h3>/g)].map((m) => cleanText(m[1]))
  return { rows, groups, note: rows.length ? '' : '该区块未解析到内容（站点可能未直出）' }
}

// ---------------------------------------------------------------------------
// 解析器：字形与演变
// ---------------------------------------------------------------------------

/** 字体阶段（`#glyph-instances` 的 DOM 次序）。 */
export const STAGE_ORDER = ['jiaguwen', 'jinwen', 'chuwenzi', 'xiaozhuan', 'qinwenzi', 'lishu', 'chuanchao']

/** 字体键 → 中文名。 */
export const STAGE_CN = {
  jiaguwen: '甲骨文', jinwen: '金文', chuwenzi: '楚系簡帛', xiaozhuan: '說文小篆',
  qinwenzi: '秦系簡牘', lishu: '隸書', chuanchao: '傳抄古文字', kai: '楷書',
}

/**
 * 甲骨文组类＝商代甲骨分期；与 OBI `statistic` 词表同源。
 *
 * ⚠️ 两个容易漏的类别（实测「叀」时暴露，会被误报成「分期未见」）：
 *   1. **非王卜辞的 `午組`**（如 合22097「拾5.14 午組」）；
 *   2. **跨组过渡标签**，站点用「A組B間」形式，如 `無名黃間`（粹417）。
 * 因此词表既要收单组，也要收复合/过渡标签，且**复合标签须排在单组之前**，
 * 否则 `find()` 可能先命中其中的单组名（本表的排列即按此要求）。
 */
export const OBI_GROUPS = [
  // 复合/过渡标签（必须排在前面）
  '𠂤賓間', '師賓間', '賓出間', '出何間', '歷無名間', '無名黃間', '𠂤歷間', '何黃間',
  // 单组
  '𠂤組', '師組', '賓組', '歷組', '出組', '子組', '午組', '何組', '黃組', '無名組', '花東',
]

/**
 * 甲骨组类 → 时间线秩。
 * 复合标签取其所跨两期中的**较晚**一期，作过渡段处理（这是启发式，不是学界定论）。
 */
const GROUP_RANK = {
  '𠂤組': 10, '師組': 10,
  '𠂤賓間': 11, '師賓間': 11, '賓組': 11, '午組': 11,
  '子組': 12, '花東': 12, '出組': 12, '賓出間': 12,
  '歷組': 13, '何組': 13, '出何間': 13, '歷無名間': 13, '𠂤歷間': 13,
  '黃組': 14, '無名組': 14, '無名黃間': 14, '何黃間': 14,
}

/** 时代词 → 时间线秩（覆盖金文/隶书 caption 里的分期）。 */
const PERIOD_RANK = [
  [/商代早期/, 11], [/商代晚期/, 13], [/西周早期/, 20], [/西周中期/, 21], [/西周晚期/, 22],
  [/春秋早期/, 30], [/春秋中期/, 31], [/春秋晚期/, 32],
  [/戰國早期/, 40], [/戰國中期/, 41], [/戰國晚期/, 42], [/戰國/, 40],
  [/秦/, 50], [/西漢/, 60], [/東漢/, 61], [/魏晉/, 70], [/漢/, 60],
]

/** 无分期标签时按阶段补默认时代（使每个实例都能落到时间线）。 */
export const STAGE_DEFAULT_PERIOD = {
  jiaguwen: '商代晚期', jinwen: '商代晚期–戰國', chuwenzi: '戰國', xiaozhuan: '秦–東漢',
  qinwenzi: '秦', lishu: '秦–魏晉', chuanchao: '漢–宋（傳抄，非主線）', kai: '現代標準字形',
}

/** 判定一个标签是组类还是时代，并给出排序秩。 */
export function classifyTag(tag) {
  const miss = { kind: null, label: null, rank: null, group: null }
  if (!tag) return miss
  const group = OBI_GROUPS.find((g) => tag.includes(g))
  if (group) return { kind: '組類', label: group, rank: GROUP_RANK[group] ?? 12, group }
  for (const [re, rank] of PERIOD_RANK) {
    if (re.test(tag)) return { kind: '時代', label: re.source.replace(/\\/g, ''), rank, group: null }
  }
  return { ...miss, label: tag }
}

/**
 * 解析 caption 语法（各字体不同）：
 *   甲骨文  `{旧著录简称}{编号} 合{合集号} [{组类}]`
 *   金文    `{器名} 集成{号} {时期}` / `{器名} 新收{页}頁 {时期}`
 *   楚系简帛 `郭.老甲.8` / `包2.125` / `曾212`
 *   说文小篆 `說文‧{部首}部` / `說文古文` / `說文籀文`
 *   秦系简牍 `睡.{篇}{号}`
 *   隶书    `{简帛/碑名} {时期}`
 *   传抄古文 `{书名}{卷}.{页}{注}`
 */
export function parseCaption(rawCaption, char) {
  const raw = String(rawCaption ?? '').trim()
  const rest = char && raw.startsWith(char) ? raw.slice(char.length) : raw
  const heji = /合\s*(\d+)/.exec(rest)
  const tagHit = OBI_GROUPS.find((g) => rest.includes(g))
    ?? PERIOD_RANK.map(([re]) => re.source.replace(/\\/g, '')).find((w) => rest.includes(w))
    ?? null
  const cls = classifyTag(tagHit)
  // 旧著录号：去掉「合号」及其后内容
  const legacy = rest.replace(/\s*合\s*\d+.*$/, '').trim()
  return {
    raw,
    legacyRef: legacy || null,
    heji: heji ? heji[1] : null,
    tag: cls.label,
    tagKind: cls.kind,
    rank: cls.rank,
    group: cls.group,
  }
}

/** zyzx 里的「字源演变」代表字形链（**必须锚定小标题**：`.glyph-evolution` 类名被复用两次）。 */
export function parseEvolutionChain(html) {
  const scope = sectionById(html, 'zyzx')
  if (!scope) return []
  const block = subBlock(scope, '字源演变')
  if (!block) return []
  return [...block.matchAll(/<div class="glyph-evolution__item">([\s\S]*?)<\/div>/g)].map((m) => ({
    name: cleanText(/<span class="glyph-evolution__label">([\s\S]*?)<\/span>/.exec(m[1])?.[1]),
    img: /<img\s+src="([^"]+)"/.exec(m[1])?.[1] ?? null,
    href: /<a\s+href="([^"]+)"/.exec(m[1])?.[1] ?? null,
  })).filter((x) => x.name)
}

/** zyzx 里的「字形对比」（中国大陆/香港/台湾/日本/韩国）。 */
export function parseGlyphCompare(html) {
  const scope = sectionById(html, 'zyzx')
  const block = subBlock(scope, '字形对比')
  if (!block) return []
  return [...block.matchAll(/<div class="glyph-compare__item">([\s\S]*?)<\/div>/g)].map((m) => ({
    region: cleanText(/<span>([\s\S]*?)<\/span>/.exec(m[1])?.[1]),
    img: /<img\s+src="([^"]+)"/.exec(m[1])?.[1] ?? null,
  })).filter((x) => x.region)
}

/** zyzx 里的「异体字」（复用 `.glyph-evolution__item` 类）。 */
export function parseVariantGlyphs(html) {
  const scope = sectionById(html, 'zyzx')
  const block = subBlock(scope, '异体字')
  if (!block) return []
  return [...block.matchAll(/<div class="glyph-evolution__item">([\s\S]*?)<\/div>/g)].map((m) => ({
    char: cleanText(/<span class="glyph-evolution__label">([\s\S]*?)<\/span>/.exec(m[1])?.[1]),
    img: /<img\s+src="([^"]+)"/.exec(m[1])?.[1] ?? null,
    href: /<a\s+href="([^"]+)"/.exec(m[1])?.[1] ?? null,
  })).filter((x) => x.char)
}

/** `#glyph-instances` → 各阶段计数 + 预览样本（caption 不带今字前缀；分期在 `title`）。 */
export function parseStagePreviews(html) {
  const scope = sectionById(html, 'zyzx')
  const start = scope.indexOf('id="glyph-instances"')
  if (start < 0) return []
  const body = scope.slice(start)
  const stages = []
  for (const m of body.matchAll(/<details class="phon-group" data-script-type="([^"]+)"[\s\S]*?<\/details>/g)) {
    const block = m[0]
    const samples = [...block.matchAll(/<figure class="glyph-grid__item">([\s\S]*?)<\/figure>/g)].map((f) => {
      const fig = f[1]
      const title = /<figcaption[^>]*\stitle="([^"]*)"/.exec(fig)?.[1] ?? null
      const cls = classifyTag(title)
      return {
        caption: cleanText(/<figcaption[^>]*class="glyph-grid__caption"[^>]*>([\s\S]*?)<\/figcaption>/.exec(fig)?.[1]),
        title,
        tag: cls.label,
        tagKind: cls.kind,
        rank: cls.rank,
        img: /<img\s+src="([^"]+)"/.exec(fig)?.[1] ?? null,
        href: /<a\s+href="([^"]+)"/.exec(fig)?.[1] ?? null,
      }
    })
    stages.push({
      key: m[1],
      name: STAGE_CN[m[1]] ?? cleanText(/<span class="phon-group__name">([\s\S]*?)<\/span>/.exec(block)?.[1]),
      count: Number(/<span class="phon-group__count">([\s\S]*?)<\/span>/.exec(block)?.[1] ?? 0),
      samples,
    })
  }
  return stages
}

/** `/hans/{字}/{字体}` → 该阶段全部实例。 */
export function parseGlyphPage(html, char, stageKey) {
  const domStart = html.indexOf('<div class="glyph-grid">')
  if (domStart < 0) return { items: [], claimed: null, note: '未找到字形网格（该字体可能无实例）' }
  const body = html.slice(domStart)
  const claimed = Number(/共\s*(\d+)\s*个字形实例/.exec(html)?.[1] ?? NaN)
  const items = [...body.matchAll(/<img\s+src="([^"]+\/zy\/[^"]+)"[^>]*><\/span>\s*<div class="caption">([^<]*)<\/div>/g)].map((m) => ({
    stage: stageKey,
    stageCn: STAGE_CN[stageKey] ?? stageKey,
    img: m[1],
    ...parseCaption(m[2], char),
  }))
  const note = Number.isFinite(claimed) && claimed !== items.length
    ? `站点声称 ${claimed} 例，实际解析出 ${items.length} 例（结构可能已变，请复核）`
    : ''
  return { items, claimed: Number.isFinite(claimed) ? claimed : null, note }
}

/** 字形实例页的参考文献（含《甲骨文字诂林》等页码）。 */
export function parseReferences(html) {
  const start = html.indexOf('<ol class="ref-list">')
  if (start < 0) return []
  const end = html.indexOf('</ol>', start)
  const body = html.slice(start, end < 0 ? undefined : end)
  return [...body.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => ({
    text: cleanText(m[1].replace(/<span class="loc">[\s\S]*?<\/span>/, '')),
    loc: cleanText(/<span class="loc">([\s\S]*?)<\/span>/.exec(m[1])?.[1]),
  })).filter((r) => r.text)
}

/**
 * 侧栏「同音字 / 同部首」。
 *
 * ⚠️ 必须**按 sidebar-card 区块**取，不能用「从标题起固定 N 字符」的窗口：
 * 实测该窗口会越过卡片边界，把**下一个卡片（同部首）甚至「热搜」的字**吞进来
 * （「惠」曾因此得到「同部首＝… 一 爱 福 龙 和 德 静 安」，后 8 个其实是热搜词）。
 * 这里复用已按 `<section>` 深度配对的 {@link sectionById}。
 */
export function parseRelated(html) {
  const pick = (id) => {
    const scope = sectionById(html, id)
    if (!scope) return []
    return [...scope.matchAll(/<a class="related-char-tag"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
      .map((m) => ({ char: cleanText(m[2]), href: m[1] }))
      .filter((x) => x.char)
  }
  return { homophones: pick('sb-tyz-title'), sameRadical: pick('sb-tbs-title') }
}

// ---------------------------------------------------------------------------
// 高层：组合
// ---------------------------------------------------------------------------

/** 官方 sitemap 入口（合规批量枚举）。 */
export const SITEMAP_INDEX = `${ZDIC_ORIGIN}/sitemap.xml`

/** 从 sitemap 索引里列出字符 sitemap 分片 URL。 */
export function parseSitemapIndex(xmlText) {
  return [...String(xmlText ?? '').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim())
}

/** 从 sitemap 分片里抽出 `/hans/` 字符 URL（排除 `/hant/`）。 */
export function parseSitemapUrls(xmlText, script = 'hans') {
  return [...String(xmlText ?? '').matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((m) => m[1].trim())
    .filter((u) => u.includes(`/zdic.net/${script}/`) || new RegExp(`^https?://[^/]+/${script}/`).test(u))
}

export { decodeEntities }
