/**
 * 簇 B：`zdic_*` 工具（汉典 zdic.net 站点簇）+ 跨簇桥接工具 `crosscheck_zdic_obi`。
 *
 * ⚠️ 分簇声明：本文件注册的工具**不属于**簇 A（`obi_*` 甲骨文算法服务）。
 * 两者来源、可靠性来源与失败模式都不同，**必须分别评估**；同处一个插件只是为了能互相取信息。
 * 每个工具的 description 都注入 {@link DOUBT}，输出头部也标注来源簇与「非定论」提示。
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

import { CLUSTER, CLUSTER_NOTE, DOUBT } from './epistemics.js'
import {
  createZdicClient, SITEMAP_INDEX, STAGE_CN, STAGE_ORDER, STAGE_DEFAULT_PERIOD,
  parseProfile, parseBasic, parseDetailed, parseDictionaries, parsePhonology,
  parseEvolutionChain, parseGlyphCompare, parseVariantGlyphs, parseStagePreviews,
  parseGlyphPage, parseReferences, parseRelated, parseSitemapIndex, parseSitemapUrls,
  assertRobotsAllowed, classifyTag,
} from './zdic.js'
import { rasterizeSvg } from './svg-raster.js'

const ZDIC_ORIGIN = 'https://zdic.net'

/** 单个汉字（含扩展区/私用区）校验。 */
function requireSingleChar(input) {
  const chars = [...String(input ?? '').trim()]
  if (chars.length !== 1) {
    throw new Error(`需要一个汉字，收到 ${chars.length} 个字符：「${input}」（本工具按字检索，不支持词/句）`)
  }
  return chars[0]
}

const encoded = (char, suffix = '') => `${ZDIC_ORIGIN}/hans/${encodeURIComponent(char)}${suffix}`

/** 输出头：标明来源簇与「非定论」，让怀疑原则每次都出现在模型眼前。 */
function header(char, whatI) {
  return `【簇B·汉典 zdic.net】${char} · ${whatI}\n来源：${encoded(char)}（第三方字典网站，编纂内容，非定论）`
}

/**
 * 注册簇 B 工具与桥接工具。
 * @param ctx cordis 上下文
 * @param config 已解析的插件配置
 * @param helpers 由 index.js 注入的簇 A 能力与通用件
 *        `{ textOutput, clip, stripTags, dataOf, obiPost, log }`
 */
