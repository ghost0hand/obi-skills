---
name: zdic-toolchain
description: 汉典 zdic.net 站点工具链（簇 B）。Use when 需要查某个汉字的音韵/字书条目/历代字形谱系/甲骨文拓片著录号，需要把 zdic 字形 SVG 栅格化成可用的位图，或需要把 zdic 给出的合集号与甲骨文算法服务的辞例并列核对。含站点 URL 体系与 robots 合规边界、DOM 契约与解析选择器、三个致命解析坑、七种字体 caption 语法与分期归一、零依赖 SVG→PNG 栅格化要点，以及实测校验记录。
whenToUse: 需要「簇 B」汉典站点证据时（历代字形谱系、音韵、传世字书、甲骨文著录号、字形取图），或需要跨簇并列核对 zdic 与 obi 两源时。
---

# zdic 汉典站点工具链（簇 B）

本 skill 让任意 agent 能直接使用**簇 B**：抓取并解析汉典 `zdic.net` 的服务端渲染页面，把该站编纂的字形谱系、音韵、字书条目与甲骨文拓片著录号取出来，并在需要时把字形 SVG **栅格化成位图**以便交给算法服务判读。

- 本技能对应 9 个 `zdic_*` 原生工具，以及 1 个**跨簇桥接**工具 `crosscheck_zdic_obi`。
- 工具清单与参数见 §8；站点解析契约见 §4～§6；栅格化见 §7；合规边界见 §3 与 §9。

---

## 0. 先看这里：11 条实测要点

| # | 要点 | 说明 |
|---|---|---|
| 1 | **本技能是「簇 B」，不是簇 A** | 「簇 A」是甲骨文算法服务（`obi_*`，模型推理 + 语料检索）；本簇是**第三方字典网站抓取**。两簇来源、可靠性来源、失败模式都不同，**必须分别评估**，不得互相代替。详见 §1 与 §2。 |
| 2 | **站点是服务端渲染的，反爬免费** | `nginx` 直出完整 HTML，UTF-8，**无 Cloudflare / 验证码 / UA 校验**；实测连发 8 次详情页均 200、15–55 ms。解析不需要浏览器。 |
| 3 | **首个 TLS 连接常被 RST** | 从新进程发出的首个连接经常 `ECONNRESET`（约 1/3 概率）→ **客户端必须重试**（工具默认重试 4 次）。这是本簇最常见的失败原因，不要误判为「站点挂了」。 |
| 4 | **`/api/` 被 robots 禁止，绝不能碰** | 站点自身搜索走 `/api/v3/search/{suggest,route,query,hot}`；`robots.txt` 明令 `Disallow: /api/`。`assertRobotsAllowed()` 会**直接抛错**（fail loud），且白名单之外的路径一律拒绝。 |
| 5 | **`/search/` 与 `/zd/*` 索引页是 JS 骨架，抓不到内容** | 它们恒为 ~13.8 KB 的空骨架，结果靠前端调 Search API 渲染。**唯一合规的批量入口是官方 sitemap**（`zdic_sitemap`）。 |
| 6 | **图片只有 SVG，且必须带 Referer** | `img.zdic.net` 只提供 SVG（同名 `.png`/`.jpg` 均 404），且**不带 `Referer: https://zdic.net/` 会被 RST**。 |
| 7 | **算法服务吃不了 SVG** | 实测把 SVG 以 `data:image/svg+xml`（甚至谎报成 `image/png`）喂给算法服务，一律 **500** `cannot identify image file`（服务端是 PIL，只认位图）→ 想跨簇用字形，**必须先本地栅格化**（§7）。 |
| 8 | **三个致命解析坑** | ① `sectionById` 必须按 `<section>` **深度配对**；② `.glyph-evolution` 类名**被复用两次**，必须锚定小标题；③ `glyph-item` 的 caption 闭合标签会被贪心正则**吃掉**。三条都会静默产出「看似正常但残缺」的错误数据。详见 §5。 |
| 9 | **caption 里藏着分期信息** | 甲骨文 caption 带**组类**（`賓組`/`歷組`/𠂤賓間…），金文/隶书 caption 带**时代**（`西周中期`/`西漢`/`東漢`…）。`figcaption[title]` 就是这个标签。靠它才能把字形路径**按年代重排**（§6）。 |
| 10 | **「未命中」不是「否定」** | 该站某区块为空时工具写作「站点未直出该区块」；合集号在簇 A 查不到释文只说明**语料未覆盖**。任何一处都不得表述成「该书无此条」「此字形不是该字」。 |
| 11 | **该站的一切都是「编纂者认为如此」** | 字形归属、分期标签、著录号转录、字形分析、义项切分、音韵构拟均由该站编者整理，**可能有误、可能滞后、可能有排版错漏**。它不是定论，只是线索。 |

---

## 1. 分簇声明：本技能是簇 B，与簇 A **不是一个簇**

`dsh-plugin-obi-toolchain` 是一个**空间集合（space）**，内含两个**互不相同的簇**，外加一个不属于任何一簇的桥接：

| 簇 | 工具前缀 | 来源 | 它"知道"什么 | 典型失败模式 |
|---|---|---|---|---|
| **簇 A** | `obi_*` | 甲骨文**算法服务**（模型推理 + 语料检索） | 形近候选、相似度、语料内的释文与组类统计 | 相似度是启发式而非判据；字形匹配返回**形近邻域**不是本字出现处；语料未覆盖的著录查不到释文 |
| **簇 B**（本技能） | `zdic_*` | 汉典 **zdic.net**（第三方字典网站抓取） | 拼音音韵、字书条目、**历代字形谱系**、拓片著录号 | 字形归属与分期标签由该站编者判定，可能有误；转录可能有排版错漏；可能滞后 |
| **桥接** | `crosscheck_*` | 无（只搬运） | —— | 只并列呈现；**一致 ≠ 证明**，两源可能同源于同一错误 |

