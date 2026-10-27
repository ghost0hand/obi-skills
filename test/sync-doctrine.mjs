/**
 * 「证据怀疑原则」单一事实来源同步器。
 *
 * 怀疑原则必须同时出现在三处，且内容一致：
 *   1. `lib/epistemics.js` 的 `DOCTRINE` 常量（**单一事实来源**）
 *   2. `skills/zdic-toolchain/SKILL.md`（簇 B 技能正文，标记之间逐字嵌入）
 *   3. `skills/obi-agent-toolchain/SKILL.md`（簇 A 技能正文，同一份的逐字嵌入）
 * 另有 `DOUBT` 短版由代码注入到每个工具的 description。
 *
 * 手工复制必然漂移。本脚本把「同步」和「校验」都做成可执行动作：
 *
 *   node test/sync-doctrine.mjs          # 校验：三处是否一致（不一致则 exit 1）
 *   node test/sync-doctrine.mjs --write  # 把 DOCTRINE 写进标记之间（同步）
 *
 * 标记形如：
 *   <!--DOCTRINE:BEGIN 自动生成，请勿手改；改 lib/epistemics.js 后跑 sync-doctrine.mjs-->
 *   …DOCTRINE 正文…
 *   <!--DOCTRINE:END-->
 */

import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { DOCTRINE, DOUBT } from '../lib/epistemics.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN_DIR = resolve(HERE, '..')
const WORKSPACE = resolve(PLUGIN_DIR, '..')

/** 三处目标（工作区源文件 + 插件包内副本，都要一致）。 */
const TARGETS = [
  join(WORKSPACE, 'zdic-toolchain', 'SKILL.md'),
  join(WORKSPACE, 'obi-agent-toolchain', 'SKILL.md'),
  join(PLUGIN_DIR, 'skills', 'zdic-toolchain', 'SKILL.md'),
  join(PLUGIN_DIR, 'skills', 'obi-agent-toolchain', 'SKILL.md'),
]

const BEGIN = '<!--DOCTRINE:BEGIN 自动生成，请勿手改；改 lib/epistemics.js 的 DOCTRINE 后运行 node test/sync-doctrine.mjs --write-->'
const END = '<!--DOCTRINE:END-->'
const LEGACY_PLACEHOLDER = '<!--DOCTRINE_PLACEHOLDER-->'

const WRITE = process.argv.includes('--write')

/** 把 DOCTRINE 包进标记块。 */
function block() {
  return `${BEGIN}\n\n${DOCTRINE.trim()}\n\n${END}`
}

/**
 * 在文件里找到标记块并替换（或首次插入）。
 * 返回 `{ status, text }`，`status` ∈ 'ok' | 'contained' | 'missing' | 'broken'。
 *   ok        —— 有标记块，已按标记替换（幂等）
 *   contained —— 无标记块，但正文已逐字包含 DOCTRINE（接受，但不具备自动同步能力）
 *   missing   —— 无标记块且正文不含 DOCTRINE（必须处理）
 */
function splice(text, label) {
  const beginAt = text.indexOf(BEGIN)
  const legacyAt = text.indexOf(LEGACY_PLACEHOLDER)
  if (beginAt >= 0) {
    const endAt = text.indexOf(END, beginAt)
    if (endAt < 0) return { status: 'broken', text }
    return { status: 'ok', text: text.slice(0, beginAt) + block() + text.slice(endAt + END.length) }
  }
  if (legacyAt >= 0) {
    return { status: 'ok', text: text.slice(0, legacyAt) + block() + text.slice(legacyAt + LEGACY_PLACEHOLDER.length) }
  }
  if (text.includes(DOCTRINE.trim())) return { status: 'contained', text }
  return { status: 'missing', text }
}

let problems = 0
const canonical = DOCTRINE.trim()

for (const file of TARGETS) {
  const label = file.replace(`${WORKSPACE}\\`, '').replace(`${PLUGIN_DIR}\\`, 'dsh-plugin-obi/')
  if (!existsSync(file)) {
    console.log(`[SKIP] ${label} 不存在（尚未同步？）`)
    continue
  }
  const text = await readFile(file, 'utf8')
  const { status, text: next } = splice(text, label)
  if (status === 'broken') {
    console.log(`[FAIL] ${label} — 标记块缺少 ${END}`)
    problems += 1
    continue
  }
  if (status === 'missing') {
    console.log(`[FAIL] ${label} — 既无 DOCTRINE 标记块、正文也不含 DOCTRINE；`
      + '请先在该节位置放一行 <!--DOCTRINE_PLACEHOLDER-->，再跑 --write')
    problems += 1
    continue
  }
  if (status === 'contained') {
    console.log(`[ OK ] ${label} — 正文已逐字包含怀疑原则（无标记块，故不具自动同步；`
      + '若要自动同步，把该节换成 <!--DOCTRINE_PLACEHOLDER--> 后跑 --write）')
    continue
  }
  if (next === text) {
    console.log(`[ OK ] ${label} — 怀疑原则已同步（${canonical.length} 字符）`)
  } else if (WRITE) {
    await writeFile(file, next, 'utf8')
    console.log(`[SYNC] ${label} — 已写入怀疑原则`)
  } else {
    console.log(`[FAIL] ${label} — 与 lib/epistemics.js 的 DOCTRINE 不一致；跑 --write 同步`)
    problems += 1
  }
}

// DOUBT 短版必须非空且不是 DOCTRINE 的截断误用
if (!DOUBT || DOUBT.length < 30) {
  console.log('[FAIL] DOUBT 短版提示过短或为空')
  problems += 1
} else {
  console.log(`[ OK ] DOUBT 短版提示 ${DOUBT.length} 字符（注入每个工具 description）`)
}

if (!WRITE && canonical.includes('单一来源不定论') && canonical.includes('主动找反证')) {
  console.log('[ OK ] DOCTRINE 含「六条」关键判据（单一来源不定论 / 主动找反证）')
}

console.log(problems ? `\n${problems} 处不一致` : '\n怀疑原则三处一致 ✓')
process.exit(problems ? 1 : 0)