export function registerZdicTools(ctx, config, helpers) {
  const { textOutput, clip, stripTags, dataOf, obiPost, log } = helpers
  const zdic = createZdicClient(config, () => helpers.currentSignal?.())

  const disposers = []
  const tool = (definition) => {
    const userExecute = definition.execute
    // 与簇 A 的注册助手保持一致：
    //   1) 统一输出契约（`defineTool` 要求 output.render 存在，漏了会直接抛 TypeError）
    //   2) 把 exec.signal 放进同一个 AsyncLocalStorage，使站点抓取能收到取消信号
    disposers.push(ctx.tools.register(helpers.defineTool({
      output: textOutput(),
      ...definition,
      execute: (args, exec) => (helpers.runWithSignal
        ? helpers.runWithSignal(exec?.signal, () => userExecute(args, exec))
        : userExecute(args, exec)),
    })))
  }

  // ── 1. 字头档案 ───────────────────────────────────────────────────────────
  tool({
    name: 'zdic_char',
    description:
      `${CLUSTER.ZDIC} 取某个汉字的字头档案：拼音/注音（含发音 mp3 链接）、部首与部外笔画、总笔画、`
      + '统一码与码位、笔顺、字形结构、字形分析（如「会意；从女、从子」）、五笔/仓颉/郑码/四角号码、异体字。'
      + `用途：为字形拆解与形声/会意判断提供该站编纂的参考。${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: { char: { type: 'string', required: true, description: '一个汉字，如 好' } },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const html = await zdic.fetchHtml(encoded(char))
      const p = parseProfile(html)
      const lines = [
        header(char, '字头档案'),
        '',
        `拼音：${p.pinyin || '—'}${p.audio.length ? `（发音 ${p.audio.length} 条）` : ''}`,
        `注音：${p.zhuyin || '—'}`,
        `部首：${p.radical || '—'}　部外笔画：${p.radicalExtra || '—'}　总笔画：${p.strokes || '—'}`,
        `统一码：${p.unicode || '—'}${p.codePoint ? `（U+${p.codePoint}）` : ''}　笔顺：${p.strokeOrder || '—'}`,
        `字形结构：${p.structure || '—'}　字形分析：${p.analysis || '—'}`,
        `五笔：${p.wubi || '—'}　仓颉：${p.cangjie || '—'}　郑码：${p.zhengma || '—'}　四角：${p.sijiao || '—'}`,
      ]
      if (p.variants.length) {
        lines.push('', `异体字 ${p.variants.length} 个：${p.variants.map((v) => v.char).join(' ')}`)
      }
      lines.push('', `⚠️ 以上均为汉典（第三方）编者的判定，字形分析尤其可能与《说文》等传统字书或其他学者不同，须互证。`)
      await log(config, `tool: zdic_char ${char}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 2. 基本 / 详细解释 ────────────────────────────────────────────────────
  tool({
    name: 'zdic_explain',
    description:
      `${CLUSTER.ZDIC} 取某字的**释义**：基本解释（按读音分组的义项与例词）＋详细解释（按词性分组的释义、`
      + '**书证**（古籍原文出处）与例词）。书证是「义」这一维的关键材料——但书证是**节引**，'
      + `引用前须核对原书上下文，不可仅凭此站转引。${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: {
      char: { type: 'string', required: true, description: '一个汉字' },
      citations: { type: 'boolean', description: '是否展开书证原文（默认 true；关掉可显著缩短输出）' },
    },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const html = await zdic.fetchHtml(encoded(char))
      const basic = parseBasic(html)
      const detailed = parseDetailed(html)
      const withCit = args.citations !== false
      const lines = [header(char, '释义'), '']

      lines.push(`── 基本解释（${basic.note || `${basic.groups.length} 组读音`}）`)
      for (const g of basic.groups) {
        lines.push(`◎ ${g.char} ${g.pinyin} ${g.zhuyin}`)
        g.items.forEach((it, i) => lines.push(`  ${i + 1}. ${it.def}${it.example ? `　例如 ${it.example}` : ''}`))
      }

      lines.push('', `── 详细解释（${detailed.note || `${detailed.readings.length} 组读音`}）`)
      for (const r of detailed.readings) {
        lines.push(`◎ ${char} ${r.pinyin}`)
        for (const s of r.sections) {
          lines.push(`  〔${s.pos || '词性未标'}〕`)
          s.items.forEach((it, i) => {
            lines.push(`   ${i + 1}. ${it.def}`)
            if (withCit && it.citations.length) {
              for (const c of it.citations.slice(0, 4)) {
                lines.push(`      书证：「${c.text}」——${c.source}${c.note ? `（${c.note}）` : ''}`)
              }
              if (it.citations.length > 4) lines.push(`      …另有 ${it.citations.length - 4} 条书证`)
            } else if (it.citations.length) {
              lines.push(`      （书证 ${it.citations.length} 条，已折叠）`)
            }
            if (it.examples) lines.push(`      例词：${it.examples}`)
          })
        }
      }
      lines.push('', '⚠️ 义项切分与书证归属均由该站编者整理，可能有误或漏引；书证为节引，须核原书。')
      await log(config, `tool: zdic_explain ${char}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 3. 字书（康熙 / 说文 / 段注 / 国语辞典）────────────────────────────────
  tool({
    name: 'zdic_dictionary',
    description:
      `${CLUSTER.ZDIC} 取传统字书内容：**康熙字典**、**说文解字**、**说文解字注（段玉裁注）**、國語辭典。`
      + '这是「形」「义」两维的传世文献证据（《说文》的部首与说解、段注的引申分析）。'
      + '注意：该站转写可能有讹字；《说文》大小徐本与段注本身也有版本差异，'
      + `引用学术结论时应核对原书或权威点校本。${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: {
      char: { type: 'string', required: true, description: '一个汉字' },
      which: { type: 'string', enum: ['all', 'kangxi', 'shuowen', 'guoyu'], description: '取哪一部，默认 all' },
    },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const html = await zdic.fetchHtml(encoded(char))
      const d = parseDictionaries(html)
      const wanted = args.which && args.which !== 'all' ? [args.which] : ['kangxi', 'shuowen', 'guoyu']
      const lines = [header(char, '传统字书'), '']
      for (const key of wanted) {
        const sec = d[key]
        lines.push(`── ${sec.label}${sec.ref ? `（${sec.ref}）` : ''}${sec.note ? `　${sec.note}` : ''}`)
        if (sec.blocks.length > 1) {
          for (const b of sec.blocks) {
            lines.push(`  ▸ ${b.title}${b.ref ? `　${b.ref}` : ''}`)
            lines.push(b.text.slice(0, 1500) + (b.text.length > 1500 ? '…' : ''))
          }
        } else if (sec.text) {
          lines.push(sec.text.slice(0, 2500) + (sec.text.length > 2500 ? '…' : ''))
        }
        lines.push('')
      }
      lines.push('⚠️ 该站为转写文本，可能有讹字/异体混用；〔康熙字形〕〔说文字形〕表示原为图片字形。')
      lines.push('⚠️ 传统字书的训释是**一家之言**（《说文》亦有大量被后世修正之说），不可当作定论直接引用。')
      await log(config, `tool: zdic_dictionary ${char}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 4. 音韵 ───────────────────────────────────────────────────────────────
  tool({
    name: 'zdic_phonology',
    description:
      `${CLUSTER.ZDIC} 取音韵与方言材料：国际音标、唐代读音、中古音（声母/韵/等/开合）、上古音（黄侃/王力系统）、`
      + '近代音、日语/韩语/越南语读音、各方言（粤/客/潮州等）。这是「音」这一维的取证入口。'
      + `注意：上古音构拟是**学术假说**，各系统分歧很大；方言记音也可能有标音习惯差异。${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: { char: { type: 'string', required: true, description: '一个汉字' } },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const html = await zdic.fetchHtml(encoded(char))
      const p = parsePhonology(html)
      const lines = [header(char, '音韵与方言'), '']
      if (p.note) lines.push(p.note)
      for (const r of p.rows) lines.push(`${r.label}：${r.value}`)
      lines.push('', '⚠️ 上古音/中古音均为构拟与归纳结果，不同学者系统不同；方言记音随记录者而异。')
      lines.push('⚠️ 读音相同/相近**不能**单独证明通假或同字，须与字形、辞例互证。')
      await log(config, `tool: zdic_phonology ${char}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 5. 历史演变路径 ───────────────────────────────────────────────────────
  tool({
    name: 'zdic_evolution',
    description:
      `${CLUSTER.ZDIC} 取该字的**历史字形演变路径**：站点固定的 7 段代表字形链（甲骨文→金文→楚系简帛→说文→`
      + '秦系简牍→隶书→楷书）＋各阶段实例计数与预览＋**历代字形对比**（中国大陆/香港/台湾/日本/韩国）。'
      + '传 `stages` 可再抓取指定阶段（如 jiaguwen）的全部实例，并按 caption 里的分期信息**重排为时间线**。'
      + `用途：为「形」这一维建立从商代到现代的谱系证据。${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: {
      char: { type: 'string', required: true, description: '一个汉字' },
      stages: { type: 'string', description: '要抓全量实例的阶段，逗号分隔：jiaguwen,jinwen,chuwenzi,xiaozhuan,qinwenzi,lishu,chuanchao；传 all 表示全部。省略则只取预览（1 次请求）' },
      limit: { type: 'integer', description: '每个阶段最多列出的实例数，默认 12' },
    },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const html = await zdic.fetchHtml(encoded(char))
      const chain = parseEvolutionChain(html)
      const stages = parseStagePreviews(html)
      const compare = parseGlyphCompare(html)
      const limit = Number.isFinite(args.limit) && args.limit > 0 ? args.limit : 12

      const lines = [header(char, '历史字形演变路径'), '']
      lines.push('── 站点固定演变链（代表字形；**注意该次序非严格年代序**：站点把「说文」排在「秦系简牍」之前）')
      lines.push(chain.map((c) => c.name).join(' → '))
      lines.push('')
      lines.push('── 各阶段实例计数')
      lines.push(stages.map((s) => `${s.name}=${s.count}`).join('　'))
      const total = stages.reduce((n, s) => n + s.count, 0)
      lines.push(`合计 ${total} 例`)
      if (compare.length) {
        lines.push('', '── 字形对比（各地标准字形）')
        lines.push(compare.map((c) => `${c.region}:${c.img ?? '—'}`).join('\n'))
      }

      // 选定要拉全量的阶段
      const requested = String(args.stages ?? '').trim()
      let keys = []
      if (requested === 'all') keys = stages.map((s) => s.key)
      else if (requested) keys = requested.split(',').map((s) => s.trim()).filter(Boolean)
      keys = keys.filter((k) => STAGE_ORDER.includes(k))
      const invalid = requested && requested !== 'all'
        ? requested.split(',').map((s) => s.trim()).filter((s) => s && !STAGE_ORDER.includes(s))
        : []

      const all = []
      if (!keys.length) {
        // 仅预览模式：把预览样本当作时间线输入（站点只给 5 条/阶段）
        for (const s of stages) {
          for (const sample of s.samples) {
            all.push({ stage: s.key, stageCn: s.name, ...sample, defaultPeriod: STAGE_DEFAULT_PERIOD[s.key] })
          }
        }
        lines.push('', '（未指定 stages，以下为站点预览样本；传 stages=all 可拉全量实例）')
      } else {
        if (invalid.length) lines.push(`\n（已忽略无法识别的阶段名：${invalid.join(',')}）`)
        for (const key of keys) {
          const page = await zdic.fetchHtml(encoded(char, `/${key}`))
          const parsed = parseGlyphPage(page, char, key)
          if (parsed.note) lines.push(`⚠️ ${STAGE_CN[key]}：${parsed.note}`)
          for (const it of parsed.items) {
            all.push({ ...it, defaultPeriod: STAGE_DEFAULT_PERIOD[key] })
          }
        }
      }

      lines.push('', '── 按时代重排的时间线')
      const buckets = new Map()
      let untagged = 0
      for (const it of all) {
        const inferred = it.rank === null
        // 未标分期的实例：用**该阶段默认时代**的秩参与排序。
        // （早期版本一律给固定秩 5，会把戰國楚系简帛排到西周金文之前——查「惠」时暴露。）
        const bucketRank = inferred ? (classifyTag(it.defaultPeriod).rank ?? 99) : it.rank
        const label = inferred ? `（未标分期 → 按阶段推断为「${it.defaultPeriod}」）` : it.tag
        if (inferred) untagged += 1
        const key = `${bucketRank}|${label}`
        if (!buckets.has(key)) buckets.set(key, { rank: bucketRank, label, items: [] })
        buckets.get(key).items.push(it)
      }
      for (const b of [...buckets.values()].sort((a, b2) => a.rank - b2.rank)) {
        lines.push(`[${b.rank}] ${b.label}　${b.items.length} 例`)
        for (const it of b.items.slice(0, limit)) {
          const bits = [it.raw ?? it.caption, it.heji ? `合${it.heji}` : null].filter(Boolean)
          lines.push(`    ${bits.join('　')}${it.img ? `　${it.img}` : ''}`)
        }
        if (b.items.length > limit) lines.push(`    …另有 ${b.items.length - limit} 例`)
      }
      if (untagged) {
        lines.push('', `⚠️ 其中 ${untagged} 例站点未给分期/组类标签，上表按**该阶段的默认时代**归类，属推断而非站点标注。`)
      }
      lines.push('')
      lines.push('⚠️ 分期/组类标签与著录号转录均由该站提供，可能有误；「演变链」是站点的编排，不代表学界共识的单一谱系。')
      await log(config, `tool: zdic_evolution ${char} stages=${keys.join('|') || 'preview'} items=${all.length}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 6. 甲骨文著录号（喂给簇 A 的接口）────────────────────────────────────
  tool({
    name: 'zdic_oracle_refs',
    description:
      `${CLUSTER.ZDIC} 取该字在**甲骨文**中的字形实例清单，并把每条 caption 归一成 `
      + '`{旧著录号, 合集号, 组类/分期}`——其中**合集号可直接作为参数喂给簇 A 的 `obi_interpretation`**'
      + '（`name="合集"`, `id=合集号`）去取辞例。另附该字在《甲骨文編》《甲骨文字詁林》等工具书中的页码。'
      + `⚠️ 「该站把某字形归为某今字」只是**该站的判定**，不等于学界共识；合集号转录亦可能有误。`
      + ` ${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: {
      char: { type: 'string', required: true, description: '一个汉字' },
      limit: { type: 'integer', description: '最多列出多少条，默认 30' },
    },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const html = await zdic.fetchHtml(encoded(char, '/jiaguwen'))
      const page = parseGlyphPage(html, char, 'jiaguwen')
      const refs = parseReferences(html)
      const lines = [header(char, '甲骨文字形实例与著录号'), '']
      if (page.note) lines.push(`⚠️ ${page.note}`)
      lines.push(`站点声称实例数：${page.claimed ?? '未知'}，实际解析：${page.items.length}`)
      const heji = [...new Set(page.items.map((i) => i.heji).filter(Boolean))]
      lines.push(`可抽出**合集号 ${heji.length} 个**（约 ${page.items.length ? Math.round(heji.length / page.items.length * 100) : 0}% 的实例带合号）`)
      lines.push('')
      const limit = Number.isFinite(args.limit) && args.limit > 0 ? args.limit : 30
      lines.push('── 逐条（旧著录 / 合号 / 组类或分期 → 可喂 obi_interpretation）')
      for (const it of page.items.slice(0, limit)) {
        const target = it.heji ? ` → obi_interpretation(name="合集", id="${it.heji}")` : ' → 无合号，暂不可接'
        lines.push(`  ${String(it.raw).padEnd(24)} 旧著录=${String(it.legacyRef ?? '—').padEnd(12)} 组类=${it.tag ?? '—'}${target}`)
      }
      if (page.items.length > limit) lines.push(`  …另有 ${page.items.length - limit} 条`)
      if (refs.length) {
        lines.push('', '── 站点给出的工具书页码（二次文献线索，须自行核对）')
        for (const r of refs.slice(0, 12)) lines.push(`  ${r.text}${r.loc ? `　${r.loc}` : ''}`)
      }
      lines.push('', '⚠️ 上述「今字↔甲骨文字形」的对应是该站的判定；合号转录可能有误。')
      lines.push('⚠️ 合号查不到释文只说明**簇 A 语料未覆盖该版**，不构成对该字形归属的否定。')
      await log(config, `tool: zdic_oracle_refs ${char} items=${page.items.length} heji=${heji.length}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 7. 字形取图（SVG→PNG 栅格化）──────────────────────────────────────────
  tool({
    name: 'zdic_glyph_image',
    description:
      `${CLUSTER.ZDIC} 把该站的字形 **SVG 栅格化成 PNG（黑字白底）并落盘**，返回本地路径——`
      + '该路径可**直接作为图片参数喂给簇 A 的 `obi_recognize` / `obi_compare` / `obi_char_search`**'
      + '（算法服务只认位图，实测喂 SVG 会 500 `cannot identify image file`，故必须先栅格化）。'
      + '可取单字楷书，或某阶段（甲骨文/金文/…）的第 N 个实例。'
      + `⚠️ 栅格化只是格式转换，不改变「该字形归属由该站判定」这一事实。${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: {
      char: { type: 'string', required: true, description: '一个汉字' },
      script: { type: 'string', description: '字形阶段：kai(楷书，默认)/jiaguwen/jinwen/chuwenzi/xiaozhuan/qinwenzi/lishu/chuanchao' },
      index: { type: 'integer', description: '该阶段第几个实例（从 0 起），默认 0' },
      size: { type: 'integer', description: '输出边长像素，默认 256' },
      out_path: { type: 'string', description: '保存路径；省略则存到配置的 imageDir' },
    },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const script = String(args.script ?? 'kai').trim() || 'kai'
      const index = Number.isFinite(args.index) ? args.index : 0
      const size = Number.isFinite(args.size) && args.size > 0 ? args.size : 256

      let svgUrl
      let caption = null
      if (script === 'kai') {
        const p = parseProfile(await zdic.fetchHtml(encoded(char)))
        if (!p.codePoint) throw new Error(`未能取到「${char}」的码位，无法定位楷书字形`)
        svgUrl = `https://img.zdic.net/kai/cn/${p.codePoint}.svg`
      } else {
        if (!STAGE_ORDER.includes(script)) {
          throw new Error(`未知字形阶段「${script}」；可用：kai,${STAGE_ORDER.join(',')}`)
        }
        const page = await zdic.fetchHtml(encoded(char, `/${script}`))
        const parsed = parseGlyphPage(page, char, script)
        if (!parsed.items.length) throw new Error(`「${char}」的「${STAGE_CN[script]}」阶段没有字形实例（或站点未直出）`)
        if (index >= parsed.items.length) throw new Error(`索引越界：该阶段仅 ${parsed.items.length} 例（index=${index}）`)
        const item = parsed.items[index]
        svgUrl = item.img.startsWith('//') ? `https:${item.img}` : item.img
        caption = item.raw
      }

      const svgBuf = await zdic.fetchImage(svgUrl)
      const rendered = rasterizeSvg(svgBuf.toString('utf8'), { size, supersample: 3 })
      const dir = config.imageDir ? resolve(config.imageDir) : join(tmpdir(), 'dsh-obi-images')
      await mkdir(dir, { recursive: true })
      const name = `zdic_${char}_${script}_${index}_${size}.png`
      const target = args.out_path ? resolve(args.out_path) : join(dir, name)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, rendered.png)

      const lines = [
        header(char, `字形栅格化（${script === 'kai' ? '楷书' : STAGE_CN[script]} #${index}）`),
        '',
        `已保存：${target}`,
        `尺寸：${rendered.width}×${rendered.height}　大小：${rendered.png.length} 字节　渲染：${rendered.stats.paths} 条路径 / ${rendered.stats.edges} 边`,
        `SVG 来源：${svgUrl}`,
        caption ? `该实例 caption：${caption}` : '（楷书为站点标准字形，无著录信息）',
      ]
      if (rendered.warnings.length) lines.push('', `⚠️ 渲染告警：${rendered.warnings.join('；')}`)
      lines.push('', '下一步（跨簇）：把上面的路径作为 image 传 `obi_recognize`，可与该站的字形归属做独立比对。')
      lines.push('⚠️ 即便簇 A 的识别结果与该站一致，也只是两个来源一致，不构成证明。')
      await log(config, `tool: zdic_glyph_image ${char}/${script}#${index} -> ${target} (${rendered.png.length}B)`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 8. 形音类聚（候选扩展）───────────────────────────────────────────────
  tool({
    name: 'zdic_related',
    description:
      `${CLUSTER.ZDIC} 取该字的**形音类聚**：同音字（读音相同或相近）、同部首字、异体字。`
      + '用途：在「形」维（同部首→形类）与「音」维（同音→通假候选）上扩展待查候选，避免只盯着一个字。'
      + `⚠️ 同音/同部首**只是候选线索**，绝不等于同字或通假关系；异体字的认定也可能与该站不同。${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: { char: { type: 'string', required: true, description: '一个汉字' } },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const html = await zdic.fetchHtml(encoded(char))
      const rel = parseRelated(html)
      const p = parseProfile(html)
      const vg = parseVariantGlyphs(html)
      const lines = [
        header(char, '形音类聚'),
        '',
        `部首：${p.radical || '—'}（部外 ${p.radicalExtra || '—'} 画）`,
        `异体字（${p.variants.length || vg.length}）：${(p.variants.length ? p.variants.map((v) => v.char) : vg.map((v) => v.char)).join(' ') || '—'}`,
        '',
        `同部首（${rel.sameRadical.length}，站点最多列若干）：`,
        `  ${rel.sameRadical.map((r) => r.char).join(' ')}`,
        '',
        `同音/音近（${rel.homophones.length}）：`,
        `  ${rel.homophones.map((r) => r.char).join(' ')}`,
        '',
        '⚠️ 这些只是**候选池**：同部首 ≠ 同字，同音 ≠ 通假。必须回到字形与辞例验证。',
      ]
      await log(config, `tool: zdic_related ${char}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 9. sitemap 枚举（合规批量入口）───────────────────────────────────────
  tool({
    name: 'zdic_sitemap',
    description:
      `${CLUSTER.ZDIC} 读官方 sitemap 列出可抓页面（**这是本站唯一合规的批量枚举入口**）。`
      + '`index` 返回全部分片 URL；给定 `part`（如 chars_1）则列出该分片内的字符页 URL。'
      + '用途：批量构建字表/离线语料时，避免去调站点的搜索接口（其 `/api/` 被 robots 禁止，本工具**不会**碰）。'
      + ` ${CLUSTER_NOTE.ZDIC} ${DOUBT}`,
    parameters: {
      part: { type: 'string', description: '分片名，如 chars_1 / indices / static；省略则只列出分片清单' },
      script: { type: 'string', enum: ['hans', 'hant'], description: '简/繁入口，默认 hans' },
      limit: { type: 'integer', description: '最多列出多少条，默认 40' },
    },
    async execute(args) {
      const indexXml = await zdic.fetchHtml(SITEMAP_INDEX)
      const maps = parseSitemapIndex(indexXml)
      const lines = [`【簇B·汉典 zdic.net】sitemap 枚举`, `来源：${SITEMAP_INDEX}`, '']
      if (!args.part) {
        lines.push(`分片清单（${maps.length} 个）：`)
        maps.forEach((m) => lines.push(`  ${m}`))
        lines.push('', '用法：传 part="chars_1" 列出该分片内的字符页（每分片约 4 万条 URL）。')
        lines.push('⚠️ 站点 sitemap 可能滞后：实测 sitemap_indices.xml 里 214 条 /hans/bs/N/ 已全部 404，抓前应抽样验证。')
        await log(config, 'tool: zdic_sitemap (index)')
        return { text: clip(lines.join('\n'), config) }
      }
      const part = String(args.part).replace(/[^A-Za-z0-9_-]/g, '')
      const target = maps.find((m) => m.endsWith(`${part}.xml`))
      if (!target) throw new Error(`sitemap 分片「${part}」不存在；可选：${maps.map((m) => m.split('/').pop()).join(', ')}`)
      assertRobotsAllowed(target)
      const xml = await zdic.fetchHtml(target)
      const urls = parseSitemapUrls(xml, args.script === 'hant' ? 'hant' : 'hans')
      const limit = Number.isFinite(args.limit) && args.limit > 0 ? args.limit : 40
      lines.push(`分片 ${target}：命中 ${urls.length} 条（script=${args.script ?? 'hans'}）`)
      for (const u of urls.slice(0, limit)) lines.push(`  ${u}`)
      if (urls.length > limit) lines.push(`  …另有 ${urls.length - limit} 条`)
      lines.push('', '⚠️ 批量抓取请保持间隔（本工具默认 ≥350ms 串行）并利用本地缓存；不要并发轰炸。')
      await log(config, `tool: zdic_sitemap ${part} -> ${urls.length}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })

  // ── 10. 跨簇桥接（不属于任一簇；需两簇同时在位才有意义）────────────────────
  if (helpers.enableBridge === false) {
    // 簇 A 未开启时，桥接工具无法取辞例/做识别，注册它只会误导，故不注册
  } else {
  tool({
    name: 'crosscheck_zdic_obi',
    description:
      `${CLUSTER.BRIDGE} 跨簇并列核对：给定一个今字，先用**簇 B** 取该站认定的甲骨文著录号（合集号），`
      + '再用**簇 A** 的释文接口逐个取辞例，输出对照表（该版有无释文、释文是否真的出现该字、出现在什么句子里）；'
      + '并可选把该站甲骨文字形栅格化后交给**簇 A** 做识别，看两源是否指向同一个字。'
      + `**本工具只做搬运与并列呈现，不产生结论。** 两源一致只提高可信度，仍不构成证明；`
      + '且两源可能同源于同一错误（如同一底本转录）。'
      + ` ${CLUSTER_NOTE.BRIDGE} ${DOUBT}`,
    parameters: {
      char: { type: 'string', required: true, description: '一个汉字（今字）' },
      limit: { type: 'integer', description: '最多核对多少个合集号，默认 8（每个都会请求簇 A）' },
      glyph_checks: { type: 'integer', description: '额外取前 N 个甲骨文字形做栅格化+簇 A 识别，默认 2，传 0 关闭' },
    },
    async execute(args) {
      const char = requireSingleChar(args.char)
      const limit = Number.isFinite(args.limit) && args.limit > 0 ? args.limit : 8
      const glyphChecks = Number.isFinite(args.glyph_checks) && args.glyph_checks >= 0 ? args.glyph_checks : 2

      const html = await zdic.fetchHtml(encoded(char, '/jiaguwen'))
      const page = parseGlyphPage(html, char, 'jiaguwen')
      const withHeji = page.items.filter((i) => i.heji)
      const unique = []
      const seen = new Set()
      for (const it of withHeji) {
        if (seen.has(it.heji)) continue
        seen.add(it.heji)
        unique.push(it)
      }

      const lines = [
        `【跨簇桥接·不属于任一簇】「${char}」的 zdic↔obi 并列核对`,
        `桥 A 端（簇B）：${encoded(char, '/jiaguwen')}`,
        `桥 B 端（簇A）：obi_interpretation(name="合集", id=…)`,
        '',
        `簇B 给出甲骨文实例 ${page.items.length} 例，其中带合集号 ${unique.length} 个（去重）；本次核对前 ${Math.min(limit, unique.length)} 个。`,
        '',
        '── 逐条对照',
      ]

      let hasText = 0
      let containsChar = 0
      let checked = 0
      const rows = []
      for (const it of unique.slice(0, limit)) {
        let texts = []
        let err = ''
        try {
          const res = await obiPost(config, '/api/retrieval/interpretation-text', { name: '合集', id: it.heji })
          const data = dataOf(res)
          const block = data?.interpretation && !Array.isArray(data.interpretation) ? data.interpretation : data
          const raw = Array.isArray(block?.interpretation) ? block.interpretation : []
          texts = raw.map((l) => (Array.isArray(l)
            ? l.map((tk) => (typeof tk === 'string' ? tk : (tk?.tag ?? tk?.Tag ?? ''))).join('')
            : stripTags(String(l))))
        } catch (error) {
          err = error.message
        }
        checked += 1
        if (texts.length) hasText += 1
        const hit = texts.find((t) => t.includes(char))
        if (hit) containsChar += 1
        rows.push({ heji: it.heji, group: it.tag, texts, hit, err })
        const verdict = err ? `请求失败（${err.slice(0, 60)}）`
          : texts.length === 0 ? '簇A 语料内无此版释文（**不构成否定**）'
            : hit ? `★释文含「${char}」` : '有释文但未出现该字'
        lines.push(`  合${String(it.heji).padEnd(6)} [${(it.tag ?? '分期未见').padEnd(4)}] 旧著录=${String(it.legacyRef ?? '—').padEnd(12)} ${verdict}`)
        if (hit) lines.push(`        「${hit.slice(0, 70)}${hit.length > 70 ? '…' : ''}」`)
        else if (texts.length) lines.push(`        「${texts[0].slice(0, 70)}${texts[0].length > 70 ? '…' : ''}」`)
      }

      lines.push('', '── 统计（仅本次抽样的口径）')
      lines.push(`  核对 ${checked} 个合号：簇A 有释文 ${hasText} 个（${checked ? Math.round(hasText / checked * 100) : 0}%），其中释文含「${char}」${containsChar} 个（${checked ? Math.round(containsChar / checked * 100) : 0}%）`)

      // 字形轴的交叉验证
      if (glyphChecks > 0 && page.items.length) {
        lines.push('', `── 字形轴：簇B 字形 → 栅格化 → 簇A 识别（前 ${Math.min(glyphChecks, page.items.length)} 例）`)
        const dir = config.imageDir ? resolve(config.imageDir) : join(tmpdir(), 'dsh-obi-images')
        await mkdir(dir, { recursive: true })
        for (let i = 0; i < Math.min(glyphChecks, page.items.length); i += 1) {
          const it = page.items[i]
          try {
            const url = it.img.startsWith('//') ? `https:${it.img}` : it.img
            const svg = (await zdic.fetchImage(url)).toString('utf8')
            const rendered = rasterizeSvg(svg, { size: 256, supersample: 3 })
            const file = join(dir, `zdic_${char}_jiaguwen_${i}_xcheck.png`)
            await writeFile(file, rendered.png)
            const cands = dataOf(await obiPost(config, '/api/recognize/glyph-matching-single',
              { image_base64: `data:image/png;base64,${rendered.png.toString('base64')}` }))
            const top = Array.isArray(cands) ? cands.slice(0, 3) : []
            const topStr = top.map((c) => {
              const han = c.infos?.['漢字（简）'] ?? c.infos?.['漢字（繁）'] ?? '暂无'
              return `${stripTags(c.code)}[${c.score}]${han}`
            }).join('  ')
            const isHit = top.some((c) => {
              const han = c.infos?.['漢字（简）'] ?? c.infos?.['漢字（繁）']
              return han === char
            })
            lines.push(`  #${i} ${String(it.raw).padEnd(24)} → ${isHit ? '★top3 含该字' : 'top3 未见该字'}　${topStr || '（无候选）'}`)
            lines.push(`      图片：${file}`)
          } catch (error) {
            lines.push(`  #${i} ${it.raw} → 失败：${error.message.slice(0, 80)}`)
          }
        }
      }

      lines.push('', '── 使用这一结果时必须注意')
      lines.push('  1. 「一致」只说明两个来源指向同一结论，**不是证明**；两源也可能同源于同一错误。')
      lines.push('  2. 「簇A 无释文」只说明其语料未覆盖该版，**不构成对该字形归属的否定**。')
      lines.push('  3. 若两源冲突，应如实报告冲突，并检查是否分期/异体/转录差异所致，不得择一而从。')
      lines.push('  4. 上述合号与字形归属均来自簇B（第三方站点）的转录，未经核对原拓。')
      await log(config, `tool: crosscheck_zdic_obi ${char} checked=${checked} text=${hasText} hit=${containsChar}`)
      return { text: clip(lines.join('\n'), config) }
    },
  })
  }

  return disposers
}

export { ZDIC_ORIGIN }