**为什么放在同一个插件里？** 唯一的理由是两簇**可以互相取信息**，不是为了让结论合并：

```
簇 B（本站）出「今字 → 甲骨文合集号」 ──→ 簇 A 的 obi_interpretation 取辞例
簇 B（本站）出字形 SVG ──栅格化──→ 簇 A 的 obi_recognize / obi_compare / obi_char_search 判读
```

这两条通道**都已实测跑通**（§10）。但要记住：

- **不得互相代替**：不能用本簇的字形谱系去「验证通过」簇 A 的识别结果。
- **不得把一簇的结论当成对另一簇的验证通过**：两源一致只是**并列**，不是**证明**。
- **跨簇调用由桥接工具承担**，而桥接工具**自身不产生结论**（§8）。

> 使用本技能时，请同时遵守 §2 的怀疑原则——它对本簇的所有输出一律适用。

---

## 2. 证据的怀疑原则（完整正文，逐字嵌入）

> 本节正文**逐字取自**插件 `lib/epistemics.js` 导出的 `DOCTRINE` 常量（`import { DOCTRINE } from './epistemics.js'`），
> 一个字未改。改动须与代码中的常量同步——它同时被注入到每个工具的 description 短版提示 {@link DOUBT} 之旁。

## 证据的怀疑原则（对所有来源一律适用）

**本工具链中的任何输出都不是结论，只是线索。** 无论它来自算法模型、著录释文、传世字书，
还是学术论文，都可能出错；任何**单一**来源都不足以定论。

### 分簇与其可靠性来源

| 簇 | 工具前缀 | 来源 | 它"知道"什么 | 它的典型失败模式 |
|---|---|---|---|---|
| **簇 A** | `obi_*` | 甲骨文算法服务（模型 + 语料检索） | 形近候选、相似度、语料内的释文与组类统计 | 相似度是启发式而非判据；字形匹配返回的是**形近邻域**不是本字出现处；语料未覆盖的著录查不到释文 |
| **簇 B** | `zdic_*` | 汉典 zdic.net（第三方字典网站） | 拼音音韵、字书条目、历代字形谱系、拓片著录号 | 字形归属与分期标签由该站编者判定，可能有误；转录可能有排版错漏；可能滞后 |
| **桥接** | `crosscheck_*` | 无（只搬运） | —— | 只并列呈现；**一致 ≠ 证明**，两源可能同源于同一错误 |

**两簇不是一个东西**，不得互相代替、不得把一簇的结论当成对另一簇的验证通过。
它们能互相调用，只是为了让证据**并列**，而不是为了让结论**合并**。

### 必须遵守的六条

1. **单一来源不定论**：任何判读至少要有**两个独立来源一致**才可暂定，且须写明各自的证据强度。
2. **主动找反证**：这个字形是否也可能读作别的字？是否与某字同形？有无反例？找不到反证与没有反证是两回事。
3. **区分"未命中"与"否定"**：`库内无释文`、`无候选`、`查不到` 都只说明**该来源没有覆盖**，
   不构成对任何假设的否定。（插件曾因把「成功返回」误判成「无释文」而出错，正是此类错误的样本。）
4. **区分"相似"与"同字"**：相似度、形近匹配、模糊检索都是**候选生成器**，不是判定器。
5. **不确定就写不确定**：如实写「形已明、义未定」「存疑」「证据不足」，**不得为了给出答案而降低证据标准**。
6. **引用必带局限**：写明来源（哪个工具／哪本书／哪一版）与其已知局限，不做权威化表述
   （避免「甲骨文就是……」这类口吻，改用「某来源认为……」）。

### 输出格式建议

结论部分建议按**证据强度分级**呈现，而不是给一个模糊的确定语气：

- **已证**（两个以上独立来源一致，且已排查反证）
- **暂定**（两源一致但未穷尽反证）
- **存疑**（仅单一来源，或来源之间有冲突）
- **未定**（证据不足，如实说明缺什么证据）

---

## 3. 站点结构与 URL 体系

### 3.1 robots.txt 全文（2026 实测）

```
User-agent: *
Disallow: /api/
Disallow: /e/
Disallow: /zadmin/
Disallow: /member/
Sitemap: https://zdic.net/sitemap.xml
```

**合规实现是「白名单 + 黑名单」双重**，不是只查黑名单：

| 常量 | 值 | 作用 |
|---|---|---|
| `ROBOTS_DISALLOW` | `['/api/', '/e/', '/zadmin/', '/member/']` | 命中即抛错 |
| `ROBOTS_ALLOW` | `['/hans/', '/hant/', '/sitemap']` | **不在白名单内也抛错** |

所以 `/zd/py/`、`/zd/bs/` 这类索引页即便 robots 未禁，本簇也**主动拒绝**（它们同时也没有可解析的内容，见 §3.2）。
`img.zdic.net` 需另行放行（只允许该域，用于取字形 SVG）。

### 3.2 可抓 vs 不可抓

**可抓（服务端渲染，收录于官方 sitemap）：**

| 形态 | 内容 | 体积 |
|---|---|---|
| `/hans/{字}` | 字典详情主页：基本解释 / 详细解释 / 國語辭典 / 康熙字典 / 说文解字 / 音韵方言 / 字源字形 | 60–110 KB |
| `/hant/{字}` | 繁体版同一内容（sitemap 中与 `/hans/` 成对出现） | 同 |
| `/hans/{字}/jiaguwen` | **甲骨文字形实例（含拓片著录号）** | ~21 KB |
| `/hans/{字}/{jinwen,chuwenzi,xiaozhuan,qinwenzi,lishu,chuanchao}` | 金文 / 楚系简帛 / 说文小篆 / 秦系简牍 / 隶书 / 传抄古文 | 同 |
| `/hans/{字}/{yunshu,shangguyin,zhongguyin,guanhua,jinyu,wuyu,ganyu,xiangyu,minyu,yueyu,pinghua,keyu}` | 韵书 / 上古音 / 中古音 / 各方言 | — |
| `sitemap*.xml` | **官方发布的批量入口** | 见 §3.3 |

