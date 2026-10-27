/** 调试：xxjs 区块的真实嵌套结构。 */
import { readFile } from 'node:fs/promises'
import { sectionById } from '../lib/zdic.js'

const html = await readFile('C:/path/to/zdic_probe/out/hao_full.html', 'utf8')
const scope = sectionById(html, 'xxjs')
console.log('xxjs 区块长度:', scope.length)

const marks = []
for (const m of scope.matchAll(/<div class="xxjs-reading(?:__info)?"|<section class="xxjs-pos-section"|<span class="xxjs-pos-badge"[^>]*>[^<]*</g)) {
  marks.push([m.index, m[0]])
}
marks.sort((a, b) => a[0] - b[0])
console.log('\n结构序列：')
for (const [i, tag] of marks) console.log(`  @${String(i).padStart(6)}  ${tag.replace(/<span class="xxjs-pos-badge"[^>]*>/, 'BADGE=')}`)

console.log('\n--- 第一个 xxjs-reading 起始处 400 字符 ---')
const first = scope.indexOf('<div class="xxjs-reading">')
console.log(scope.slice(first, first + 400).replace(/></g, '>\n<'))
console.log('\n--- 第二个 xxjs-reading 起始处 300 字符 ---')
const second = scope.indexOf('<div class="xxjs-reading">', first + 1)
console.log('second @', second)
console.log(scope.slice(second, second + 300).replace(/></g, '>\n<'))
console.log('\n--- 末尾 300 字符（看 section 怎么收） ---')
console.log(scope.slice(-300).replace(/></g, '>\n<'))
