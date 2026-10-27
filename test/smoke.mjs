/**
 * 插件冒烟测试：用 mock 的 cordis 上下文加载插件，检查注册契约，并真实调用若干 obi_* 工具。
 *
 *   node test/smoke.mjs            # 全部检查（含联网调用算法服务）
 *   node test/smoke.mjs --offline  # 只做注册契约检查，不发网络请求
 */

import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply, Config, inject, name as pluginName } from '../lib/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = resolve(HERE, '..')
const WORKSPACE = resolve(PLUGIN_DIR, '..')
const OFFLINE = process.argv.includes('--offline')

const IMAGE_A = join(WORKSPACE, '1-诂林2327-og0wxgpr27.png')
const IMAGE_B = join(WORKSPACE, '2-合16229-9we6ac4b7k.png')
const GOOD_HASH = 'bmrfvifjzieqejoazrmvxbuolwmh.jpg' // 服务端资源目录实测可取
const CDN_HASH = 'cdmwxggkiewgmdugongjpslerbya.jpg' // /images/ 404，但文献 CDN 可取（分桶 0053）
const BAD_HASH = 'qqqqqqqqqqqqqqqqqqqqqqqqqqqq.jpg' // 两条通道都不存在

const LOG_FILE = join(HERE, 'smoke.log')
const IMAGE_DIR = join(HERE, 'smoke-images')
const ZDIC_CACHE = join(HERE, 'smoke-zdic-cache')

let passed = 0
let failed = 0
function check(label, condition, extra = '') {
  if (condition) {
    passed += 1
    console.log(`[PASS] ${label}${extra ? ` — ${extra}` : ''}`)
  } else {
    failed += 1
    console.log(`[FAIL] ${label}${extra ? ` — ${extra}` : ''}`)
  }
}

// ---------------------------------------------------------------------------
// mock cordis 上下文
// ---------------------------------------------------------------------------
const registeredTools = []
const registeredSkills = []
const effects = []
const ctx = {
  tools: { register: (definition) => { registeredTools.push(definition); return () => {} } },
  skills: { register: (skill) => { registeredSkills.push(skill); return () => {} } },
  effect: (callback, label) => { const disposer = callback(); effects.push({ label, disposer }); return () => {} },
}

rmSync(LOG_FILE, { force: true })
rmSync(IMAGE_DIR, { recursive: true, force: true })

// ---------------------------------------------------------------------------
// 1) 注册契约
// ---------------------------------------------------------------------------
console.log('== 注册契约 ==')
check('插件名 / inject', pluginName === 'obi-toolchain' && inject.includes('tools') && inject.includes('skills'), `${pluginName} inject=${inject.join(',')}`)
check('Config schema 可校验空配置', typeof Config === 'function' || typeof Config === 'object')

const config = Config({})
check('Config 默认值生效', config.baseUrl.includes('obi-gateway.example.com') && config.hashNameMode === 'path' && config.registerTools === true)

apply(ctx, { ...config, logFile: LOG_FILE, imageDir: IMAGE_DIR, zdicCacheDir: ZDIC_CACHE })

check('注册了 10 个簇A obi_* 工具', registeredTools.filter((t) => t.name.startsWith('obi_')).length === 10, registeredTools.map((t) => t.name).join(', '))
check('注册了 9 个簇B zdic_* 工具', registeredTools.filter((t) => t.name.startsWith('zdic_')).length === 9)
check('注册了 1 个跨簇桥接工具', registeredTools.filter((t) => t.name.startsWith('crosscheck_')).length === 1)
check('工具名唯一', new Set(registeredTools.map((t) => t.name)).size === registeredTools.length)
check('每个工具都有 description / parameters / output', registeredTools.every((t) =>
  typeof t.description === 'string' && t.description.length > 20 &&
  t.parameters?.type === 'object' && typeof t.parameters.properties === 'object' &&
  t.output?.schema?.required?.includes('text') && typeof t.output.render === 'function'))