**不可抓 / 不可用：**

| 形态 | 原因 |
|---|---|
| `/api/v3/search/*` | **robots 禁止**（站点自身搜索接口） |
| `/search/?sclb=&q=` | 只是**骨架 DOM**（恒 ~13.8 KB），结果由 `search-result.js` 调 `window.SearchAPI.query()` 取；`sclb` 支持 `tm/zi/ci/cy/sense/citations/examples/synonyms/ids/py/bis/wb/cj/fc/uno`，但**服务端不给结果** |
| `/zd/py/`、`/zd/bs/`、`/zd/ids/`、`/zd/hanseeker/` | 同样是 JS 骨架，正文无 `/hans/` 链接，数据同样来自 Search API |
| `/hans/bs/{n}/` | sitemap_indices.xml 里列了 214 条，但**现网全部 404**（sitemap 已过期） |

### 3.3 sitemap（唯一合规的批量入口）

`sitemap.xml` 是 sitemapindex，共 **42 个子文件**：

- `sitemap_static.xml` — 7 条
- `sitemap_indices.xml` — 214 条（**已大部分失效，抓前务必抽样验证**）
- `sitemap_chars_1.xml` ~ `_6.xml` — **各 40 000 条 URL**，`/hans/` 与 `/hant/` 成对 ⇒ 约 12 万汉字
- `sitemap_words_1.xml` ~ `_34.xml` — 词语

→ 想遍历全字表，走 `sitemap_chars_*` 是唯一干净路径。用 `zdic_sitemap` 工具（`part="chars_1"`）。

---

## 4. DOM 契约与解析选择器

站点 HTML 语义清晰、class 命名稳定，**零依赖正则即可解析**（本簇不引 cheerio，插件只允许 Node 内置模块）。

### 4.1 字头档案：`.char-meta`

```html
<div class="char-meta" itemprop="name" content="好">
  <div class="meta-row"><span class="meta-badge">拼音</span>
       <span class="meta-pinyin">hǎo …</span></div>
  <div class="meta-row"><span class="meta-badge">注音</span>
       <span class="meta-zhuyin">ㄏㄠˇ …</span></div>
  <div class="meta-row"><span class="meta-badge">部首</span>
       <a href="/zd/bs/?bs=%E5%A5%B3" class="meta-radical">女</a>
       <span class="meta-badge">部外</span><span class="meta-value">3</span>
       <span class="meta-badge">总笔画</span><span class="meta-value">6</span></div>
  <div class="meta-row"><span class="meta-badge">统一码</span><span class="meta-value meta-value--mono">CJK 597D</span>
       <span class="meta-badge">笔顺</span><span class="meta-value meta-value--mono">531521</span></div>
  <div class="meta-row"><span class="meta-badge">字形结构</span><span class="meta-value">左右结构</span>
       <span class="meta-badge">字形分析</span><span class="meta-value">会意；从女、从子</span></div>
</div>
```

- 解析方式：先扫出所有 `span.meta-badge`，相邻两个 badge 之间的片段即该字段的值区；
  在值区里取 `span.meta-(value|pinyin|zhuyin)`。
- ⚠️ **部首的 class 在 `href` 之后**：`<a href="…" class="meta-radical">女</a>`。
  若写成 `<a class="meta-radical"` 去匹配，**整个部首取不到**（会静默给出空值，不是报错）。正确写法是
  `<a[^>]*class="meta-radical"[^>]*>`。
- 发音 mp3：`.audio-btn[data-audio="//img.zdic.net/audio/zd/py/h%C7%8Eo.mp3"]`（协议相对，需补 `https:`）。
- 异体字：`.char-card__variants .variant-list .variant-item a.variant-link[title]`。

### 4.2 七个内容区块（按 `id` 定位）

| `id` | 区块 | 内部结构 |
|---|---|---|
| `jbjs` | 基本解释 | `div.jbjs-reading` 分组 → `li.jbjs-item`（`span.jbjs-item__def` 释义 / `span.jbjs-item__eg` 例词）；组头 `span.jbjs-reading__char/__py/__zy` |
| `xxjs` | 详细解释 | `div.xxjs-reading` → **`section.xxjs-pos-section`**（`span.xxjs-pos-badge` 词性）→ `li.xxjs-item` → `li.xxjs-citation__item`（`span.xxjs-citation__text` / `cite.xxjs-citation__source` / `span.xxjs-citation__note`） |
| `gyjs` | 國語辭典 | 同 `.dict-ancient` 体系 |
| `kxzd` | 康熙字典 | `p.dict-ancient__ref` + `div.dict-ancient` |
| `swjz` | 说文解字 | **两个并列的 `.dict-ancient`**（说文解字 ／ 说文解字注） |
| `yyfy` | 音韵方言 | `dl.phon-defs` → `div.phon-defs__row` → `dt.phon-defs__label` / `dd.phon-defs__value` |
| `zyzx` | 字源字形 | `.glyph-evolution`（**复用两次**）、`.glyph-compare`、`#glyph-instances` |

统一骨架：

