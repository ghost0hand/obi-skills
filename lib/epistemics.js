/**
 * 来源与证据强度。
 *
 * 本插件只需要一个维度：这条结果是**谁产出的、能支持到什么程度**。
 * 判定强度不靠分类学，只靠这一列：来源 + 证据类型 + 已知局限。
 */

export const SOURCE = {
  OBI: '甲骨文算法服务',
  ZDIC: '汉典 zdic.net',
}

/** 每个工具的结果「能支持什么」。key = 工具名。 */
export const KINDS = {
  obi_classify: '模型分类（拓片/摹本）',
  obi_recognize: '形近候选（模型排序，非判定）',
  obi_radical: '构件拆解（模型）',
  obi_compare: '相似度打分（启发式，非判据）',
  obi_char_search: '语料检索',
  obi_image_search: '图搜图（向量近邻）',
  obi_text_search: '语料检索（著录释文）',
  obi_interpretation: '著录释文（语料原文）',
  obi_get_image: '取图（无推断）',
  obi_detect: '检测（模型）',
  zdic_char: '站点编纂条目',
  zdic_explain: '站点编纂释义',
  zdic_dictionary: '传世字书转录',
  zdic_phonology: '站点编纂音韵（含学术假说）',
  zdic_evolution: '站点字形谱系',
  zdic_oracle_refs: '站点著录号转录',
  zdic_glyph_image: '站点字形位图',
  zdic_related: '站点索引',
  zdic_sitemap: '站点索引',
}

/** 工具 description 末尾的统一注记：来源 + 能支持什么 + 「线索非结论」。 */
export function noteFor(toolName) {
  const kind = KINDS[toolName] ?? '未标注'
  const source = String(toolName).startsWith('zdic_') ? SOURCE.ZDIC : SOURCE.OBI
  return `｜来源：${source}（${kind}）· 线索非结论，单一来源不定论`
}

export default { SOURCE, KINDS, noteFor }
