/**
 * 离线解析器自检：直接喂本地留档 HTML，不访问网络。
 * 用法：node test/zdic-parse.test.mjs
 */
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  parseProfile, parseBasic, parseDetailed, parseDictionaries, parsePhonology,
  parseEvolutionChain, parseGlyphCompare, parseVariantGlyphs, parseStagePreviews,
  parseGlyphPage, parseReferences, parseRelated, parseCaption, assertRobotsAllowed, cleanText,
} from '../lib/zdic.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ARCHIVE = join(HERE, '..', '..', 'zdic_probe', 'out')
const detailPath = join(ARCHIVE, 'hao_full.html')
const jgwPath = join(ARCHIVE, 'hao_jiaguwen.decoded.html')

let pass = 0
let fail = 0
const check = (label, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  ✓ ${label}`) }
  else { fail += 1; console.log(`  ✗ ${label}${detail ? `  ← ${detail}` : ''}`) }
}

if (!existsSync(detailPath)) {
  console.error(`缺少留档 ${detailPath}——先从 zdic_probe 目录跑一次 probe10.mjs 生成。`)
  process.exit(2)
}

const html = await readFile(detailPath, 'utf8')
const jgw = existsSync(jgwPath) ? await readFile(jgwPath, 'utf8') : null

console.log('\n【1】字头档案 parseProfile')
const profile = parseProfile(html)
console.log('   ', JSON.stringify({ pinyin: profile.pinyin, radical: profile.radical, code: profile.codePoint, wubi: profile.wubi, sijiao: profile.sijiao, variants: profile.variants.length }))
check('char=好', profile.char === '好', profile.char)
check('拼音含 hǎo/hào', /hǎo/.test(profile.pinyin) && /hào/.test(profile.pinyin), profile.pinyin)
check('部首=女', profile.radical === '女', profile.radical)
check('部外=3 总笔画=6', profile.radicalExtra === '3' && profile.strokes === '6', `${profile.radicalExtra}/${profile.strokes}`)
check('Unicode 码位=597D', profile.codePoint === '597D', profile.codePoint)
check('笔顺=531521', profile.strokeOrder === '531521', profile.strokeOrder)
check('结构=左右结构', profile.structure === '左右结构', profile.structure)
check('字形分析含「从女、从子」', /从女/.test(profile.analysis), profile.analysis)
check('五笔=vbg', profile.wubi === 'vbg', profile.wubi)
check('仓颉=vnd', profile.cangjie === 'vnd', profile.cangjie)
check('四角号码=47447', profile.sijiao === '47447', profile.sijiao)
check('异体字 7 个', profile.variants.length === 7, String(profile.variants.length))
check('有发音 mp3', profile.audio.length > 0, String(profile.audio.length))

console.log('\n【2】基本解释 parseBasic')
const basic = parseBasic(html)
console.log('   ', `${basic.groups.length} 组读音：` + basic.groups.map((g) => `${g.pinyin}(${g.items.length}义)`).join(' '))
check('2 组读音', basic.groups.length === 2, String(basic.groups.length))
check('第一组 9 个义项', basic.groups[0]?.items.length === 9, String(basic.groups[0]?.items.length))
check('义项含「优点多或使人满意」', /优点多/.test(basic.groups[0]?.items[0]?.def ?? ''), basic.groups[0]?.items[0]?.def)
check('义项带例词', /～人/.test(basic.groups[0]?.items[0]?.example ?? ''), basic.groups[0]?.items[0]?.example)

console.log('\n【3】详细解释 parseDetailed')
const detailed = parseDetailed(html)
const posList = detailed.readings.flatMap((r) => r.sections.map((s) => s.pos))
console.log('   ', `${detailed.readings.length} 组读音，词性：${posList.join('/')}`)
check('解析到词性分组', posList.length >= 4, posList.join('/'))
check('含「形」「动」词性', posList.includes('形') && posList.includes('动'), posList.join('/'))
const citTotal = detailed.readings.flatMap((r) => r.sections).flatMap((s) => s.items).flatMap((i) => i.citations)
console.log('   ', `书证 ${citTotal.length} 条，例：` + citTotal.slice(0, 3).map((c) => `「${c.text}」—${c.source}`).join(' '))
check('书证 ≥ 10 条', citTotal.length >= 10, String(citTotal.length))
check('书证带出处（如《说文》）', citTotal.some((c) => /《说文》/.test(c.source)), citTotal[0]?.source)

console.log('\n【4】字书 parseDictionaries')
const dict = parseDictionaries(html)
console.log('   康熙 ref:', dict.kangxi.ref)
console.log('   康熙 text 头 60 字:', dict.kangxi.text.slice(0, 60).replace(/\s+/g, ' '))
check('康熙部首行含「丑集下」', /丑集下/.test(dict.kangxi.ref), dict.kangxi.ref)
check('康熙正文含「唐韻」', /唐韻/.test(dict.kangxi.text), dict.kangxi.text.slice(0, 80))
check('康熙〔古文〕里的伪字已还原（含 𡥆）', /𡥆/.test(dict.kangxi.text), dict.kangxi.text.slice(0, 200))
check('说文含「美也。从女子」', /美也/.test(dict.shuowen.text) && /从女子/.test(dict.shuowen.text), dict.shuowen.text.slice(0, 80))
check('说文含徐鍇注', /徐鍇/.test(dict.shuowen.text), dict.shuowen.text.slice(0, 160))
check('说文注（段注）含「媄也」', /媄也/.test(dict.shuowen.text), dict.shuowen.text.slice(0, 200))
check('國語辭典非空', dict.guoyu.text.length > 20, String(dict.guoyu.text.length))

console.log('\n【5】音韵 parsePhonology')
const phon = parsePhonology(html)
console.log('   ', phon.rows.map((r) => `${r.label}=${r.value}`).slice(0, 5).join(' | '))
check('≥ 10 行音韵数据', phon.rows.length >= 10, String(phon.rows.length))
check('含国际音标 xɑu', phon.rows.some((r) => /xɑu/.test(r.value)), '')
check('含中古音（曉母）', phon.rows.some((r) => /曉母/.test(r.value)), '')
check('含上古音', phon.rows.some((r) => /上古音|幽部|蕭部/.test(r.label + r.value)), '')

console.log('\n【6】演变链 parseEvolutionChain（关键：类名被复用两次，须锚定小标题）')
const chain = parseEvolutionChain(html)
console.log('   ', chain.map((c) => c.name).join(' → '))
check('7 段', chain.length === 7, String(chain.length))
check('首段=甲骨文（不是异体字块）', chain[0]?.name === '甲骨文', chain[0]?.name)
check('末段=楷书', chain[6]?.name === '楷书', chain[6]?.name)
check('每段都有图', chain.every((c) => c.img), '')
check('甲骨文段图指向 jiaguwen', /jiaguwen/.test(chain[0]?.img ?? ''), chain[0]?.img)

console.log('\n【7】字形对比 / 异体字形')
const cmp = parseGlyphCompare(html)
const vg = parseVariantGlyphs(html)
console.log('   字形对比:', cmp.map((c) => c.region).join('/'))
console.log('   异体字形:', vg.map((v) => v.char).join(''))
check('5 地字形对比', cmp.length === 5, String(cmp.length))
check('含中国大陆/台湾/日本/韩国', ['中国大陆', '台湾', '日本', '韩国'].every((r) => cmp.some((c) => c.region === r)), cmp.map((c) => c.region).join('/'))
check('异体字形 7 个且含 㝀/𡚽', vg.length === 7 && vg.some((v) => v.char === '㝀'), vg.map((v) => v.char).join(''))

console.log('\n【8】阶段预览 parseStagePreviews')
const stages = parseStagePreviews(html)
console.log('   ', stages.map((s) => `${s.name}(${s.count})`).join(' '))
check('7 个阶段', stages.length === 7, String(stages.length))
check('计数与站点一致（甲骨文34 金文27）', stages[0]?.count === 34 && stages[1]?.count === 27, `${stages[0]?.count}/${stages[1]?.count}`)
check('预览样本 ≤ 5 条', stages.every((s) => s.samples.length <= 5), '')
check('甲骨文预览含组类标签', stages[0]?.samples.some((s) => s.tagKind === '組類'), JSON.stringify(stages[0]?.samples.map((s) => s.tag)))

console.log('\n【9】字形实例页 parseGlyphPage（用甲骨文子页留档）')
if (jgw) {
  const page = parseGlyphPage(jgw, '好', 'jiaguwen')
  console.log('   ', `声称 ${page.claimed} 例，解析 ${page.items.length} 例`)
  console.log('    例:', page.items.slice(0, 3).map((i) => `${i.raw}→合${i.heji}/${i.tag ?? '—'}`).join('  '))
  check('解析 34 例（与声称一致）', page.items.length === 34 && page.claimed === 34, `${page.items.length}/${page.claimed}`)
  check('无结构告警', page.note === '', page.note)
  check('抽出合集号', page.items.filter((i) => i.heji).length >= 30, String(page.items.filter((i) => i.heji).length))
  check('合2623 的旧著录=鐵112.1', page.items.find((i) => i.heji === '2623')?.legacyRef === '鐵112.1', page.items.find((i) => i.heji === '2623')?.legacyRef)
  check('𠂤賓間组类被识别', page.items.some((i) => i.tag === '𠂤賓間' && i.tagKind === '組類'), '')
  const refs = parseReferences(jgw)
  console.log('    参考文献:', refs.slice(0, 3).map((r) => `${r.text}${r.loc ? `(${r.loc})` : ''}`).join(' | '))
  check('参考文献含《甲骨文字詁林》', refs.some((r) => /詁林/.test(r.text)), refs.map((r) => r.text).join('|'))
  check('诂林页码=冊.頁：1.476', refs.find((r) => /詁林/.test(r.text))?.loc === '冊.頁：1.476', refs.find((r) => /詁林/.test(r.text))?.loc)
} else {
  console.log('  （无甲骨文子页留档，跳过）')
}

console.log('\n【10】侧栏 parseRelated（回归：窗口不得越过卡片边界）')
const rel = parseRelated(html)
console.log('   ', `同音字 ${rel.homophones.length} 个：${rel.homophones.map((r) => r.char).join('')}`)
console.log('   ', `同部首 ${rel.sameRadical.length} 个：${rel.sameRadical.map((r) => r.char).join('')}`)
check('同音字恰为 12 个（与站点原页一致）', rel.homophones.length === 12, String(rel.homophones.length))
check('同音字含「皓」', rel.homophones.some((r) => r.char === '皓'), '')
check('同部首恰为 12 个（与站点原页一致）', rel.sameRadical.length === 12, String(rel.sameRadical.length))
check('同部首含「奸」', rel.sameRadical.some((r) => r.char === '奸'), '')
// 早期 bug：从标题起固定 6000 字符的窗口会吞掉下一个卡片甚至「热搜」，把
// 「一 爱 福 龙 和 德 静 安」混进同音/同部首。这 8 个字是热搜词，绝不该出现在这两个列表里。
const HOT = ['一', '爱', '福', '龙', '和', '德', '静', '安']
const leaked = [...rel.homophones, ...rel.sameRadical].map((r) => r.char).filter((c) => HOT.includes(c))
check('同音/同部首未混入「热搜」词（窗口越界回归）', leaked.length === 0, leaked.join(''))
check('同音与同部首是两份不同的列表（未被同一窗口重复取）',
  rel.homophones.map((r) => r.char).join('') !== rel.sameRadical.map((r) => r.char).join(''), '')

console.log('\n【11】caption 语法 parseCaption')
const cases = [
  ['好鐵181.3 合6979 𠂤賓間', '好', { heji: '6979', tag: '𠂤賓間', legacyRef: '鐵181.3' }],
  ['好𠭯鐘 集成88 西周中期', '好', { heji: null, tag: '西周中期' }],
  ['好睡.日甲76背 秦', '好', { heji: null, tag: '秦' }],
  ['好老子甲32 西漢', '好', { heji: null, tag: '西漢' }],
  ['好存48', '好', { heji: null, tag: null }],
  // 回归：这两个组类曾不在词表内，被误报成「分期未见」（实测「叀」时暴露）
  ['叀拾5.14 合22097 午組', '叀', { heji: '22097', tag: '午組', tagKind: '組類' }],
  ['叀粹417 合30463 無名黃間', '叀', { heji: '30463', tag: '無名黃間', tagKind: '組類' }],
]
for (const [raw, ch, want] of cases) {
  const got = parseCaption(raw, ch)
  const ok = Object.entries(want).every(([k, v]) => got[k] === v)
  check(`「${raw}」→ 合${got.heji ?? '—'}/${got.tag ?? '—'}`, ok, JSON.stringify(got))
}

console.log('\n【12】robots 合规（硬约束）')
const expectReject = ['https://zdic.net/api/v3/search/query', 'https://zdic.net/e/x', 'https://zdic.net/zadmin/y', 'https://zdic.net/member/z', 'https://zdic.net/zd/py/']
for (const u of expectReject) {
  let rejected = false
  try { assertRobotsAllowed(u) } catch { rejected = true }
  check(`拒绝 ${new URL(u).pathname}`, rejected, '未被拒绝！')
}
for (const u of ['https://zdic.net/hans/%E5%A5%BD', 'https://zdic.net/hant/%E5%A5%BD', 'https://zdic.net/sitemap_chars_1.xml']) {
  let ok = false
  try { assertRobotsAllowed(u); ok = true } catch { ok = false }
  check(`放行 ${new URL(u).pathname}`, ok, '被误拒')
}

console.log('\n【13】cleanText 伪字还原')
check('song/cn 叠层还原为 𡥆', cleanText('<span style="x"><img src="//img.zdic.net/song/cn/21946.svg" width="18"><span style="color:transparent">𡥆</span></span>') === '𡥆', cleanText('<span><img src="//img.zdic.net/song/cn/21946.svg"><span style="color:transparent">𡥆</span></span>'))

console.log(`\n════ 通过 ${pass}，失败 ${fail} ════`)
process.exit(fail === 0 ? 0 : 1)