```html
<section id="kxzd" data-section="康熙字典">
  <header class="dict-section__header">
    <h2 class="dict-section__title"><span class="dict-section__char">好</span> 康熙字典</h2>
  </header>
  <div class="dict-section__body">
    <div class="dict-ancient">
      <p class="dict-ancient__ref">【丑集下】【女字部】 康熙笔画：6 部外笔画：3</p>
      <img src="//img.zdic.net/kxzd/597D.svg" …>
      <p>〔古文〕…【唐韻】呼皓切…</p>
    </div>
  </div>
</section>
```

⚠️ **`#swjz` 里「说文解字」与「说文解字注（段注）」是两个并列的 `.dict-ancient` 块**，分列于两个
`<h3 class="dict-sub-title">` 之下。**只取第一个会漏掉段注**。正确做法：按小标题把区块切成 `blocks`。

### 4.3 子区块定位：`<h3 class="dict-sub-title">`

`#zyzx` 内部靠小标题分区（`字源演变` / `字形对比` / `各书体字形实例` / `异体字`）。
通用取法是「取该标题之后、下一个同级标题之前」：

```js
export function subBlock(scopeHtml, title) {
  const re = new RegExp(`<h3[^>]*class="dict-sub-title"[^>]*>\\s*${title}\\s*</h3>`, 'i')
  const m = re.exec(scopeHtml)
  if (!m) return ''
  const rest = scopeHtml.slice(m.index + m[0].length)
  const next = /<h3[^>]*class="dict-sub-title"/i.exec(rest)
  return next && next.index > 0 ? rest.slice(0, next.index) : rest
}
```

### 4.4 字形实例区：`#glyph-instances`

```html
<div class="glyph-instances" id="glyph-instances">
  <details class="phon-group" data-script-type="jiaguwen" data-glyph-preview>
    <summary class="phon-group__summary">
      <span class="phon-group__name">甲骨文</span>
      <span class="phon-group__count">34</span></summary>
    <div class="phon-group__body"><div class="glyph-grid">
      <figure class="glyph-grid__item">
        <a href="/hans/%E5%A5%BD/jiaguwen" title="查看全部甲骨文">
          <img src="//img.zdic.net/zy/jiaguwen/43_ED30.svg" class="glyph-grid__img" width="56" height="56"></a>
        <figcaption class="glyph-grid__caption" title="𠂤賓間">鐵181.3 合6979 𠂤賓間</figcaption>
      </figure>
      … 每阶段最多 5 条预览（要全量就抓 /hans/{字}/{字体} 子页）
    </div><a class="glyph-more-link" href="/hans/%E5%A5%BD/jiaguwen">更多 →</a></div>
  </details>
  …
</div>
```

要点：

- `details[data-script-type]` 是**机器可读的字体键**，DOM 次序固定为
  `jiaguwen → jinwen → chuwenzi → xiaozhuan → qinwenzi → lishu → chuanchao`。
- ⚠️ 这里 caption **不带今字前缀**（`鐵181.3 合6979 𠂤賓間`），而 `/hans/{字}/{字体}` **子页**的
  caption **带前缀**（`好鐵181.3 合6979 𠂤賓間`）。解析时都要按「是否以今字开头」去掉前缀。
- `figcaption[title]` = **分期/组类标签**（关键字段，见 §6）。

### 4.5 其他选择器

| 目标 | 选择器 |
|---|---|
| 字形实例页全部实例 | `div.glyph-grid` 内配对 `<img src="…/zy/…">` 与 `div.caption`（⚠️ 正则须一次匹配两段，见 §5.3） |
| 参考文献页码 | `ol.ref-list li` + `span.loc`（《甲骨文編》《甲骨文字詁林》《甲骨文字集釋》《殷墟甲骨刻辭類纂》《新甲骨文編》《甲骨文字編》） |
| 同音字 | `section[aria-labelledby="sb-tyz-title"] a.related-char-tag` |
| 同部首 | `section[aria-labelledby="sb-tbs-title"] a.related-char-tag` |
| 各阶段实例计数 | `span.phon-group__count` |

### 4.6 正文清洗：生僻字伪装

站点正文字库缺字时，会把真字符**藏在透明文字叠层里**，靠 SVG 图显示：

```html
<span style="display:inline-block;position:relative;…">
  <img src="//img.zdic.net/song/cn/21946.svg" width="18">
  <span style="position:absolute;…;color:transparent;…">𡥆</span>
</span>
```

抽取正文时必须**还原为真字符**（否则《康熙》〔古文〕等处的生僻字会整段丢失）：

```js
s = s.replace(
  /<span[^>]*>\s*<img[^>]*\/song\/cn\/[^>]*>\s*<span[^>]*>([^<]*)<\/span>\s*<\/span>/g,
  '$1',
)
```

另外把 `kxzd/*.svg`、`swxz/*.svg` 替换为「〔康熙字形〕」「〔说文字形〕」占位，**不要静默删掉**——
原处本来有个字形，删了会让人以为那里什么都没有。

---

## 5. 三个致命坑（都会**静默**产出错误数据）

### 5.1 `sectionById` 必须按 `<section>` 深度配对

**症状**：`#xxjs`（详细解释）只解析出 **1/4 内容**——实测只剩「形」一个词性，书证从 27 条掉到 20 条。
**原因**：区块内部还有**嵌套的 `<section class="xxjs-pos-section">`**。若用 `indexOf('</section>')`
取结束位置，会被**第一个嵌套闭合标签截断**。

```js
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
```

**教训**：这类截断**不报错**，只会少给内容——正是「看起来正常但残缺」的最危险形态。凡「内容明显偏少」时，
先怀疑配对逻辑。

### 5.2 `.glyph-evolution` 类名被**复用两次**

**症状**：演变链只剩 1 段；或「演变链」里混进了异体字、甚至取到**下一个 item 的名字**。
**原因**：`#zyzx` 里 **`字源演变` 与 `异体字` 两个块都用 `.glyph-evolution__item`**。
靠「取第一个 `.glyph-evolution`」必然出错。