// ── 分簇标注与怀疑原则必须注入到**每一个**工具的 description ──────────────
const doubtKey = '结果仅为线索'
const OBI_TOOLS = ['obi_classify', 'obi_recognize', 'obi_radical', 'obi_compare', 'obi_char_search',
  'obi_image_search', 'obi_text_search', 'obi_interpretation', 'obi_get_image', 'obi_detect']
const ZDIC_TOOLS = ['zdic_char', 'zdic_explain', 'zdic_dictionary', 'zdic_phonology', 'zdic_evolution',
  'zdic_oracle_refs', 'zdic_glyph_image', 'zdic_related', 'zdic_sitemap']

check('每个工具 description 都带分簇标注', registeredTools.every((t) =>
  t.description.startsWith('[簇A·甲骨文算法服务]') || t.description.startsWith('[簇B·汉典站点]')
  || t.description.startsWith('[跨簇桥接·不属于任一簇]')),
  registeredTools.filter((t) => !t.description.startsWith('[')).map((t) => t.name).join(',') || '（全部合规）')
check('每个工具 description 都注入怀疑原则', registeredTools.every((t) => t.description.includes(doubtKey)),
  registeredTools.filter((t) => !t.description.includes(doubtKey)).map((t) => t.name).join(',') || '（全部合规）')
check('簇A 工具标注为簇A', OBI_TOOLS.every((n) => registeredTools.find((t) => t.name === n)?.description.includes('[簇A·甲骨文算法服务]')))
check('簇B 工具标注为簇B', ZDIC_TOOLS.every((n) => registeredTools.find((t) => t.name === n)?.description.includes('[簇B·汉典站点]')))
check('桥接工具明确标注「不属于任一簇」+「不产生结论」', (() => {
  const d = registeredTools.find((t) => t.name === 'crosscheck_zdic_obi')?.description ?? ''
  return d.includes('不属于任一簇') && d.includes('不产生结论')
})())

check('注册了 2 个技能（两簇各一份）', registeredSkills.length === 2, registeredSkills.map((s) => s.name).join(','))
check('技能名正确', registeredSkills.map((s) => s.name).sort().join(',') === 'obi-agent-toolchain,zdic-toolchain')

const skill = registeredSkills.find((s) => s.name === 'obi-agent-toolchain')
const zdicSkill = registeredSkills.find((s) => s.name === 'zdic-toolchain')
const skillText = skill?.content ?? ''
const zdicSkillText = zdicSkill?.content ?? ''
check('技能正文非空且含关键小节', typeof skillText === 'string' && skillText.length > 5000 && skillText.includes('长程推理链路'))
check('簇A 技能含分簇声明与怀疑原则', skillText.includes('互不相同的簇') && skillText.includes('单一来源不定论'))
check('簇B 技能正文非空且含站点合规说明', zdicSkillText.length > 3000 && zdicSkillText.includes('robots'))
check('簇B 技能含同一份怀疑原则', zdicSkillText.includes('单一来源不定论') && zdicSkillText.includes('主动找反证'))
check('技能带 source（注册契约必填，缺了消费方会报错）', registeredSkills.every((s) => typeof s.source === 'string' && s.source.length > 0), String(skill?.source))
check('技能 resourceBase 指向真实目录', registeredSkills.every((s) => s.resourceBase?.kind === 'directory' && existsSync(s.resourceBase.path)),
  registeredSkills.map((s) => s.resourceBase?.path).join(' | '))
check('簇A 技能目录内带齐三件套', ['SKILL.md', 'obi_tools.py', 'rubbing_abbr.md'].every((f) => existsSync(join(skill.resourceBase.path, f))))
check('技能 invocation 允许模型与用户调用', registeredSkills.every((s) => s.invocation?.modelInvocable === true && s.invocation?.userInvocable === true))
check('apply 注册了可释放的 effect（2 工具簇 + 2 技能）', effects.length === 4 && effects.every((e) => typeof e.disposer === 'function'), `effects=${effects.map((e) => e.label).join(' / ')}`)