**正确做法：锚定小标题**，再用无嵌套的正则取 item：

```js
// 锚定 <h3 class="dict-sub-title">字源演变</h3>，而不是靠「第一个」
const block = subBlock(sectionById(html, 'zyzx'), '字源演变')
// item 内无嵌套 div → 到首个 </div> 即结束
const chain = [...block.matchAll(/<div class="glyph-evolution__item">([\s\S]*?)<\/div>/g)]
```

> `字形对比`、`异体字` 同理，各自用 `subBlock(scope, '字形对比')` / `subBlock(scope, '异体字')` 取。

### 5.3 `glyph-item` 的 caption 闭合标签会被正则**吃掉**

**症状**：caption 全部变成 `undefined`／丢失，只剩图片 URL。
**原因**：结构是

```html
<div class="glyph-item">
  <span class="img-wrap"><img src="//img.zdic.net/zy/jiaguwen/43_ED30.svg" …></span>
  <div class="caption">好鐵31.1 合12788</div>          </div>
```

caption 的 `</div>` 与 item 的 `</div>` **相邻**。若写 `[\s\S]*?</div>\s*</div>`，
终止符会把 **caption 的闭合标签一起消耗掉**，于是再在片内找 `<div class="caption">…</div>` 必然失配。
（同一个坑在 `.glyph-evolution__item` 上也出现过：实测导致演变链只剩 1 段。）

**正确写法：一次匹配 img + caption 两段**：

```js
const ITEM_RE = /<img\s+src="([^"]+\/zy\/[^"]+)"[^>]*><\/span>\s*<div class="caption">([^<]*)<\/div>/g
```

**通用教训**：用「相邻同标签闭合」当边界时，惰性量词会**把边界本身吃掉**。要么一次匹配完整结构，
要么就取「到首个 `</div>` 为止」（前提是内部确实无嵌套）。

---

## 6. caption 语法与分期归一

### 6.1 七种字体的 caption 语法（实测）

| 字体 | 语法 | 例 |
|---|---|---|
| 甲骨文 | `{旧著录简称}{编号} 合{合集号} [{组类}]` | `鐵181.3 合6979 𠂤賓間`、`存48`（**无合号**） |
| 金文 | `{器名} 集成{号} {时期}` | `𠭯鐘 集成88 西周中期`、`大師盤 新收1013頁 春秋早期` |
| 楚系简帛 | `{简帛简称}.{篇}.{号}` 或 `{简称}{号}` | `郭.老甲.8`、`包2.125`、`曾212`、`帛乙9.8` |
| 说文小篆 | `說文‧{部首}部` / `說文古文` / `說文籀文` | `說文‧女部` |
| 秦系简牍 | `睡.{篇}{号}` | `睡.日甲76背` |
| 隶书 | `{简帛/碑名} {时期}` | `老子甲32 西漢`、`北海相景君銘 東漢` |
| 传抄古文 | `{书名}{卷}.{页}{注}` | `汗6.80義`、`四3.20孝`、`石5上` |

**桥接键取「合号」而非旧著录号**：旧著录（`前/甲/佚/乙/後/鐵/粹/…`）是《合集》的**材料来源**编号，
算法服务的语料库认的是**合集号**。抽样 16 字 606 例中，**89.9% 的甲骨文实例带合集号**（详 §10）。

### 6.2 组类词表与分期词表

**甲骨文组类 = 商代甲骨分期**，词表为：
`𠂤賓間 / 𠂤組 / 賓組 / 歷組 / 出組 / 子組 / 何組 / 黃組 / 無名組 / 師組 / 花東`

> 这套词表与**簇 A** `char_retrieval`（`obi_char_search`）返回的 `statistic` 组类**完全同源**——
> 这是一个可用来做交叉统计的天然接口（但要记住 §1：同源词表 ≠ 同源数据）。

组类的时间线秩（`𠂤組/師組 → 𠂤賓間/賓組/子組/出組 → 歷組/何組/無名組 → 黃組`）：

| 组类 | 秩 | 组类 | 秩 |
|---|---|---|---|
| `𠂤組`、`師組` | 10 | `歷組`、`何組` | 13 |
| `𠂤賓間`、`賓組` | 11 | `黃組`、`無名組` | 14 |
| `子組`、`花東`、`出組` | 12 | | |

金文/隶书等 caption 里的**时代词**（商代早/晚期、西周早/中/晚期、春秋早/中/晚期、戰國早/中/晚期、秦、西漢、東漢、魏晉）各有秩。

### 6.3 无标签时按阶段赋默认时代（**必须标注为推断**）

站点只给部分实例分期标签。为让**每个实例**都能落到时间线上，按阶段赋默认值：

| 阶段 | 默认时代 | 依据 |
|---|---|---|
| 甲骨文 | 商代晚期 | 组类即更细分期 |
| 金文 | 商代晚期–戰國 | caption 自带时代 |
| 楚系简帛 | 戰國 | 郭店/包山/曾侯乙/望山皆戰國 |
| 秦系简牍 | 秦 | 睡虎地秦简 |
| 说文小篆 | 秦–東漢 | 小篆为秦制，《说文》成书东汉 |
| 隶书 | 秦–魏晉 | caption 自带时代 |
| 传抄古文字 | 漢–宋（傳抄，非主線） | 「传抄」性质，**不在主线**，宜单列 |
| 楷书 | 現代標準字形 | 用于字形对比 |

⚠️ `zdic_evolution` 在输出里会**明确标注**有多少例是「按阶段默认时代归类」，属**推断而非站点标注**。
引用时不得把推断说成站点分期。

### 6.4 两条「顺序」不是一回事

| 来源 | 次序 |
|---|---|
| `.glyph-evolution`（代表字形链） | 甲骨文 → 金文 → 楚系简帛 → **说文 → 秦系简牍** → 隶书 → 楷书 |
| `#glyph-instances`（阶段分组） | jiaguwen → jinwen → chuwenzi → **xiaozhuan → qinwenzi** → lishu → **chuanchao** |

⚠️ **站点固定次序不是严格年代序**：站点把「说文」排在「秦系简牍」之前（小篆属秦制，但《说文》成书东汉）；
且两条链**末段不同**（一条是楷书，一条是传抄古文字）。
**要年代序，必须用 caption 里的分期信息重排**，不能直接照抄站点次序。

### 6.5 降级行为：异体字会回落正字

`㝀`（好的异体字）实测：`字形对比` 仅 2 地、`#glyph-instances` **0 个阶段**、
`.glyph-evolution` **只有 1 项且回落为正字**：

```
演变链(1段): 好     图: //img.zdic.net/kai/cn/597D.svg   ← 597D 是「好」的码位
```

→ 解析器必须容忍「阶段缺失 / 回落正字」，**不得把回落的图当成该异体字自己的字形**。

---

## 7. 字形栅格化（SVG → PNG，零依赖）

### 7.1 为什么必须做

**簇 A 的算法服务是 PIL，只认位图。** 实测把它喂 SVG：

| 入参 | 结果 |
|---|---|
| `data:image/svg+xml;base64,…` → `/api/classification` | **500** `cannot identify image file <_io.BytesIO object …>` |
| `data:image/svg+xml;base64,…` → `/api/recognize/glyph-matching-single` | **500** 同上 |
| 谎报 `data:image/png` 包 SVG | **500** 同上 |

→ 想把本站字形交给算法服务判读，**必须先在本地栅格化**。这也是本簇唯一的重型技术项。

### 7.2 语法覆盖面（采样 11 个字形，覆盖十类字体）

| 项 | 实测 |
|---|---|
| 元素 | 仅 `svg` `g` `path`（**无** `rect`/`circle`/`use`/`text`） |
| `transform` | **完全没有** |
| `viewBox` | **恒为 `0 0 400 400`** |
| 路径命令 | `m c l h v z s`（**全为相对命令**） |
| 线条 | 无 `stroke`，全部为 `fill` 轮廓填充 |
| 颜色 | 近黑 `#010101 #010102 #000001 #010000 #010003/06 …`；近白 `#fbfcfa #fafbfa #fbfafc #fcfbfa …` |
| ⚠️ 特例 | **隶书样本无 `fill` 属性** → 必须按 SVG 默认 **黑** 处理，否则**整字丢失** |

→ 语法是**封闭小集**，无需任何依赖（PNG 编码用 Node 内置 `zlib`）。实现里额外支持绝对命令与 `q t`；
`a`（圆弧）样本中未出现，真遇到会**退化处理并记入 `warnings`**（不静默失真）。

### 7.3 三个实现要点

1. **nonzero 环绕必须保留边缘方向位**。这是最容易写错、且**结果全毁**的一条：
   若把所有穿越点的方向都记为 `+1`，外轮廓与内孔**同号** ⇒ **内孔会被填实**，字形糊成一团。
   必须把方向随边缘一起存：`[x0, y0, x1, y1, dir]`（`dir = q.y > p.y ? 1 : -1`）。
   实测：楚系简帛字形笔画内的白色封闭区因此得以正确保留。
2. **近白路径是隐藏水印**。甲骨文 SVG 里有 2 条 `#fbfcfa` 路径位于右下角（**不是字形**），
   是白底上不可见的水印；量化 `shade > 200 → 255` 后彻底隐去。黑色字形本体在 `<g fill="#010101">` 里。
3. **抗锯齿用超采样**（默认 3×：先按 3 倍尺寸扫描线填充，再盒式降采样），比解析式覆盖率简单且质量足够。

**渲染契约**：**黑字白底**（画布初始化为白，按**文档顺序**逐路径绘制——站点 SVG 是
先画近白「挖空」笔画、再画黑色字形本体，**顺序有意义**，不能按颜色分层简化）。

### 7.4 实测性能与验收

- 256×256、3× 超采样：**14–36 ms/字形**，PNG 约 **1.6–3.0 KB**（8 位灰度）。
- 目验：楷书「好」渲染正确（女+子 结构无误）；隶书（无 `fill`）、楚简（用 `s` 命令）均正确。
- 实现：`../dsh-plugin-obi/lib/svg-raster.js`（导出 `rasterizeSvg` / `svgToPngDataUrl` /
  `pathToPolygons` / `encodePngGray`）。
- 工具：`zdic_glyph_image`（产物为本地 PNG 路径，可直接作为图片参数传给 `obi_recognize` 等）。

---

## 8. 工具清单

### 8.1 簇 B 工具（9 个）