const byName = new Map(registeredTools.map((t) => [t.name, t]))
check('工具集完整', ['obi_classify', 'obi_recognize', 'obi_radical', 'obi_compare', 'obi_char_search',
  'obi_image_search', 'obi_text_search', 'obi_interpretation', 'obi_get_image', 'obi_detect']
  .every((n) => byName.has(n)))

// 诊断日志是 fire-and-forget 的异步写，给它一拍
await new Promise((done) => setTimeout(done, 200))
check('日志文件已写入（可诊断加载）', existsSync(LOG_FILE) && readFileSync(LOG_FILE, 'utf8').includes('apply:'),
  existsSync(LOG_FILE) ? readFileSync(LOG_FILE, 'utf8').trim().split('\n').length + ' 行' : '未生成')

// ---------------------------------------------------------------------------
// 2) 真实调用（需要网络）
// ---------------------------------------------------------------------------
async function call(name, args, exec = { signal: undefined }) {
  const definition = byName.get(name)
  const value = await definition.execute(args, exec)
  const blocks = definition.output.render(args, value)
  return { value, blocks }
}

if (OFFLINE) {
  console.log('\n（--offline：跳过联网调用检查）')
} else {
  console.log('\n== 真实调用 ==')
  check('测试图存在', existsSync(IMAGE_A) && existsSync(IMAGE_B))

  try {
    const { value, blocks } = await call('obi_classify', { image: IMAGE_A })
    check('obi_classify（本地路径 → data URL）', value.text.includes('摹本') && blocks[0].type === 'text', value.text)
  } catch (error) { check('obi_classify', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_radical', { image: IMAGE_A })
    check('obi_radical 返回「行 + 牛」', value.text.includes('行') && value.text.includes('牛'), value.text.split('\n')[0])
  } catch (error) { check('obi_radical', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_compare', { image1: IMAGE_A, image2: IMAGE_A })
    check('obi_compare 自比基线 = 0', value.text.includes('distance=0'), value.text.split('\n')[0])
  } catch (error) { check('obi_compare 自比', false, String(error).slice(0, 160)) }

  try {
    // 混合入参形式（本地路径 + 哈希名）：服务端拒绝混用，插件应自动统一
    const { value } = await call('obi_compare', { image1: IMAGE_A, image2: GOOD_HASH })
    check('obi_compare 混用入参自动统一', /distance=0\.\d+/.test(value.text), value.text.split('\n')[0])
  } catch (error) { check('obi_compare 混用入参', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_recognize', { image: IMAGE_A, include_qpc: true })
    check('obi_recognize + qpc 同字分组', value.text.includes('U60D25') && value.text.includes('2610A'), value.text.split('\n').slice(0, 2).join(' | '))
  } catch (error) { check('obi_recognize', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_image_search', { image: IMAGE_A, top_k: 2 })
    check('obi_image_search 返回文档/页码/哈希名', value.text.includes('甲骨文字诂林3') && value.text.includes('score='), value.text.split('\n')[0])
  } catch (error) { check('obi_image_search', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_text_search', { query: '字从行从牛', top_k: 5 })
    check('obi_text_search 命中诂林条目', value.text.includes('从行') && value.text.includes('牛'), value.text.split('\n')[0])
  } catch (error) { check('obi_text_search', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_interpretation', { name: '合集', id: '1' })
    // 实测形态：data.interpretation = { name, interpretation: [释文…], retrieval: [] }
    const hasLines = value.text.includes('释文') && /\n1\.\s/.test(`\n${value.text}`)
    check('obi_interpretation 解析出对象形态的释文（曾经 100% 误判为「库内无释文」）', hasLines,
      value.text.split('\n').slice(0, 2).join(' | '))
  } catch (error) { check('obi_interpretation', false, String(error).slice(0, 160)) }

  try {
    // id 传空串 ⇒ 释文模糊检索模式；实测形态 retrieval=[{collection,text}…]
    const { value } = await call('obi_interpretation', { name: '受年', id: '' })
    const ok = value.text.includes('模糊匹配') && /【合/.test(value.text)
    check('obi_interpretation 模糊检索模式（id=""）渲染出 collection', ok, value.text.split('\n').slice(0, 3).join(' | '))
  } catch (error) { check('obi_interpretation 模糊检索', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_get_image', { hash_name: GOOD_HASH })
    const saved = value.text.split('\n')[0].replace('已保存：', '')
    check('obi_get_image 落盘成功', existsSync(saved), `${value.text.split('\n')[1]}`)
  } catch (error) { check('obi_get_image', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_get_image', { hash_name: CDN_HASH })
    const saved = value.text.split('\n')[0].replace('已保存：', '')
    check('obi_get_image 文献 CDN 回退落盘',
      existsSync(saved) && value.text.includes('aigc-static.jgw.qq.com'),
      value.text.split('\n')[2])
  } catch (error) { check('obi_get_image 文献 CDN 回退落盘', false, String(error).slice(0, 160)) }

  try {
    await call('obi_get_image', { hash_name: BAD_HASH })
    check('不存在的哈希名报错可读', false, '居然成功了')
  } catch (error) {
    check('不存在的哈希名报错可读', String(error).includes('图片不可取'), String(error).slice(0, 120))
  }

  try {
    const { value } = await call('obi_char_search', { image: IMAGE_A })
    const sections = ['组类分布', '含本字的辞例', '库内字头码', '形近邻域'].filter((s) => value.text.includes(s))
    check('obi_char_search 输出被裁剪到上限内', value.text.length <= config.maxResultChars + 200 && value.text.includes('形近邻域'),
      `${value.text.length} 字符；段落=${sections.join('/')}`)
  } catch (error) { check('obi_char_search', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('obi_detect', { image: IMAGE_B, mode: '摹本' })
    check('obi_detect 返回检测框', value.text.includes('box='), value.text.split('\n')[0])
  } catch (error) { check('obi_detect', false, String(error).slice(0, 160)) }

  try {
    await call('obi_classify', { image: 'not-a-real-input' })
    check('非法图片入参报错', false, '居然成功了')
  } catch (error) {
    check('非法图片入参报错可读', String(error).includes('无法识别的图片输入'), String(error).slice(0, 80))
  }

  // ── 簇 B（汉典 zdic.net）────────────────────────────────────────────────
  console.log('\n== 簇B 真实调用（汉典站点）==')

  try {
    const { value } = await call('zdic_char', { char: '好' })
    // 输出头用的是「【簇B·汉典 zdic.net】」（站点名），描述里的分簇标注是「[簇B·汉典站点]」，两者不同
    const ok = value.text.includes('【簇B·汉典 zdic.net】') && value.text.includes('女') && value.text.includes('597D')
    check('zdic_char 取字头档案（部首/统一码）', ok, value.text.split('\n').slice(0, 5).join(' | ').slice(0, 160))
    check('zdic_char 输出标注来源簇且非定论', value.text.includes('第三方') || value.text.includes('非定论'))
  } catch (error) { check('zdic_char', false, String(error).slice(0, 160)) }

  try {
    const { value } = await call('zdic_evolution', { char: '好' })
    const ok = value.text.includes('甲骨文') && value.text.includes('金文') && value.text.includes('楷书')
    check('zdic_evolution 取到演变链（甲骨文→…→楷书）', ok, value.text.split('\n').slice(2, 4).join(' | ').slice(0, 160))
    check('zdic_evolution 提示该站次序非严格年代序', value.text.includes('非严格年代序'))
  } catch (error) { check('zdic_evolution', false, String(error).slice(0, 160)) }

  let hejiFromZdic = null
  try {
    const { value } = await call('zdic_oracle_refs', { char: '好', limit: 5 })
    const m = /合(\d+)/.exec(value.text)
    hejiFromZdic = m?.[1] ?? null
    check('zdic_oracle_refs 抽出合集号', Boolean(hejiFromZdic), `首个合号=${hejiFromZdic}`)
    check('zdic_oracle_refs 给出可喂 obi_interpretation 的调用式', value.text.includes('obi_interpretation(name="合集"'))
  } catch (error) { check('zdic_oracle_refs', false, String(error).slice(0, 160)) }

  // 跨簇通路 1：zdic 出的合号 → obi 取辞例
  if (hejiFromZdic) {
    try {
      const { value } = await call('obi_interpretation', { name: '合集', id: hejiFromZdic })
      check(`跨簇通路1：合${hejiFromZdic} → obi_interpretation（簇A）`,
        value.text.includes('释文') || value.text.includes('库内无释文'), value.text.split('\n')[0].slice(0, 100))
    } catch (error) { check('跨簇通路1', false, String(error).slice(0, 160)) }
  }

  // 跨簇通路 2：zdic 字形 SVG → 栅格化 → obi 识别
  let glyphPath = null
  try {
    const { value } = await call('zdic_glyph_image', { char: '好', script: 'jiaguwen', index: 0 })
    glyphPath = /已保存：(.+)/.exec(value.text)?.[1]?.trim() ?? null
    check('zdic_glyph_image 栅格化并落盘', Boolean(glyphPath) && existsSync(glyphPath), glyphPath ?? value.text.slice(0, 120))
    check('zdic_glyph_image 无渲染告警', !value.text.includes('渲染告警'), value.text.includes('渲染告警') ? '有告警' : '')
  } catch (error) { check('zdic_glyph_image', false, String(error).slice(0, 160)) }

  if (glyphPath) {
    try {
      const { value } = await call('obi_classify', { image: glyphPath })
      check('跨簇通路2a：栅格化字形被簇A 判为「摹本单字」', value.text.includes('摹本'), value.text.split('\n')[0])
      const rec = await call('obi_recognize', { image: glyphPath })
      check('跨簇通路2b：簇A 识别该字形 top1 = 好', rec.value.text.includes('好'), rec.value.text.split('\n').slice(1, 3).join(' | ').slice(0, 160))
    } catch (error) { check('跨簇通路2', false, String(error).slice(0, 160)) }
  }

  // 桥接工具（真实跑一次，limits 调到最小以避免过多请求）
  try {
    const { value } = await call('crosscheck_zdic_obi', { char: '好', limit: 3, glyph_checks: 1 })
    check('crosscheck_zdic_obi 输出并列对照表', value.text.includes('逐条对照') && value.text.includes('统计'))
    check('crosscheck_zdic_obi 声明只搬运不产生结论', value.text.includes('不是证明') || value.text.includes('不构成证明'))
    check('crosscheck_zdic_obi 区分「未命中」与「否定」', value.text.includes('不构成') && value.text.includes('否定'))
  } catch (error) { check('crosscheck_zdic_obi', false, String(error).slice(0, 200)) }

  // robots 合规：绝不碰站点接口
  try {
    await call('zdic_char', { char: '好好' })
    check('多字入参被拒绝', false, '居然成功了')
  } catch (error) {
    check('多字入参被拒绝且提示清晰', String(error).includes('需要一个汉字'), String(error).slice(0, 80))
  }

  // 取消信号必须传播到簇B 的站点抓取（zdic 工具的 execute 也要进 AsyncLocalStorage）
  // 用一个几乎不可能已被缓存的字，配一个已中止的 signal：不传播的话会真的联网成功
  try {
    await call('zdic_char', { char: '龘' }, { signal: AbortSignal.abort() })
    check('簇B 工具传播 exec.signal（中止的 signal 应导致失败）', false, '居然成功了 —— 取消信号未传播')
  } catch (error) {
    check('簇B 工具传播 exec.signal（中止的 signal 导致失败）',
      /abort/i.test(String(error)), String(error).slice(0, 140))
  }
}

console.log(`\n==== ${passed} passed, ${failed} failed ====`)
process.exit(failed ? 1 : 0)