| 工具 | 作用 | 关键参数 |
|---|---|---|
| `zdic_char` | 字头档案：拼音/注音（含发音 mp3）、部首与部外笔画、总笔画、统一码与码位、笔顺、字形结构、**字形分析**、五笔/仓颉/郑码/四角、异体字 | `char` |
| `zdic_explain` | 释义：**基本解释**（按读音分组的义项＋例词）＋**详细解释**（按词性分组的释义、**书证**、例词） | `char`、`citations`（默认 true；关掉可显著缩短输出） |
| `zdic_dictionary` | 传世字书：**康熙字典**、**说文解字**、**说文解字注（段注）**、國語辭典 | `char`、`which` ∈ `all\|kangxi\|shuowen\|guoyu` |
| `zdic_phonology` | 音韵与方言：国际音标、唐代读音、中古音、上古音（黄侃/王力）、近代音、日/韩/越读音、各方言 | `char` |
| `zdic_evolution` | **历史字形演变路径**：7 段代表字形链 ＋ 各阶段计数与预览 ＋ 字形对比（陆/港/台/日/韩）；`stages` 可拉某阶段**全量实例**并按 caption 分期**重排为时间线** | `char`、`stages`（如 `jiaguwen` 或 `all`；省略＝只取预览，1 次请求）、`limit`（默认 12） |
| `zdic_oracle_refs` | **甲骨文实例清单**，把每条 caption 归一成 `{旧著录号, 合集号, 组类/分期}`——**合集号可直接喂 `obi_interpretation`**；另附《甲骨文編》《甲骨文字詁林》等页码 | `char`、`limit`（默认 30） |
| `zdic_glyph_image` | 字形 **SVG → PNG（黑字白底）** 并落盘，返回本地路径（可直接喂簇 A 的识别/比对工具） | `char`、`script`（`kai` 默认，或 7 个阶段键）、`index`（默认 0）、`size`（默认 256）、`out_path` |
| `zdic_related` | 形音类聚：同音字、同部首字、异体字（**候选池**，≠ 同字/通假） | `char` |
| `zdic_sitemap` | 官方 sitemap 枚举（**唯一合规的批量入口**）：`part` 给分片名（如 `chars_1`）列出该分片内的字符页 URL | `part`、`script` ∈ `hans\|hant`、`limit`（默认 40） |

### 8.2 跨簇桥接（1 个，**不属于任何一簇**）

| 工具 | 作用 | 关键参数 |
|---|---|---|
| `crosscheck_zdic_obi` | **仅做搬运与并列呈现，自身不产生结论**：先用簇 B 取该站认定的甲骨文合集号，再用簇 A 逐个取辞例，输出对照表（该版有无释文、释文是否真的出现该字、出现在什么句子里）；并可选把该站甲骨文字形栅格化后交给簇 A 识别，看两源是否指向同一个字 | `char`、`limit`（默认 8）、`glyph_checks`（默认 2，传 0 关闭） |

⚠️ 桥接工具的定位必须说清楚：

- 它**不属于簇 A，也不属于簇 B**，输出头部即标注「跨簇桥接·不属于任一簇」。
- **两源一致只提高可信度，仍不构成证明**；两源可能**同源于同一错误**（例如同一底本转录）。
- 若两源冲突，应**如实报告冲突**并检查是否分期/异体/转录差异所致，**不得择一而从**。
- 簇 A 未开启（`registerTools: false`）时，本桥接工具**不会注册**——它没有可搬运的第二端，注册只会误导。

---

## 9. 抓取礼仪与合规（硬约束）

1. **只走白名单**：`/hans/`、`/hant/`、`sitemap*`。`robots.txt` 的 `Disallow`（`/api/`、`/e/`、
   `/zadmin/`、`/member/`）一律不碰；白名单之外也一律拒绝。**绝不改走站点内部接口取巧**。
2. **串行 + 最小间隔**：默认 **≥350 ms/请求**（`zdicMinIntervalMs`），同实例内请求被强制串行化。
   不要并发轰炸——站点无防护不等于可以滥用。
3. **必须重试**：该站首个 TLS 连接常被 RST，默认重试 **4** 次（`zdicRetries`），退避 400 ms×尝试次数。
4. **本地磁盘缓存**：详情页 60–110 KB，重复抓取既浪费又不礼貌。默认缓存 **7 天**
   （`zdicCacheTtlMs`），未命中才发请求；`zdicOffline: true` 可完全离线（只用缓存）。
5. **UA 明示用途**：`dsh-plugin-obi-toolchain/<版本> (+oracle-bone-script research assistant; contact: local user)`，
   不伪装成搜索引擎或浏览器。
6. **`img.zdic.net` 必须带 `Referer: https://zdic.net/`**（实测不带会被 RST），且只允许该图片域。
7. **批量抓取前先抽样验证**：sitemap 可能滞后（`sitemap_indices.xml` 的 214 条 `/hans/bs/N/` 现已全部 404）。

---

## 10. 实测校验记录

### 10.1 字形规模与覆盖率

以「好」为例（详情页声称计数与逐阶段子页**逐一吻合**）：

| 字体 | 实例数 | 字体 | 实例数 |
|---|---|---|---|
| 甲骨文 | 34 | 秦系简牍 | 2 |
| 金文 | 27 | 隶书 | 13 |
| 楚系简帛 | 51 | 传抄古文字 | 43 |
| 说文小篆 | 1 | **合计** | **171** |

- **171 例全部解析出来**（与站点声称计数一致，无结构告警）。
- 带分期/组类标签者 57 例，重排后的时间线：

```
[11] 𠂤賓間 1 | 賓組 14 → [13] 歷組 3 | 商代晚期(金文) 7
  → [21] 西周中期 11 → [22] 西周晚期 3
  → [30] 春秋早期 1 → [32] 春秋晚期 4
  → [50] 秦 2 → [60] 西漢 5 | 漢(印徵) 2 → [61] 東漢 4
```

- 该字抽出**合集号 31 个**。
- 抽样 16 字、**606 例**：**545 例带合集号 = 89.9%**。
  旧著录简称分布（前 25）：`前 84 / 甲 83 / 佚 67 / 乙 59 / 後 41 / 鐵 37 / 粹 37 / 戩 23 / 京津 22 / 林 20 / 燕 20 / 明藏 15 / 存 12 / 寧滬 12 / 菁 11 / 拾 9 / 鄴 7 / 掇 7 / 續 6 / 鄴初下 6 / 河 6 / 福 4 / 師友 3 / 餘 3 / 京都 3`。

### 10.2 跨簇通道一：zdic 合集号 → 簇 A 辞例

「好」的 **31 个合集号**逐个查簇 A 的 `obi_interpretation(name="合集", id=…)`：

| 指标 | 数量 | 占比 |
|---|---|---|
| 库内**有释文** | 19 | **61.3%** |
| 释文中**确实出现「好」** | 16 | **51.6%** |

命中样例：

| 合集号 | 本站分期 | 簇 A 释文 |
|---|---|---|
| 合2623 | — | `（禦）帚（婦）好。` |
| 合7283 | — | `甲申卜，㱿鼎（貞）：乎（呼）帚（婦）好先𠬞人于龐。` |
| 合2638 | 賓組 | `□寅卜，韋鼎（貞）：（賓）帚（婦）好。` |
| 合13996 | 賓組 | `丁酉卜，𡧊（賓）鼎（貞）：帚（婦）好娩，王（占）曰："其隹（唯）甲娩，㞢（有）求（咎"` |
| 合32759 | 歷組 | `…卜…帚（婦）好…` |

按分期拆分：`賓組 14 片 → 有释文 8、含「好」7`；`歷組 3 片 → 1、1`；`𠂤賓間 1 片 → 1、0`。

> **16 片释文几乎全是「帚（婦）好」**，即商王武丁的配偶**婦好**。
> **但这不是「证明」**：约四成合号在簇 A 语料内查不到释文（其语料只覆盖所收录的著录），
> 查不到**只说明未覆盖，不构成否定**。

### 10.3 跨簇通道二：zdic 字形 → 栅格化 → 簇 A 识别

| 本站字形 | `classification` | `glyph-matching-single` 识别 |
|---|---|---|
| 好 · **甲骨文**（合6979 𠂤賓間） | `摹本单字` | **1. `好` ［高度相似］** ← 最高档 |
| 我 · **甲骨文**（合14248） | `摹本单字` | **1. `我` ［相似］** |
| 好 · 金文 | `摹本单字` | 1. 子庚［具有一定相似性］，2. `好` |
| 好 · 说文小篆 | `摹本单字` | 2. `好` |
| 好 · 隶书 | `摹本单字` | 前 4 均不相似（无「好」） |
| 好 · 楷书 | `摹本单字` | 前 4 均不相似（无「好」） |

相似度（摹本比对端点）：

| 比对 | distance |
|---|---|
| 楷书好 **自比**（基线） | **0.0** ✓ |
| 楷书好 vs 小篆好 | 1.20 |
| 楷书好 vs 甲骨文好 | 1.28 |

三条结论：

1. **全部字形都被判为「摹本单字」** ⇒ 「黑字白底 + 轮廓填充 + 灰度抗锯齿」的渲染结果正好落在算法服务
   期望的输入分布上，**方案方向正确，无需再调**。
2. **甲骨文两例 top1 全中**（`好` 高度相似、`我` 相似）——这是两簇互补最有价值的地方。
   但按 §2：这是**两个独立来源一致**，属「暂定」级证据，**不是证明**。
3. **跨字体 distance（1.20 / 1.28）远大于 0.8** ⇒ 印证了簇 A 的判据：
   不同书体的同字在摹本度量下本就相距很远，**比对只在同书体内有意义**，跨书体比对不可用来判同字。
   楷书/隶书识别不到「好」也符合预期——算法服务的目标是释读甲骨文，不是识别现代楷书。

### 10.4 离线解析器自检

```bash
node dsh-plugin-obi/test/zdic-parse.test.mjs
```

直喂工作区留档 HTML（`zdic_probe/out/hao_full.html`、`hao_jiaguwen.decoded.html`），**不访问网络**，
覆盖字头档案 / 基本解释 / 详细解释 / 字书（含段注）/ 音韵 / 演变链 / 字形对比 / 阶段预览 /
字形实例页 / 参考文献 / 侧栏 / caption 语法 / robots 合规 / 伪字还原，实测 **68 项断言全通过**。

### 10.5 站点层实测小结

| 项 | 结论 |
|---|---|
| 服务器 / 编码 | `nginx` 直出，`x-cache-status: HIT`，**UTF-8** |
| 反爬 | **无**（无 Cloudflare / 验证码 / UA 校验）；连发 8 次详情页均 200、15–55 ms |
| 唯一高频坑 | 首个 TLS 连接常被 `ECONNRESET`（约 1/3）→ 必须重试 |
| 图片 | 只有 SVG（同名 `.png`/`.jpg` 均 404）；**必须带 Referer** |
| 搜索 | `/search/` 与 `/zd/*` 均为 JS 骨架；站点正牌搜索接口在 `/api/` 下且**被 robots 禁止** |
| sitemap | 42 个子文件；`chars_1..6` 各 4 万条；`indices` 已部分失效 |
| 抓取成本 | 详情页 60–110 KB、字形页 ~21 KB、字形 SVG 4–8 KB |

---

## 附：与簇 A 的协作姿势（速查）

```
# 1) 拿拓片著录号（簇 B）
zdic_oracle_refs(char="好")

# 2) 用合号取辞例（簇 A）—— 一次一个合号
obi_interpretation(name="合集", id="7283")

# 3) 一键盘两簇（桥接；只并列，不下结论）
crosscheck_zdic_obi(char="好", limit=8, glyph_checks=2)

# 4) 字形判读链（簇 B 出图 → 簇 A 判读）
zdic_glyph_image(char="好", script="jiaguwen", index=0)   # → 本地 PNG 路径
obi_recognize(image="<上一步的路径>")
```

**始终记住**：本簇的输出是**第三方编纂者的判定**，簇 A 的输出是**模型/语料的推断**。
两者都不是结论；两条通道一致只把证据强度抬到「暂定」，要定论还须核对原拓与权威著录。
