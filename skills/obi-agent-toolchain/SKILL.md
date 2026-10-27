---
name: obi-agent-toolchain
description: 甲骨文(Oracle Bone Script)研究工具链。Use when 需要调用甲骨文识别/检索/释读/摹本生成的算法工具，需按专家考释方法对某个甲骨字做长程破译（字形分析→著录普查→辞例推勘→音义互证→综合成证），需把一个甲骨单字**拆成部件并标注像素框**（首选策略：先用出土地版号去查赵伟《殷墟甲骨语词汇释》的字头「从X，从Y」，再用构件码渲染核对、实体图比对，最后用几何分析贴准边界），**需要对整片拓片一次拿到「逐字框＋阅读顺序（语序）＋逐句释文串」**（阅读顺序预测服务：YOLO 检测 → GNN 语序 → 字头表隶定），或需把算法返回的 <tag_*_hash_name> 哈希名标签解析成可展示的图片。含即用代码、完整推理链路、构件拆件工作流与三个即用脚本（analyze_glyph.py / parts_annotate.py / seq_tools.py）、标签可视化方案与实测校验记录。
---

# OBI 甲骨文研究工具链

本 skill 让任意 agent（Claude Code / 其他 LLM agent）**无需复刻原 LangGraph 链路**即可直接调用甲骨文研究算法工具，并指导 agent 按**专家破译甲骨字的方法**执行一条长程推理链路，从单字线索一路推到结论；同时说明**算法返回的哈希名（hash name）如何取回成图片并可视化**。

- 即用客户端代码：同目录 `obi_tools.py`（`from obi_tools import ObiToolClient`）。
- 拓片著录缩写对照表：同目录 `rubbing_abbr.md`。
- 所有算法工具均是对算法服务的 REST 封装，`POST {API_BASE_URL}{端点}`，JSON body。
- **整片语序 + 逐句释文**：同目录 `seq_tools.py`（`from seq_tools import SeqToolClient, ZitouIndex`），见 **§13**。

> **本文档描述的是「簇 A」**（甲骨文算法服务）。另有一个独立技能 `zdic-toolchain` 描述「簇 B」（汉典 zdic.net 站点）。
> 两者**不是一个簇**，见下节。另有**第三类来源**（既不属于 A 也不属于 B）：`obi-data-api`（§11）与
> **整片阅读顺序预测服务**（§13）——后者是本技能里唯一能一次给出「语序 + 释文串」的来源。


---

## 分簇声明与证据的怀疑原则（**先读这一节**）

> 本节为无编号的前置章节，以免打乱后文 `§0`～`§10` 的编号与既有交叉引用。

### A. 同一个空间集合里有两个**互不相同的簇**

本工具链的工具处在同一个插件空间（`dsh-plugin-obi-toolchain`）里，但**分属两个来源不同、必须分别评估的簇**：

| 簇 | 工具前缀 | 来源 | 它"知道"什么 | 典型失败模式 |
|---|---|---|---|---|
| **簇 A** | `obi_*` | 甲骨文算法服务（模型推理 + 语料检索） | 形近候选、相似度、语料内释文与组类统计 | 相似度是启发式而非判据；字形匹配返回**形近邻域**不是本字出现处；语料未覆盖的著录查不到释文 |
| **簇 B** | `zdic_*` | 汉典 zdic.net（第三方字典网站） | 拼音音韵、字书条目、历代字形谱系、拓片著录号 | 字形归属与分期标签由该站编者判定，可能有误；转录可能有排版错漏；可能滞后 |
| **桥接** | `crosscheck_*` | 无（只搬运） | —— | 只并列呈现；**一致 ≠ 证明**，两源可能同源于同一错误 |

**两簇不是一个东西**，不得互相代替、不得把一簇的结论当作对另一簇的验证通过。它们能互相调用（zdic 出合集号 → `obi_interpretation` 取辞例；zdic 出字形 SVG → 栅格化 → `obi_recognize` 识别），
目的只是让证据**并列**，不是让结论**合并**。跨簇调用由 `crosscheck_zdic_obi` 等桥接工具承担。

### B. 怀疑原则（对**所有**来源一律适用）

> 以下正文**逐字取自**插件 `lib/epistemics.js` 的 `DOCTRINE` 常量（单一事实来源），
> 由 `node test/sync-doctrine.mjs` 校验一致性；改内容请改常量再跑 `--write`，不要手改本节。

<!--DOCTRINE:BEGIN 自动生成，请勿手改；改 lib/epistemics.js 的 DOCTRINE 后运行 node test/sync-doctrine.mjs --write-->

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

<!--DOCTRINE:END-->

### C. 结论的呈现方式

按**证据强度分级**输出，而不是给一个模糊的确定语气：

- **已证**（两个以上独立来源一致，且已排查反证）
- **暂定**（两源一致但未穷尽反证）
- **存疑**（仅单一来源，或来源之间有冲突）
- **未定**（证据不足，如实说明缺什么证据）

> 同一份怀疑原则也写在 `zdic-toolchain` 技能与插件的 `lib/epistemics.js`（`DOCTRINE` 常量）里，三处内容须保持一致。

---

## 0. 先看这里：12 条实测要点（2026-09 现网核对，旧版文档有误，已更正）

| # | 要点 | 说明 |
|---|---|---|
| 1 | **图片入参必须是 data URL** | `image_base64` 传裸 base64 会 **400**：`image_base64 非法，请以 data: 开头、英文逗号分隔，示例格式：data:image/png;base64,iVBORw0KG...`。旧版本文档说的「服务端要裸 base64」**已失效**。 |
| 2 | `image_path` ≠ 客户端本地路径 | `image_path` 只接受**服务端图片资源目录下的文件名**，即算法返回的哈希名（`bmrfvifjzieqejoazrmvxbuolwmh.jpg`）。传本地绝对路径 → **400** `从服务器路径读取图片失败: 404: 服务器图片资源目录下不存在 …`。本地文件请转 data URL。 |
| 3 | **哈希名可直接喂回工具** | 把结果里 `<tag_xxx_hash_name>NAME.jpg</tag_xxx_hash_name>` 去掉标签后作为 `image_path` 传入下一个工具，服务端自己取图，**无需下载再上传**。这是官方串联姿势（原项目 `GLOBAL_TOOL_PROMPT`：「需要进入传入的 image_path 为 kkk…jpg，需要将标签去除」）。**注意**：只有**已物化**的哈希名才行；未物化的会 400 `服务器图片资源目录下不存在 …`。先用 `client.image_available(name)` / `client.pick_chainable(result)` 挑一个可用的（实测同一结果里约 10/27 可物化）。 |
| 4 | 展示图片用 `GET /images/{哈希名}` | 返回**原始图片字节**（非 JSON）。部分名字未物化 → 404 `{"detail":"未找到该图片"}`，属正常，换别的候选图即可，不影响结论。 |
| 5 | `image_url` 服务器自行下载，**超时仅 5 秒** | 易 Read timeout（400 `下载图片过程报错: …Read timed out. (read timeout=5)`）。能用 data URL / 哈希名就别用 URL。 |
| 6 | `/api/retrieval/rubbing-text` 只吃拓片整图 | 喂摹本单字 → **500** `{"detail":"expected string or bytes-like object"}`。 |
| 7 | 有一个未见于原项目源码的端点 `glyph-matching-single-qpc` | 见 §3.2：返回**字头（simple_char）+ 数据集 asset 路径**，是工具级的「同字判定」，比相似度打分更硬。 |
| 8 | **比对类接口的两张图不能混用入参形式** | `compare_obc`（`/api/recognize/glyph-compare`）要求两张图**全 base64 / 全 url / 全 path**，混用 → **400** `图片只能选择全部用 url 或者 base64 或者路径，不能混用`。客户端 `_img_pair()` 已自动统一为 base64。**拓片比对端点 `/api/recognize/rubbing-glyph-compare` 已从现网下线**（实测 404，`openapi.json` 中亦无此路径），不要再调用。 |
| 9 | **`interpretation-text` 的响应是对象嵌套，不是数组** | 实测结构：`data.interpretation = { name, interpretation: [释文…], retrieval: [候选…] }`。`id` 传**空串 `""`** 即进入「释文模糊检索」模式：此时 `interpretation` 为 **`null`**、候选在 `retrieval`（实测 `[{collection:"合集1", text:"…"}]` 共 23 条）。**切勿对 `data.interpretation` 做 `Array.isArray` 判断**——插件曾因此把**每一次成功返回**都误报成「库内无释文」。 |
| 10 | **`glyph-matching-single-qpc` 也吃 `top_k`（文档默认 5）** | 实测同一张图 `top_k=3 / 10 / 20` 分别返回 **2 / 5 / 5** 个字头组，且**组内样本数同步变化**。看同字族务必显式传大值，否则拿到的是被截断的族（这也意味着此前记录的「组内样本 N 个」是**下界**）。 |
| 11 | **`glyph-matching-db` 的真实结构：`data.results` 六个子结构** | `data.results = { obimd, xiaojing, 143w, simple_char, agent_infos, statistic }`。`agent_infos`（实测 50 条）＝**含该字的完整释文**，`{"tag":X}` 精确标出该字在句中的位置，附 `rubbing_name`（如 `合集31487`）；`statistic` ＝分期组类计数（`{组类:{count,percent}}`）；`143w`（实测 200 项）＝143 万字库匹配，含 `position`（框坐标）`distance` `bookName`/`bookItemId`/`bookRealName`/`oracle_texts`；`obimd` 每片含 `annotate`（逐句 tokens + 每字框坐标与切图哈希名）、`hit`、`tpCategory`。 |
| 12 | **目标检测只面向「整片」，不可用于单字** | `/api/detection/rubbing`（拓片整图）与 `/api/detection/fasical`（摹本整图）用于**整片逐字检出**；喂单字图属超范围使用，结果不可作字形拆件证据。单字一律直接用 `obc_recognizer` / `radical_recognizer`。 |

---

## 1. 专家如何破译甲骨字（方法论，必读）

现代甲骨文考释承继王国维**二重证据法**（地下材料甲骨与传世文献互证）、孙诒让《契文举例》、罗振玉、于省吾**"字形为本、辞例为证"**、唐兰**偏旁分析法**、郭沫若、裘锡圭等一脉。核心是**形、音、义、用**四维互证，四维证据一致才敢下结论。

### 1.1 形 —— 字形分析
- **拆构件**：把待释字拆成偏旁/部首，判断六书（象形/指事/会意/形声/转注/假借）。甲骨文象形、会意字多，形声字渐多。
- **辨部首**：先认出部首，再按部首类聚同部字，可大大缩小考释范围。
- **溯源对勘**：甲骨 → 金文 → 小篆 → 隶楷，沿字形演变链找今字；《说文解字》是主要桥梁。
- **字形比对**：与已知字库中的字两两比对相似度，锁定形近候选。
- 字形近似的构件要特别当心：**午（杵）与牛（牛头）在甲骨文中几近同形**，是历代释读分歧的高发点（详见 §1.6 案例提示）。

### 1.2 用 —— 同字普查 + 辞例推勘
- **同字普查**：检索 105 本甲骨著录及其释文，查前人是否已释此字、释为何字、在哪些卜辞出现。
- **辞例推勘（最关键）**：读该字在卜辞中的**语境**——
  - 句法位置：处于王/人名/地名/族名/祭名/贞人名/时间词等哪一位置，由位置反推词性；
  - 固定搭配与对贞：正反对贞（"王占曰…"）、同版异辞、成套卜辞互证；
  - 由**义类**归纳：年、月、节令、祭祀对象、田猎、征伐等义类。

### 1.3 音 —— 音韵互证
- 依**谐声**（形声字的声符）、**通假**（借音表义）、与今字读音对应关系反推读音。

### 1.4 义 —— 义类归纳
- 由辞例归纳义类，再与字形、读音互相印证，收敛到唯一解。

### 1.5 综合成证
- 形、音、义、用四维证据**一致**才定释；任一一维矛盾，就回到字形分析换候选重走链路。
- 只有「形 + 用」两维有据、音义无证时，结论应写成**「形已明、义未定」的未释字**，不得凭字形附会成常用字。

### 1.6 一条踩坑提醒
释读一个罕见字时，**不要被同页/同条目的邻近字条带跑**。例：某字所在的《甲骨文字诂林》条目内同时讨论「御/禦」（罗振玉「从彳从午（象馬策）」、王国维「从午从卩」），但该字自身按专著分析是「从行、从牛」，二者的中栏构件（午／牛）本就形近，属**不同的字**。

---

## 2. 长程推理链路（agent 必须顺着走，勿只调一两个工具就输出）

对**未释/待释单字**的标准破译流程（每步产出证据，喂给下一步）：

```
① 输入归一化
   └─ 整片拓片/摹本 → classify_image 判类型 → rubbing_interpretation / fasical_interpretation 检测
       → crop_images 逐字裁剪，取出待释单字；单字图直接进入②
② 字形初判（形）
   └─ obc_recognizer 拿今字候选；radical_recognizer 拆部首、锁形类
③ 同字判定与普查（用）
   └─ single_char_qpc 拿「字头 + 同组 asset」（工具级同字判定，最硬）
   └─ char_retrieval 查形近字在 105 本著录的拓片编号（注意：是形近邻域，不是本字出现处）
   └─ retrieve_image 以图搜图，找出文献中同形/近形字所在片段（得分越低越像）
④ 取证（用）
   └─ 用③得到的编号 → interpretation_retrieval 取完整释文；
      retrieve_text 检索辞例、相关考释论述（可多次，每次只含一个主题）
⑤ 校验（形）
   └─ compare_obc / rubbing_compare_obc 把候选字与待释字两两比对，相似度<0.8 才可信
   └─ 必做自比基线（自己和自己的距离应为 0），确认度量尺度
⑥ 辞例推勘（用·义）
   └─ 读④的释文语境：句法位置、对贞、义类，由功能反推音义
⑦ 综合成证
   └─ 形音义用四维一致才定释；不一致 → 回到②换候选重走
   └─ 最终报告按 音 / 形 / 意 / 用 四维组织，引用文献用 [1][2] 格式
   └─ 报告中引用的哈希名标签用 §7 的方式转成可展示图片
```

**决策分支**：
- 纯文本提问（无图）→ 只用检索类：`retrieve_text` / `interpretation_retrieval`。
- 拓片转摹本需求 → `complete_fasical_generator`（整片）/ `single_fasical_generator`（单字）。
- 两个单字比较 → `compare_obc`（摹本）/ `rubbing_compare_obc`（拓片）。
- **要给「整片」一次读出语序与释文串**（而不是逐字问）→ **§13 阅读顺序预测服务**（本地起后端 + `seq_tools.py`）；
  它只给「检测 + 查表」，拿到候选释文后**仍须回本链路 ④⑥ 做辞例推勘**。
- 需要把结果里的图给用户看 → §7（`resolve_tag_images` / `tags_to_markdown`）。

**终止条件**：只有当形音义用四维证据都收集到、或所有候选都被排除时才写结论；否则继续调用工具补充证据，不得凭空主观猜测。

---

## 3. 工具总览（17 项：15 算法 + 图片取回 + 同字匹配）

### 3.1 算法工具

| 工具 | 端点 | 关键参数 | 返回语义 |
| --- | --- | --- | --- |
| `obc_recognizer` | `/api/recognize/glyph-matching-single` | image | 单字识别，今意候选 + **四级中文等级**（`高度相似` ＞ `相似` ＞ `具有一定相似性` ＞ `不相似`；**不是数值**，别拿它当距离比大小）；候选带 `<tag_font_match>` 编码与 `<tag_font_match_hash_name>` 图 |
| `single_char_qpc` | `/api/recognize/glyph-matching-single-qpc` | image, **top_k（默认 5）** | **字头（simple_char）+ 数据集 asset 路径列表**；同字判定（见 §3.2）。`top_k` 同时限制组数与组内样本数 |
| `radical_recognizer` | `/api/recognize/radical` | image | 部首列表 + 得分（越高越好，最高 1） |
| `compare_obc` | `/api/recognize/glyph-compare` | image1, image2（**两者须同形式**） | 两摹本相似度（欧氏距离，越小越好，<0.8 可信） |
| ~~`rubbing_compare_obc`~~ | ~~`/api/recognize/rubbing-glyph-compare`~~ | — | **端点已下线（现网 404）**，不要再调用 |
| `char_retrieval` | `/api/recognize/glyph-matching-db` | image（**无 top_k，服务端内部截断 200 片**） | `data.results` 六个子结构：`143w`＝**143 万字库匹配（主输出）**，含 `position`/`distance`/`bookName`/`bookItemId`/`oracle_texts`；`obimd`+`statistic`+`agent_infos`＝105 本著录的辞例命中（`agent_infos` 含**完整释文**与 `{"tag":X}` 位置标记）；`simple_char`＝字头 |
| `retrieve_image` | `/api/retrieval/image` | image, top_k（文档默认 5，客户端常用 10） | 文献同形图**哈希名** + 得分（越低越相似；>0.9 可信度大降） |
| `retrieve_text` | `/api/retrieval/text` | text, top_k（默认 5） | 相关文本 top-k；`#编码#` 为图片占位，引用须原样保留；正文里的 `page_number:NNN` 是**页码标记**，需自行抽出（易被截断） |
| `interpretation_retrieval` | `/api/retrieval/interpretation-text` | name, id | 按著录名+编号取释文（name: 合集/合补/花东/屯南，支持模糊如「合」；id: 如 2、3反、123正）。**`id=""` ⇒ 释文模糊检索**。响应为 `data.interpretation = {name, interpretation, retrieval}` **对象** |
| `rubbing_retrieval` | `/api/retrieval/rubbing-text` | image（**仅拓片整图**） | 拓片检索 top2（越大越好，<0.8 基本不可信）。**DSH 插件暂无对应工具** |
| `rubbing_interpretation` | `/api/detection/rubbing` | image（**仅拓片整图**） | 拓片整片目标检测，返回 boxes + 各框 code / 切图哈希名（**不可用于单字图**）。**框疑为中心式 `[cx,cy,w,h]`（暂定，见 §13.5 坑 7）；且此接口不给语序、不给释文串**——要语序请用 §13 |
| `fasical_interpretation` | `/api/detection/fasical` | image（**仅摹本整图**） | 摹本整片目标检测，返回 boxes 同上（**不可用于单字图**） |
| `complete_fasical_generator` | `/api/generation/complete-fasical` | image | 拓片整图 → 摹本（`<tag_complete_fasical>哈希名</tag_complete_fasical>`）。**DSH 插件暂无对应工具** |
| `single_fasical_generator` | `/api/generation/single-fasical` | image | 拓片单字 → 摹本（`<tag_single_fasical>哈希名</tag_single_fasical>`）。**DSH 插件暂无对应工具** |
| `classify_image` | `/api/classification` | image | 拓片/摹本分类（单字与整片共四类 + other） |
| `crop_images` | （本地 PIL 裁剪，无 HTTP） | image, boxes | 按框裁剪，返回 `{单字data_url: box}`。**注意：检测框的坐标基准（原图像素／归一化／内部缩放）未见文档**，整片逐字裁剪前须先用一次已知尺寸的图校准 |

### 3.2 `single_char_qpc` 为什么重要（本次新发现）

OpenAPI（`GET {API_BASE_URL}/openapi.json`）里有该端点，但原项目源码未使用。实测返回：

```json
{"status":0,"msg":"success","data":[
  {"simple_char":"󂸨","path":["/2610-2929-og0wxgpr27/2610A-og0wxgpr27/1-诂林2327-og0wxgpr27.png",
                               "/2610-2929-og0wxgpr27/2610A-og0wxgpr27/2-合16229-9we6ac4b7k.png"]},
  {"simple_char":"沈","path":["/204-1562-8xhrt6fscw/204A-8xhrt6fscw/10-合5505-h1v4ef6nqt.png"]},
  {"simple_char":"牧","path":["/1773-1209-lsh0azwee5/1773B-4ngyfl15yr/17-诂林1555C-4ngyfl15yr.png",
                              "/1773-1209-lsh0azwee5/1773B-4ngyfl15yr/22-屯4033-kkanmboam8.png"]}]}
```

- `simple_char`＝**字头**：已释字给出今字（沈、牧），未释字给**私用区字符**（`󂸨`）；同一字头在 `char_retrieval` 返回的 `simple_char` 字段里也会出现，可互相印证。
- `path`＝该字头在**数据集资源库**里的样本：目录名形如 `{字头编号}-{页码}-{会话}/`，样本名形如 `{序号}-{出处}-{会话}.png`（`诂林2327`＝《甲骨文字诂林》2327 号字头，`合16229`＝《合集》16229）。
- **top1 的 path 列表里同时出现哪几个样本，就是平台认定的「同一个字」**——比相似度阈值硬得多，是判「同字」的首选证据。
- 次位候选（如 沈＝水+牛、牧＝牛+攴）恰好共享构件，可反向印证部件分析。
- 注意：这些 `path` 里的 asset 文件名**不能**通过 `/images/` 取回（实测 404）；能取回的是算法结果里的**哈希名**（§7）。

### 3.3 图片取回工具

| 工具 | 端点 | 说明 |
| --- | --- | --- |
| `get_image` | `GET /images/{哈希名}` | 返回原始图片字节；未物化 → 404 `{"detail":"未找到该图片"}` |
| `get_image_base64` | 同上 + 转码 | 返回 data URL，可直接再喂给算法工具 |
| `save_image` | 同上 + 落盘 | 保存到 `./obi_images/{哈希名}`，返回路径 |

图片入参统一支持 `image_base64` / `image_url` / `image_path` 三种形式，客户端 `_img()` 会自动归一化（见 §4）。

---

## 4. 图片入参：data URL 是硬性要求（旧文档已失效）

服务端**只接受 data URL 形式的 image_base64**。对照实测：

| 入参形式 | `/api/classification` 结果 |
|---|---|
| 裸 base64 | **400** `image_base64 非法，请以 data: 开头、英文逗号分隔…` |
| `data:image/jpeg;base64,…` | 200 `{"status":0,"data":{"预测类别":"摹本单字"}}` |
| `data:image/png;base64,…` | 200 |
| 本地路径（经 `image_path`） | **400** `从服务器路径读取图片失败: 404: 服务器图片资源目录下不存在 <路径>` |

`obi_tools.py` 的 `_img()` 优先级（已按实测修正）：

```
data URL（原样透传）> http(s) URL > 本地路径（读盘转 data URL）
                     > 哈希名（默认作 image_path 交服务端取图）> 裸 base64（自动补前缀）
```

转换代码（含在 `obi_tools.py` 内）：

```python
import base64, io, os

def to_data_url(image, fmt="PNG"):
    """任意图片输入 -> data URL（服务端唯一可靠形式）。"""
    if isinstance(image, Image.Image):                 # PIL 对象
        buf = io.BytesIO(); image.save(buf, format=image.format or fmt); data = buf.getvalue()
    elif isinstance(image, (bytes, bytearray)):        # 原始字节
        data = bytes(image)
    elif isinstance(image, str) and image.startswith("data:"):
        return image                                   # ★ 已是 data URL：原样返回，切勿剥前缀
    elif isinstance(image, str) and os.path.exists(image):
        with open(image, "rb") as f: data = f.read()
    else:                                              # 裸 base64
        return f"data:image/png;base64,{image.strip()}"
    return "data:image/png;base64," + base64.b64encode(data).decode()
```

> 老版本 `obi_tools.py` 的 bug：`data:` 分支执行 `image.split(",",1)[1]` 把前缀剥掉再发 → 图片类接口**全部 400**；本地路径又走 `image_path` → 服务端也读不到。现已修复。

---

## 5. 直接调用示例

```python
from obi_tools import ObiToolClient, image_to_base64, strip_tags

client = ObiToolClient()          # 默认 API_BASE_URL；可 ObiToolClient("http://...") 覆盖
client = ObiToolClient(hash_name_mode="data")   # 哈希名改为「下载后转 data URL」上传

# ── 纯文本检索（无图）
client.retrieve_text("王宾", top_k=5)
client.interpretation_retrieval("合集", "123正")

# ── 单字破译链路（长程任务）：本地图片会自动转 data URL
img = r"F:\path\to\char.png"
evidence = client.obc_recognizer(img)      # 形初判
client.radical_recognizer(img)             # 部首
client.single_char_qpc(img)                # 同字判定（推荐）
client.char_retrieval(img)                 # 形近普查
client.retrieve_image(img, top_k=10)       # 以图搜图（拿文献哈希名）

# ── 串联：把上一步结果的哈希名直接喂回下一个工具（服务端自取图）
r1 = client.retrieve_image(img, top_k=3)
name = r1["data"]["results"][0]["content"]["file_names"][0]["tag_name"]   # 注意 data.results 层级
name = strip_tags(name)                    # '<tag_document_hash_name>x.jpg</tag_document_hash_name>' -> 'x.jpg'
client.obc_recognizer(name)                # ← 直接把哈希名当图片传
client.compare_obc(img, name)

# ── 两字比较（别名/路径/base64/哈希名均可）
client.compare_obc("a.png", "b.png")
client.compare_obc(img, name)              # 自比基线：client.compare_obc(img, img) == 0

# ── 取图与可视化（详见 §7）
client.get_image("bmrfvifjzieqejoazrmvxbuolwmh.jpg")        # -> bytes
client.save_image("bmrfvifjzieqejoazrmvxbuolwmh.jpg")       # -> ./obi_images/xxx.jpg
client.tags_to_markdown(str(r1))                            # -> Markdown（图片用 ![]() 渲染）
```

等价 curl（注意 `data:` 前缀）：

```bash
curl -X POST "$API_BASE_URL/api/recognize/glyph-matching-single" \
  -H "Content-Type: application/json" \
  -d '{"image_base64": "data:image/png;base64,iVBORw0KGgo..."}'

# 取图（返回原始字节，不是 JSON）
curl -o glyph.jpg "$API_BASE_URL/images/bmrfvifjzieqejoazrmvxbuolwmh.jpg"
```

---

## 6. 即用客户端代码

同目录 `obi_tools.py` 为完整实现（推荐直接 import）。核心逻辑如下，可与文件对照：

```python
import base64, io, os, re, requests
try:
    from PIL import Image
except ImportError:
    Image = None

API_BASE_URL = "https://obi-gateway.example.com/obi"
HASH_NAME_RE = re.compile(r"^[a-z]{16,48}\.(?:jpg|jpeg|png|webp|bmp|gif)$", re.I)
IMAGE_TAG_NAMES = ("tag_document_hash_name", "tag_font_match_hash_name",
                   "tag_all_font_match_hash_name", "tag_object_detection_crop",
                   "tag_complete_fasical", "tag_single_fasical")
_TAG_RE = re.compile(r"<(tag_[a-z_]+)>(.*?)</\1>", re.S)   # ★ 标签名连 `tag_` 前缀一起捕获

def to_data_url(image, fmt="PNG"):                 # 见 §4
    ...
def image_to_base64(image, fmt="PNG", add_prefix=True):
    du = to_data_url(image, fmt)
    return du if add_prefix else du.split(",", 1)[1]
def is_hash_name(s):        return bool(HASH_NAME_RE.match((s or "").strip()))
def image_url(name, base_url=API_BASE_URL):  return f"{base_url.rstrip('/')}/images/{name}"
def iter_tags(text):        return [(m.group(1), m.group(2)) for m in _TAG_RE.finditer(text or "")]
def strip_tags(text):       return _TAG_RE.sub(lambda m: m.group(2), text or "")

class ObiToolClient:
    def __init__(self, base_url=API_BASE_URL, timeout=120, hash_name_mode="path"):
        self.base_url = base_url.rstrip("/")
        self.session = requests.Session()
        self.session.headers["Content-Type"] = "application/json"
        self.timeout, self.hash_name_mode = timeout, hash_name_mode

    def _post(self, ep, payload):
        r = self.session.post(f"{self.base_url}{ep}", json=payload, timeout=self.timeout)
        if r.status_code >= 400:                     # 保留服务端 detail，便于定位
            raise requests.HTTPError(f"{r.status_code} {ep} -> {r.text[:400]}", response=r)
        return r.json()

    def _img(self, image, field="image"):
        """data URL（透传）> url > 本地路径（转 data URL）> 哈希名 > 裸 base64"""
        if image is None: return {}
        if Image is not None and isinstance(image, Image.Image):
            return {f"{field}_base64": to_data_url(image)}
        if isinstance(image, (bytes, bytearray)):
            return {f"{field}_base64": to_data_url(image)}
        if isinstance(image, str):
            s = image.strip()
            if s.startswith("data:"):                return {f"{field}_base64": s}   # ★ 不剥前缀
            if s.startswith(("http://", "https://")):return {f"{field}_url": s}
            if os.path.exists(s):                    return {f"{field}_base64": to_data_url(s)}
            if is_hash_name(s):
                if self.hash_name_mode == "data":
                    return {f"{field}_base64": self.get_image_base64(s)}
                return {f"{field}_path": s}          # 服务端资源目录取图
            return {f"{field}_base64": to_data_url(s)}
        raise ValueError(f"无法识别的图片输入: {type(image)}")

    def get_image(self, file_path):                  # GET /images/{name} -> bytes
        r = self.session.get(f"{self.base_url}/images/{file_path.lstrip('/')}", timeout=self.timeout)
        if r.status_code >= 400:
            raise requests.HTTPError(f"{r.status_code} /images/{file_path} -> {r.text[:200]}", response=r)
        return r.content
    def get_image_base64(self, file_path):  return to_data_url(self.get_image(file_path))
    def save_image(self, file_path, out_path=None): ...
    def image_available(self, file_path):            # 能否取到（决定能否串联）
        try: self.get_image(file_path); return True
        except Exception: return False
    def pick_chainable(self, text_or_obj, limit=None): ...   # 挑第一个可取的哈希名

    # 识别
    def compare_obc(self, i1, i2):
        return self._post("/api/recognize/glyph-compare", self._img_pair(i1, i2))          # 自动统一入参形式
    # 注：rubbing_compare_obc(/api/recognize/rubbing-glyph-compare) 已从现网下线（404），已移除
    def radical_recognizer(self, image):  return self._post("/api/recognize/radical", self._img(image))
    def obc_recognizer(self, image):      return self._post("/api/recognize/glyph-matching-single", self._img(image))
    def single_char_qpc(self, image):     return self._post("/api/recognize/glyph-matching-single-qpc", self._img(image))
    def char_retrieval(self, image):      return self._post("/api/recognize/glyph-matching-db", self._img(image))
    # 检索
    def retrieve_image(self, image, top_k=10):
        return self._post("/api/retrieval/image", {**self._img(image), "top_k": top_k})
    def retrieve_text(self, query, top_k=10):
        return self._post("/api/retrieval/text", {"text": query, "top_k": top_k})
    def interpretation_retrieval(self, name, id):
        return self._post("/api/retrieval/interpretation-text", {"name": name, "id": id})
    def rubbing_retrieval(self, image):   return self._post("/api/retrieval/rubbing-text", self._img(image))
    # 检测 / 生成 / 分类
    def rubbing_interpretation(self, image):  return self._post("/api/detection/rubbing", self._img(image))
    def fasical_interpretation(self, image):  return self._post("/api/detection/fasical", self._img(image))
    def complete_fasical_generator(self, image): return self._post("/api/generation/complete-fasical", self._img(image))
    def single_fasical_generator(self, image):   return self._post("/api/generation/single-fasical", self._img(image))
    def classify_image(self, image):      return self._post("/api/classification", self._img(image))
    # 可视化
    def resolve_tag_images(self, text_or_obj, out_dir=None, download=True): ...
    def tags_to_markdown(self, text, out_dir=None, image_mode="remote", base_url=None): ...
```

---

## 7. 标签与哈希名 → 可视化（重点）

### 7.1 标签总表（来自原项目 `GLOBAL_TOOL_PROMPT`）

算法返回的 `<tag_*>` 在最终回答中必须**原样保留**（OBI 前端据此渲染）；作为工具入参时需**去掉标签**只留值。

| 标签 | 值含义 | 可视化方式 |
| --- | --- | --- |
| `<tag_document_hash_name>NAME.jpg</tag_document_hash_name>` | 文献中的摹本/拓片图（哈希名） | `GET /images/NAME.jpg` → `![](…)` |
| `<tag_font_match_hash_name>NAME.jpg</tag_font_match_hash_name>` | 乔老师字库对应图片（哈希名） | 同上 |
| `<tag_all_font_match_hash_name>NAME.jpg</tag_all_font_match_hash_name>` | 143 万字库匹配结果（哈希名） | 同上 |
| `<tag_object_detection_crop>NAME.jpg</tag_object_detection_crop>` | 目标检测切图（哈希名） | 同上 |
| `<tag_complete_fasical>NAME.jpg</tag_complete_fasical>` | 拓片整图生成的摹本（哈希名） | 同上 |
| `<tag_single_fasical>NAME.jpg</tag_single_fasical>` | 拓片单字生成的摹本（哈希名） | 同上 |
| `<tag_document>文档名.txt</tag_document>` | 文档名 | 渲染为《文档名》 |
| `<tag_document_real_name>SLZYQR-23</tag_document_real_name>` | 该文档内的真实编号 | 文本 |
| `<tag_font_match>U60D25</tag_font_match>` | 乔老师字库**编码**（不是图） | 文本/代码（如 `` `U60D25` ``） |
| `<tag_rubbing_name>合,1</tag_rubbing_name>` | 拓片号（**agent 自己生成**，缩写见 `rubbing_abbr.md`） | 渲染为链接/〔拓片 合,1〕 |
| `<tag_user_input>https://…</tag_user_input>` | 引用用户输入的链接（**agent 自己生成**） | 链接 |

另外，`retrieve_text` 返回的正文里 `#编码#` 是**图片占位符**，引用时须原样保留。

### 7.2 两种用法

**用法一：喂回工具（串联，推荐）**——哈希名去标签后当 `image_path`：

```python
r = client.retrieve_image(img, top_k=3)
name = strip_tags(r["data"]["results"][0]["content"]["file_names"][0]["tag_name"])  # -> 'wegii…jpg'
client.obc_recognizer(name)        # 服务端自己取图，无需下载
client.compare_obc(img, name)
```

⚠️ **前置条件：该哈希名已物化**。未物化的名字走 `image_path` 会 400，走 `/images/` 会 404——两条路都不通。所以串联前先挑一个可用的：

```python
client.image_available(name)                 # -> True/False（探测 /images/{name}）
name = client.pick_chainable(r)              # 从整个结果里挑第一个可取的哈希名（全不可取 -> None）
if name:
    client.obc_recognizer(name)
else:
    # 退化策略：换 top_k 再检索、或直接用本地图/其它候选，不要卡在 404 上
    ...
```

**用法二：取回成图片给用户看**——`GET {API_BASE_URL}/images/{哈希名}`：

```python
client.get_image("bmrfvifjzieqejoazrmvxbuolwmh.jpg")   # bytes（JPEG/PNG）
client.save_image("bmrfvifjzieqejoazrmvxbuolwmh.jpg")  # -> ./obi_images/bmrf…jpg
client.tags_to_markdown(str(result))                   # 整段结果 -> Markdown
client.resolve_tag_images(result, out_dir="./imgs")    # {哈希名: 本地路径 or None}
```

`tags_to_markdown` 的三种模式：

| `image_mode` | 输出 | 适用 |
| --- | --- | --- |
| `"remote"`（默认） | `![tag]({API_BASE_URL}/images/NAME.jpg)` | 通用 Web/聊天前端（DSH Web、浏览器） |
| `"local"` | 先下载到 `out_dir`，再 `![tag](./imgs/NAME.jpg)` | 离线报告、Markdown 归档 |
| `"none"` | `` `NAME.jpg` `` | 只要文字、不要图 |

### 7.3 实测：哪些哈希名取得到

| 哈希名（示例） | `GET /images/…` |
| --- | --- |
| `bmrfvifjzieqejoazrmvxbuolwmh.jpg`（`obc_recognizer` top1 字库图） | **200**（JPEG，可直接看） |
| `bmtuvpzmvwwgwyloudwrdrajmvid.jpg`、`fgcifrccfoomdygmtxosfqjfsbra.jpg`（检测切图） | **200** |
| `liukwhzwykgyocydreszpdqcfxna.jpg`（检测出的「牛」构件切图） | **200** |
| `wegiiinafsgkrigglprfchthecta.jpg`（`retrieve_image` top1 文献摹本） | **404** 未物化 |
| 数据集 asset 名（`1-诂林2327-og0wxgpr27.png`） | **404**（不走 /images，走 §3.2 的 path 概念） |

→ 代码要**容错**：`resolve_tag_images` 对取不到的返回 `None`，不要因一张图 404 中断整条链路。图片取不到不影响文字结论，但**能取到时一定要看图**：哈希名图与输入图的目验比对，常能直接确认构件（例如 top1 字库图与输入图同构，即为同字的有力旁证）。

### 7.4 前端渲染约定

- **OBI 原前端**：保留 `<tag_*>` 原文，由前端渲染；不要在回答里改写标签内容。
- **通用前端（DSH Web / 普通 Markdown）**：标签不会自动渲染，需用 `tags_to_markdown()` 或手工产出 `![](url)`；此时可同时保留原始标签（`原文 + 渲染版`），两边都不丢。

---

## 8. 编排与通用约束

**`obi_tools.py` 内置长程编排**：
- `decipher_char(client, image)`：单字破译证据链（识别候选 + 部首 + **qpc 同字判定** + 形近普查 + 文献比对 + 分类）。
- `decipher_rubbing(client, image, kind="auto")`：整片释读（先 `classify_image` 判拓片/摹本，再选对应检测接口 → 逐字裁剪识别）。

**通用约束**：
- 图片入参三选一，**优先 data URL**；同一图片只调一次，不重复调用。
- 检索 `top_k` 设 5 左右、不超过 10，防文本超量。
- 一次只用一个工具；只总结工具结果，不添加主观分析；越界任务拒绝。
- 每个子域（识别/检索/释读/摹本）只处理本域任务。
- `char_retrieval` 返回的是**形近邻域**：其 `hit` 里的字是「库内最像的字形在释文中的转录字」，**不代表本字就是那个字**，也不代表本字出现在那些拓片上（对孤例字尤其如此）。判定同字请优先用 `single_char_qpc` + `compare_obc`。
- `interpretation_retrieval` 返回空 `interpretation: []` 表示该版**库里没有释文**，属正常返回；此时辞例只能靠 `retrieve_text` 检索二次文献。
- `obc_recognizer` 的候选里「漢字（简/繁）＝暂无」表示字库无对应今字（罕见/未释字），不要硬猜；以 `single_char_qpc` 的 `simple_char` 与形/用证据为准。
- **比对前先做自比基线**：同一张图互比应为 `0.0`；两字互比 <0.8 才可判「同字」。
- **比对两张图必须同一种入参形式**（全 base64 / 全 url / 全 path），客户端 `_img_pair()` 已自动统一；若自己手写请求，混用会 400。
- 判「同字」的证据优先级：**`single_char_qpc` 同组 asset ＞ `compare_obc` 距离 ＜ 同字库码/部首序列一致 ＞ 视觉目验**。多源一致再下结论。

---

## 9. 实测校验记录（2026）

校验脚本：同目录外的 `../validate_obi_tools.py`（26 项断言，全通过），覆盖入参归一化、哈希名串联、取图、标签可视化、错误语义。

| 项 | 结论 |
| --- | --- |
| `POST /api/*` 图片入参 | **必须 data URL**；裸 base64 → 400（客户端已自动补前缀） |
| `image_path` | 只认服务端资源目录文件名（哈希名）；本地路径 → 400 |
| `GET /images/{哈希名}` | 存在，返回原始字节；未物化 → 404 `未找到该图片` |
| `GET /openapi.json` | 可用，列出 14 个 `/api/*` 端点 + `/images/{file_path}`（含未见于源码的 `glyph-matching-single-qpc`） |
| `glyph-matching-single-qpc` | 返回字头 + 同组 asset 路径；同字判定首选证据 |
| `image_url` | 服务端自下载，**5 秒超时**，易失败 |
| `glyph-compare` | 两图入参**不得混用形式**：400 `图片只能选择全部用 url 或者 base64 或者路径，不能混用`（客户端已自动统一） |
| `rubbing-glyph-compare` | **现网已无此端点**：POST → `404 {"detail":"Not Found"}`；`openapi.json` 亦未注册 |
| `interpretation-text` | 响应为**对象嵌套** `data.interpretation = {name, interpretation, retrieval}`；`id=""` 为模糊检索（`interpretation:null`，候选在 `retrieval`）。对 `data.interpretation` 做 `Array.isArray` 判断会导致**每次成功返回都被误报为「库内无释文」**（插件旧 bug，2026-09 已修） |
| `glyph-matching-single-qpc` | 吃 `top_k`（默认 5）；实测 `3/10/20` → 2/5/5 个字头组，组内样本数同步变化 |
| `glyph-matching-db` | `data.results = {obimd, xiaojing, 143w, simple_char, agent_infos, statistic}`；实测 `143w` 200 项、`agent_infos` 50 条、`statistic` 21 个组类 |
| `/api/retrieval/rubbing-text` | 摹本单字 → 500 `expected string or bytes-like object` |
| `char_retrieval` | 返回 200 片形近邻域（含 `obimd` / `143w` / `agent_infos` / `simple_char` 子结构），其中 `hit` 为形近字位置 |
| 客户端旧 bug（已修） | ①`_img()` 剥 data 前缀；②本地路径走 `_path`；③标签正则漏 `tag_` 前缀致可视化失效；④比对混用形式 |

---

## 10. 作为 DSH 插件使用（无需 Python）

本工具链已打包成 DeepSeek Harness 插件 **`dsh-plugin-obi-toolchain`**（源码见同仓库 `../dsh-plugin-obi/`）。装上之后：

- 本技能会**自动出现在会话技能目录**（运行时技能，`source: 'runtime'`）；
- 模型可直接调用 10 个 `obi_*` **原生工具**，不必再走 Python：
  工具内部已实现本文档的全部入参约定（data URL / 哈希名 / 本地路径 / URL 四种都收；比对自动统一入参形式；哈希名可服务端自取），并会把重型结果压成紧凑文本。

| 本文档的 Python 客户端 | DSH 原生工具 |
|---|---|
| `classify_image` | `obi_classify` |
| `obc_recognizer` | `obi_recognize` |
| `single_char_qpc` | `obi_recognize(include_qpc=true)` |
| `radical_recognizer` | `obi_radical` |
| `compare_obc` | `obi_compare`（仅摹本；拓片比对端点已下线） |
| `char_retrieval` | `obi_char_search` |
| `retrieve_image` | `obi_image_search` |
| `retrieve_text` | `obi_text_search` |
| `interpretation_retrieval` | `obi_interpretation`（`id=""` 走模糊检索） |
| `get_image` / `save_image` | `obi_get_image` |
| `rubbing_interpretation` / `fasical_interpretation` | `obi_detect(mode="拓片"\|"摹本")`（**仅整片**） |
| **未覆盖：`rubbing_retrieval`** | 无工具 → 需要时用 Python 客户端 |
| **未覆盖：`complete_fasical_generator` / `single_fasical_generator`** | 无工具 → 拓片单字/整图的摹本生成在 DSH 侧走不通 |
| **未覆盖：`crop_images`** | 无工具 → 整片逐字裁剪需自行按 boxes 裁（先校准坐标基准，见 §13.5 坑 7） |
| **未覆盖：§13 整片阅读顺序预测（语序 + 释文串）** | **无原生工具** → 该服务是本地进程，必须用同目录 `seq_tools.py`（或直接 `curl` 它的 REST，§13.2） |

### 10.1 同一插件里的另一个簇（簇 B）与跨簇桥接

同一个插件空间里还注册了**另一个来源完全不同的簇**与一个桥接工具（**它们不是簇 A**，评估时必须分开）：

| 工具 | 属于 | 作用 |
|---|---|---|
| `zdic_char` / `zdic_explain` / `zdic_dictionary` / `zdic_phonology` / `zdic_related` | **簇 B** | 汉典 zdic.net 的字头档案／释义与书证／康熙·说文·段注／音韵方言／同音同部首类聚 |
| `zdic_evolution` / `zdic_oracle_refs` / `zdic_glyph_image` / `zdic_sitemap` | **簇 B** | 历代字形演变路径（按时代重排）／甲骨文著录号清单／字形 SVG→PNG 栅格化／官方 sitemap 枚举 |
| `crosscheck_zdic_obi` | **桥接（不属于任一簇）** | 给定今字：簇 B 取甲骨文合集号 → 簇 A 逐个取辞例 → 并列对照；并把簇 B 字形栅格化后交给簇 A 识别。只搬运，不下结论 |

跨簇的两条实用通路（**都用桥接工具或手动串接，不要指望一簇替另一簇下结论**）：

1. **著录号通路**：`zdic_oracle_refs`（簇 B）拿到 `合2623` 这类合集号 → `obi_interpretation(name="合集", id="2623")`（簇 A）取辞例。
   实测：「好」的甲骨文实例里 31 个合号，簇 A 有释文 19 个（61.3%）、释文含「好」16 个（51.6%），且几乎全是「帚（婦）好」。
2. **字形通路**：`zdic_glyph_image`（簇 B）把甲骨文 SVG 栅格化成黑字白底 PNG → `obi_recognize`（簇 A）识别。
   实测：甲骨文「好」→ top1 `好`［高度相似］；甲骨文「我」→ top1 `我`［相似］。

⚠️ 这两条通路都只是让**两个来源并列**：一致只提高可信度，**不是证明**（两源也可能同源于同一错误，如同一底本的转录）。
"簇 A 查不到释文"只说明其语料未覆盖该版，**不构成**对簇 B 字形归属的否定；两源冲突时应如实报告冲突，不得择一而从。

安装、配置与排障见 `../dsh-plugin-obi/README.md`；簇 B 的站点结构、解析契约与合规须知见 `zdic-toolchain` 技能。

---

## 11. 第三至第五个数据来源：远程数据服务 `obi-data-api`

> **与簇 A／簇 B 的关系**：下表的三个数据源**既不属于簇 A，也不属于簇 B**，是**第三类来源**（项目自建、部署在本地/校园网的服务）。
> 它们**不能替代**簇 A 的算法能力，也不能当作对簇 A／簇 B 结论的"验证通过"；三方一致只提高可信度，**不构成证明**。
> 判读仍按本文档开头的**证据强度分级**（已证／暂定／存疑／未定）呈现。

### 11.1 为什么是"服务"而不是"技能包里的数据"

本技能 §3 有 17 项工具，但**没有任何一项能给「构件／部首」分解**，也没有**跨来源可用的嵌入检索**。这三套数据正好补上，但它们太大（合计 ~9 GB），只能做成服务：

| 数据源 | 内容 | 规模 | 端点前缀 |
|---|---|---|---|
| **字形向量库** | 字形嵌入（EGFF, 512 维）+ FAISS 索引 | **220,473 × 512**（片 14,913） | `/vec/*` |
| **构件／部首库** | 字形库母表「部首信息」＋ `bsk.ttf` 部首库（225 构件可渲染） | 6,753 字形（6,031 有构件分解）／198 在用构件 | `/comp/*` |
| **知识图谱** | 统一字库对齐结果（乔/陈/秦） | 15,098 实体／20,119 来源形／**699,346 字位**／释文句 145,780 | `/kg/*` |
| **释文数据库** | 逐句释文 ＋ 义类关键词 ＋ AI 翻译/分析 ＋ 单字词性/字义 ＋ 小镜形近匹配 | **145,780 句**／**779,446 字**／9,062 不同字／413 个义类关键词 | `/txt/*` |

技能包只带 **client.py**（一个文件）＋ 服务地址。**包里只有一个占位的默认地址**，真实地址与密钥由部署方提供（环境变量 OBI_DATA_API / OBI_API_KEY，或显式传参），见 §11.2。

### 11.2 服务地址与鉴权

| 项 | 值 |
|---|---|
| 服务地址 | 由部署方提供（形如 https://<host>/<prefix>）；本机调试默认 http://127.0.0.1:8791（client.py 的 DEFAULT_BASE） |
| **鉴权密钥** | 由部署方提供，写入环境变量 OBI_API_KEY 或显式传参；包内**不内置任何真实密钥**（DEFAULT_API_KEY 为空占位）。请求头 X-API-Key 或 Authorization: Bearer 等价；该服务为**临时服务**，密钥可由部署方轮换 |
| **覆盖方式** | 环境变量 `OBI_DATA_API` / `OBI_API_KEY`，或显式传参 `ObiDataClient(url, api_key="…")`；传 `api_key=""` 可强制不带密钥（用于验证 401 行为） |
| 未带密钥 | `401 {"detail":"缺少或错误的 X-API-Key"}` |
| **离线可用性** | 该数据服务是**可选增强**，不是插件运行的必需依赖。拿不到服务或网络不通时，簇 A（算法服务）与簇 B（汉典站点）照常可用，§11 只是少一层「候选／证据」 |

### 11.3 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 三源就绪状态与规模（**免鉴权**，部署自检第一站） |
| POST | **`/investigate`** | **一条链**：图片 → 形近候选 → 今字候选 → 构件分解 → KG 实体与字位证据 |
| GET | `/vec/info` | 规模、维度、**L2↔cos 换算表**、特征指纹 |
| POST | `/vec/search` | `{image_base64｜key, k, pool}`；**pool**：`all`／`unread`（未释字）／`reading:字`／`plate:片号` |
| GET | `/comp/char?code=U60119` | 该字的**构件分解**（含次数、构件图链接、KG 实体） |
| GET | `/comp/component?code=U500AE` | **构件反查**：含该构件的全部字（＝"同部首字族"） |
| GET | `/comp/render?codes=U50001,U500AE,U500AE` | 构件图（PNG，用 `bsk.ttf` 渲染） |
| GET | `/comp/search?q=尊` | 按今字／拼音／构件码检索 |
| GET | `/kg/char?key=U60119` | U 码／OCE id／源记录号 → 字形档案 |
| GET | `/kg/slots?key=U60119` | **字位级辞例**（片＋位次＋释读＋释文句） |
| GET | `/kg/plate?key=合28209` | 整片释文 + 逐字位（片号接受 `合28209`／`H28209`／`28209`） |
| GET | `/kg/reading?char=尊` | 按释读查字形实体 |
| GET | `/kg/unread?with_evidence=1` | **未释字清单**（779 个，其中 334 个带字位证据） |
| GET | `/kg/entity_image?character_id=OCE001799` | 实体代表图（PNG） |
| GET | `/kg/sql?sql=SELECT…` | 只读 SQL（仅 SELECT/WITH） |
| GET | `/txt/stats` | 释文数据库规模：句/片/字、**413 个义类关键词**、词性分布、分期组类分布 |
| GET | `/txt/fragment?fragment_id=H28209` | **某片全部释文句**：释文 ＋ **AI 翻译** ＋ **AI 分析** ＋ 逐字（词性/字义）＋ 小镜形近匹配 |
| GET | `/txt/char?char=圍` | **某字的用法概览**：出现次数、涉片数、**词性分布**、**字义**、所在句样例 |
| GET | `/txt/search?q=祈年&field=keywords` | 结构化检索：`transcription`／`keywords`（义类）／`char`／`meaning`／`fragment_id` |
| GET | `/txt/keywords` | 义类关键词表（災咎／祭祀／祭牲／氣象／卜旬／地名／商王／先王…） |
| GET | `/txt/sql?sql=SELECT…` | 只读 SQL（仅 SELECT，禁危险关键字，与项目自带 `search_sdk.py` 同规则） |

### 11.4 用法

```python
from client import ObiDataClient            # 技能包内自带
c = ObiDataClient()                          # 需先设 OBI_DATA_API / OBI_API_KEY，或显式传参
# c = ObiDataClient("http://127.0.0.1:8791")                    # 局域网直连
# c = ObiDataClient(api_key="obi_…")                               # 覆盖密钥（部署方轮换后用）

# 一条链（实测约 0.2–0.4 s）：形近 → 今字 → 构件 → KG
d = c.investigate("glyph.png", k=20)
for h in d["vec"]["top"]:                   # 形：最像的字例
    print(h["cos"], h["char"], h["head"], h["plate"])
for cd in d["char_candidates"]:             # 今字候选 → 构件 → 辞例
    print(cd["char"], cd["components"], cd["kg_entities"])

# 先约束再比形（**最有效**）：同片候选集内检索
c.vec_search("glyph.png", k=8, pool="plate:合28209")

# 构件／部首
c.comp_char("U60119")                       # → U50001-1,U500AE-2
c.comp_component("U500AE", limit=50)        # → 22 个含「于」构件的字
c.save(c.comp_render(["U50001", "U500AE", "U500AE"]), "comps.png")

# 辞例
c.kg_slots("U60119"); c.kg_plate("合28209"); c.kg_unread(limit=40)
```

### 11.5 七条实测要点（用之前必读）

| # | 要点 |
|---|---|
| 1 | **构件码有两套体系，不可互用**：`于` ＝ 母表/`bsk.ttf` 的 **`U500AE`**，而簇 A 返回 `U5009C`（渲染证明 U5009C 是三点状构件）。**跨来源引用构件码前必须 `/comp/render` 渲染核对。** |
| 2 | **向量检索的阈值语义**：特征 L2 归一化 ⇒ `L2² = 2 − 2·cos`。`L2 0.4 ⇔ cos 0.92`（近同字）、`0.8 ⇔ 0.68`（同族）。**不要把 0.8 当 `range_search` 半径**（会一次返回数千条）——本服务只做 top-k |
| 3 | **跨来源只到"同族"级**：外部摹本/拓片 → 库内字形，实测同字 cos 约 0.75–0.89，**达不到同字级（≥0.92）**；故**必须先加约束（片号/字位）再比形**，否则会被归到最大的那个字族 |
| 4 | **片号两种写法**：向量库侧用 `H28209`、知识图谱侧用 `合28209`；接口两种都接受 |
| 5 | **U 码两种写法**：母表/平台 `U60119`（5 位）↔ 知识图谱 `U+060119`（6 位），接口内部归一 |
| 6 | **知识图谱的字位对齐是按字符数做的**（`aligned_by_count`）：抽样 2000 句只有 ~19% 是「文字数＝字位数且无标记」，含 `…`／`□`／`[补字]` 的句子会**整体错位**。做共现/搭配统计前必须先复核字位 |
| 7 | **来源独立性**：向量库与构件库的字头与簇 A 平台**同源于同一套乔字库 session**——三者一致**不算两个独立来源**；真正的独立维度是**辞例**与**传世字书**。孤例字（全库仅 1 例者）不得据形状比对定释 |

### 11.6 与既有链路的衔接

```
① 输入归一化（簇 A：classify_image / obi_detect）
② 字形初判（簇 A：obi_recognize / obi_radical）
   ＋ 跨来源形近检索（本节 /vec/search、/investigate）        ← 新增
   ＋ 构件分解与同部首字族（本节 /comp/*）                    ← 新增（§3 原缺此能力）
③ 同字判定与普查（簇 A：obi_recognize(include_qpc=true)；本节 /kg/char 交叉）
④ 取证：辞例（簇 A：obi_interpretation；本节 /kg/slots、/kg/plate 为**字位级**）← 新增
⑤ 校验（簇 A：obi_compare，<0.8 才可信；本节 /vec/search 的 cos）
⑥ 辞例推勘（辞例 + 本节 /kg/unread 圈定未释字候选）
⑦ 综合成证（按 音/形/意/用 四维，结论按证据强度分级）
```

服务端部署与运维（部署脚本、环境变量、两个进程的启停、密钥轮换）见工作区 `obi_api_server/deploy/DEPLOY.md`。

### 11.7 第四数据源「释文数据库」的两条重要性质

**① 它与知识图谱交付是「同一语料的两种视图」，不是两个独立来源。**
实测对齐：本库片数 **81,933** ＝ 知识图谱 `plates` 表 81,933；本库释文句 **145,780** ＝ 知识图谱 `passages` 表 145,780。
两者互补之处：

| | 多出来的东西 |
|---|---|
| 释文数据库 `/txt/*` | **义类关键词**（413 类）、**AI 翻译**、**AI 分析**、**逐字词性/字义**、小镜字库形近匹配（283,989 条） |
| 知识图谱 `/kg/*` | **字位级对齐**、乔/陈/秦字形实体、图像、异体与镜像关系 |

→ 二者一致**不构成互证**（同一底本）；能独立互证的是**簇 A 算法服务**、**汉典字书**、**传世文献**与**拓片原件**。

**② 它的「词性/字义」是 AI 生成的，属最低一档证据，只能当线索。**
实测两例：
- 未释字 `\U000f9110`（＝本研究那个"人形＋二于"字，H28209 句 6164-2）：全库仅 1 例，AI 判为**语气词**，字义写"甲骨文残字，推测为祭祀用语中的句末叹词"——与「名词性祭名」的判读**相反**，**不可据以定释**。
- `于`：全库 **12,587 次中 12,583 次标为介词**（99.97%）——这类**全库词性统计**是它真正有用的地方（可用来验证"某字在卜辞中主要作什么成分"）。

用法示例：

```python
c.txt_stats()                        # 规模 + 义类关键词 + 词性分布
c.txt_fragment("H28209")             # 该片：释文 + AI 翻译/分析 + 逐字词性与字义
c.txt_char("圍")                     # 該字：313 次 / 242 片，动词 291（"围攻，包围"）
c.txt_search("祈年", field="keywords")  # 按义类检索，用于"义类归纳"这一步
c.txt_sql("SELECT fragment_id,transcription FROM oracle_texts WHERE keywords LIKE '%田獵%' LIMIT 20")
```

---

## 12. 把甲骨单字拆成部件并标注 box（**经验教训与即用脚本**）

> 本节是 2026-09 连续处理三组共 23 个甲骨单字后沉淀的**踩坑记录**。
> 配套脚本：同目录 **`analyze_glyph.py`**（几何分析）与 **`parts_annotate.py`**（出图出页）。

### 12.0 【首选策略】拆部件先从赵伟《殷墟甲骨语词汇释》出发

**一句话：要拆一个甲骨字的部件，第一站不是算法、不是目测，而是赵伟《殷墟甲骨语词汇释》的字头条目。**

该书**逐字头**给出「**从X，从Y**」式的拆分描述、**出土地（版号）**、**《说文》说解**与**卜辞用法**，
是本地唯一能直接给出「**该拆成哪几个部件**」的系统性材料。

- **本地路径**：`skills/any_5/research/yuwenhuishi.txt`（约 90 万字，按部首分章，如「（一〇七）㫃部」「（九九）彔部」「（一四）囟部」「（六〇）宀部」）
- **条目格式**：`字头 + 序号(本编/他编) + 页码 + 出土地 + 「从X，从Y」+ 说解 + 卜辞用法`

**四条定位途径**（按命中率排序）：

| # | 途径 | 说明 |
|---|---|---|
| ① | **出土地（版号）** | 最硬。数据集 `comp_char(code)` 会给 `plate`（如 `合18521`），直接搜「18521」即可命中所属字头 |
| ② | **构件描述串** | 搜「从㫃，从高」「从广，从自」这类；也可先在各**部首章标题**（`（九七）亞部`…）下顺序浏览 |
| ③ | **构件码反推的今字** | 先 `comp_component(code)` 看今字样例（如 `U5001E`→土、`U5007E`→㫃），再用该今字作线索找条目 |
| ④ | 诂林号／文件名号 | **最不可靠**，见下「坑」 |

**三个必须知道的坑**：

1. **文件名里的「诂林号」≠ 赵伟的序号**。实测：字形三的文件名是「诂林2921」，但赵伟 **2921 是另一个字**（𠄌部，第863页），
   而**彔是 2917／2390**（彔部，第862页）。**别拿文件名号去认亲。**
2. **条目里会并列多个版号**。如某条举「《合》14295、32183 形」——那说的是**别的字**，
   **不能见到自己手上的版号出现在别人的条目里就认领**（本机曾因此把字形七整条挂错）。
3. **转写有缺字**。说解常写成「从㫃，从〔某構件〕」——构件名缺失是常态，
   此时**只能用构件码补足**，并如实写「某构件未详」。

**本机已核实的条目对照表**（可直接引用，引用时写明「赵伟《殷墟甲骨语词汇释》X部 NNNN 条」）：

| 今字／字头 | 赵伟部·序号 | 出土地 | 赵伟原文的拆分 |
|---|---|---|---|
| 象手提頭顱狀 | 囟部 **1102／1284** | 合19756、19757 | 「**象手提頭顱狀**」（手提首级） |
| 彔（读作麓） | 彔部 **2917／2390** | 合137正、28124、10970正 | 「**構形不明**」「其加點筆與否於義無別」 |
| 从㫃在土上 | 㫃部 **3033／3787** | 合18521 | 「**从㫃在土上**」 |
| 从㫃·从高 | 㫃部 **3038／3773** | 合39419 | 「**从㫃，从高**」 |
| 从㫃，从某 | 㫃部 **3041／3776** | 合13516 | 「**从㫃，从〔某構件〕**」（用作婦名） |
| 从广从自从卩 | 广部 **2084／2575** | 合25581 | 「**从广，从自，从卩**，左下角構件似爲『行』」 |
| 从卩，从殳 | （本部）**0361／0407** | 合14295、**32183** 等 | 「**从卩，从殳（或作攴），或添加點筆**」—⚠️ **注意此条不是合32183 那个字** |

**据此把 §12.2 的工作流定死为这个顺序**：

```
① 落盘原图
② comp_char(字头码) 读出该字头「自己的」components_raw / plate / kg_entities
③ 拿 plate（版号）去 yuwenhuishi.txt 搜 → 取该字头的「从X，从Y」
   （搜不到再用构件描述串、部首章标题、诂林号兜底）
④ comp_component / comp_render 渲染核对每个构件码的实际形状
⑤ kg_entity_image 取实体代表图，与本图比对是否同形
⑥ 按「文献给的层级」定框；analyze_glyph.py 只负责把边界贴准
⑦ parts_annotate.py 出图出页；结论按已证／暂定／存疑／未定分级
```

**为什么这个顺序**：本机 23 字的实测——**凡从赵伟书出发的对，凡靠算法 top1 标签或目测推的都错**，
且被纠正了五次（张冠李戴／看图猜成分／自造构件名／过度拆细／猜错方位）。文献给的是**层级**，几何只能给**边界**。

### 12.1 先立一条铁律

**拆部件的层级来自文献，边界来自几何。算法给的构件码往往是对的，错的是「怎么读这个组合」。**

- 算法给的构件＝**偏旁拆解**，既不含方位、也不含 box；`/api/detection/*` 是整片检测，对单字图属超范围。
  所以「部件框」只能从图像像素几何自己推——**不许目测，也不许照抄算法的构件组合**。
- 但**几何只解决边界（框贴不贴）**；**「该拆成几个、哪个算独立部件」必须听文献**（见 §12.0）。
实测两例（都是本机真实踩坑）：

| 字 | 算法给的码 | 我的错读 | 文献的正确读法 |
|---|---|---|---|
| 合25581（诂林2084） | `U50048 + U50004 + U5000C` | 「宀＋攴＋自」 | **广 ＋ 卩 ＋ 自** |
| 合4509（昃之初文） | `U50069 + U50011-2 + U50019` | 一开始只认得 4 块 | 日 ＋ **两个「又」**（`U50011-2` 已明示两个） |

### 12.2 标准工作流（七步，按序执行；**顺序即 §12.0**）

```
① 落盘原图（附件路径可能无扩展名/扩展名与内容不符，PIL 一般能读；写盘时统一成 .png 名）
② comp_char(字头码)：读出该字头「自己的」components_raw / plate / kg_entities
③ 【关键】拿 plate（出土地版号）去赵伟书里搜该字头的「从X，从Y」
   · 文件：skills/any_5/research/yuwenhuishi.txt
   · 搜不到再用：构件描述串 / 部首章标题下顺序浏览 / 构件码反推的今字 / 诂林号兜底
④ comp_component + comp_render：渲染核对每个构件码的实际形状（**不许凭码想像**）
⑤ kg_entity_image：取该实体代表图，与本图比对是否同形
⑥ 几何分析 + 定框：python analyze_glyph.py <图>
   · 连通块 / 逐行跨度 / 空白行 / 逐列范围 → 把框贴准
   · 部件层级听文献，几何只管边界
⑦ parts_annotate.py 出图出页；结论按"已证／暂定／存疑／未定"分级
```

### 12.3 构件码 → 今字：**查表方法**（本节最有用的一条）

构件码（`U500xx`）本身不告诉你它是什么字。**办法是用已知今字反查**：

```python
c.comp_search("廣", limit=3)
# → U60EAF comps='U50002-1,U50048-1'   ⇒ 其中 U50048 = 广
c.comp_search("自", limit=3)
# → U60396 comps='U5000C-1'            ⇒ U5000C = 自
c.comp_search("卩", limit=3)
# → U60176 comps='U50004-1'            ⇒ U50004 = 卩
c.comp_component("U5000C", limit=25)   # 反查：含该构件的字有哪些（看今字样例）
```

**已实测确认的对照表**（可直接引用，但**换结论前仍要自己渲染核对**）：

| 构件码 | 今字 | 确认依据 |
|---|---|---|
| `U500AE` | 于 | `U61319` 于 = `U500AE-1`（**注意：簇 A 曾返回 `U5009C`，那是三点状构件，不是于**） |
| `U5001C` | 雨 | `U60601` 雨 = `U5001C-1`；渲染为「框＋雨点」 |
| `U50019` | 日 | `U605C4`／`U6196B` 日 = `U50019-1` |
| `U50011` | 又 | `U60491` 又/右/有/侑 = `U50011-1` |
| `U50048` | **广** | `U60EAF` 廣、`U60B45` 庭 均含之；渲染为「屋脊形」（**勿与宀混**） |
| `U5004C` | 戶／門 | `U60C08` 門 = `U5004C-2`；`U604C` 系今字样例含戶、門、啟 |
| `U5000C` | 自 | `U60396` 自 = `U5000C-1` |
| `U50004` | 卩 | `U60176` 卩 = `U50004-1`；渲染为「跪人形」（**勿与又／攴混**） |
| `U50059` | 皿 | 盂 = `U50059-1, U500AE-1` |
| `U50045` | 竹 | 竽 = `U50045-1, U500AE-1` |
| `U5009B` | 帶結形（非独立字） | 帶 = `U5009B-1`；`U613BD` 黹亦 = `U5009B-1` |
| `U5001E` | 土／耳／文 类 | `U5001E` 含望、堯、耳、文 |
| `U50069` | 手形／旗杆（旅／族／旋族） | `U611BC` 旅、`U611B4` 族 |
| `U5007E` | 㫃（旗） | `U611BB` 斿、`U611B4` 族、`U611BC` 旅 |
| `U50049` | 丙 | `U60974` 含之；`U60C66` 畕 = `U50051-2` |

### 12.4 三个「静默出错」的坑（都会让你自信地写错）

1. **长竖归属错** —— 最狠的一个。合25581 里「广」的**右肩是一根从 y≈52 拖到 y≈138 的长竖**，
   横坐标固定在 `x≈152–186`，而「自」「卩」都写在**它的左侧**。若把长竖当成主体、把左边的构件当偏旁，
   整字的方位判断全反。**对策：看「逐列墨迹范围」，找出长竖占哪几列。**
2. **把 广 认成 宀** —— 广是**屋檐（不闭合、右笔可拖长）**，宀是**封闭屋顶**。甲骨文里判然有别。
3. **把 卩 认成 又／攴** —— 卩是**跪人形**，既无手持器械之象，也不分叉。部首检测算法在这一组上给的就是错的。

### 12.5 定框判据（按可靠度从高到低）

| 判据 | 说明 |
|---|---|
| **① 空白行** | `analyze_glyph.py` 的「空白行区间」。**有空白行才可以横切**；本机 23 字里多数**一行空白都没有**，墨迹全连通 |
| **② 连通块** | 块数＝最少笔画组数。若平台记录「某构件 ×2」（如 `U50011-2`），**图上就该找到两块** |
| **③ 逐行跨度** | 判断「一个块里其实含哪几个部件」——块常把相邻部件粘在一起 |
| **④ 逐列范围** | 找长竖等硬边界（见 12.4 坑 1） |
| **⑤ 目测** | **最后**才用，且必须与 ①–④ 一致 |

**如果某部件无法干净切出**（笔画互相穿插，本机实测常见）：**不要硬造一个不交叠的框**，
应按连通块给「上下两组点画」这类几何描述，并在页面里注明「框允许交叠，交叠区是真实重叠」。

**⓪ 多个小连通块要合成一个部件**（本机实测踩坑）：
四个分开的小块（各 13–26px）可能**同属一个部件**，此时应给**一个整体框**，而不是每块一个框。
判据是文献：合25581 的左下四个点画，赵伟记为「**左下角構件似爲『行』**」——正指这四个块。
**凡文献用「似爲／疑／舊或釋」这类词的，标注时照写「疑似 X」，不要写成断言**
（该构件在母表里也没有对应构件码，本身就是未定项）。

**⓪′ 部件只记到文献给定的那一层，不要擅自加细节**（同一字的第二次踩坑）：
文献说「从广，从自，从卩」，就标**广 / 自 / 卩**三个部件；**不要把「卩」再拆成「跪姿＋长竖」两个框**，
也不要因为某段笔画看着独立就新立一个部位。**几何只负责定边界；「该不该拆」听文献的。**
（本机实测：「卩」的下伸长竖仍属卩，须与上部同一框。）

**⓪″ 文献比对必须先锚定「哪一条字头」，别见到版号就认亲**（本机最严重的一次踩坑）：
赵伟《汇释》一条目里会**并列好几个版号**（如「《合》14295、32183 形」），
若只拿其中一个版号去匹配，就会把**别的字的释文**安到本字头上。
**正确顺序**：① 先拿 `comp_char(本字头码)` 读出该字头**自己的** `components_raw` 与 `kg_entities`；
② 用 `/comp/render` **渲染每个构件**目验；③ 再用 `kg_entity_image` 取该实体**代表图**与本图比对同形；
④ **最后**才去语料里找文献，且必须核对**构件描述能否逐条对上**（对不上就是找错条目了）。
实测：合32183 的 `U60BF7` 构件为 `U5004A + U50038`＝**上隹下泉类**（y117–118 有贯通空白行为界），
而我曾据「版号 32183」误挂到「从卩，从殳」那条——**构件完全对不上**，属张冠李戴。

### 12.6 结论怎么写（与 §1.5、§2 终止条件一致）

- 形已明、义未定 ⇒ 写 **「形已明、义未定」的未释字**，**不代拟今字**。
- 孤例字（全库 1 例，如合25581／诂林2084）⇒ 只能给**构件级描述**，并注明「仅见某片、辞残义不明」。
- 引到文献时**照抄原文**（如「从广，从自，从卩，左下角構件似爲『行』」），并写明未核原书的部分。

### 12.7 两个即用脚本

```bash
# ② 几何分析（产出 <图>.analysis.txt：连通块/跨度/空白行/列范围）
python analyze_glyph.py glyph.png

# ⑥ 按几何结论出图出页（parts.json 里填 box，坐标＝原图像素）
python parts_annotate.py glyph.png parts.json -o outdir
#   → glyph_boxes.png（带框放大图） + glyph_parts.html（自包含页面，图片内嵌 base64）
```

`parts.json` 最小示例：

```json
{
  "title": "合25581 部件标注",
  "subtitle": "诂林2084 号字头｜赵伟《殷墟甲骨语词汇释》",
  "image_size": [250, 250],
  "allow_overlap": true,
  "parts": [
    {"id": "a", "name": "广 U50048", "box": [86, 18, 150, 60], "color": "#d7191c", "note": "屋脊＋双肩"},
    {"id": "b", "name": "广·右肩长竖", "box": [150, 52, 186, 138], "color": "#8e44ad", "note": "硬边界"},
    {"id": "c", "name": "自 U5000C", "box": [88, 50, 148, 114], "color": "#1965d7", "note": "中部含点"},
    {"id": "d", "name": "卩 U50004", "box": [112, 110, 152, 196], "color": "#128f3c", "note": "跪人形"}
  ]
}
```

### 12.8 23 字实战的统计结论（供判断难度参考）

- **赵伟《汇释》是本地唯一系统性给出「从X，从Y」拆分的材料**：本批 9 字里 **5 字**（字形二/三/四/五/六）
  靠它拿到拆分原话；另 2 字（字形七/八）靠母表构件码；只有字形一、九属孤例或未收。
- **字头同字匹配 top1 组内第一项＝本图本身**，在整整三组里**几乎每字都成立** —— 但**未释字同样如此**：
  「自成字头、卜辞常见」与「已释」是两件事，别把「常见」当「已释」。
- 三组里**只有约 1/3 能定读**（帶、責、肇、甹、塞、彔、射…），其余是未释或存疑。
- 同一上部构件（如 `U5009B` 帶結形）会横跨多个字族（帶／黹／責／塞），
  **部件相同≠字相同**——区分点在中部与下部。
- **被纠正的五次全部源于「跳过 §12.0 的顺序」**：张冠李戴（字形七）、看图猜成分（字形六）、
  自造构件名（字形五）、过度拆细（字形九）、猜错方位（字形四）。

---

## 13. 「序」来源：整片阅读顺序预测服务（检测 → **语序** → **释文串**）

> **属于第三类来源**（同 §11 的口径）：**既不属于簇 A（算法服务）也不属于簇 B（汉典）**，
> 是本项目自建的**本地服务**，需要自己起进程。它**不能替代**簇 A 的单字识别/辞例检索，
> 也不是对它们的验证；反过来，它的输出同样**只是线索**——释文串＝「检测器判读 + 字头表查表」的
> 乘积，检测错一个字，整串就错一个字，而**串本身看不出哪里错了**（所以 §13.3 要求必须把逐字清单带回证据）。
>
> 即用客户端：同目录 **`seq_tools.py`**（只依赖 `requests`；离线转释文时只读 `字头.json`）。
> 可视化：同目录 **`viz_seq.py`**（字体感知，见 §13.7）。
> 代码位置：`workflow_pipeline`（⭐ 后端在 `backend/`，模型在 `rubbingdet/` 与 `seqgnn/`）。

### 13.0 它和「簇 A 的整片检测」是什么关系（**先回答这个问题**）

**是「簇 A 整片检测」在「语序 + 释文」这条链路上的强化版，但不是同一套权重，也不是它的替代品。**

| 能力 | 簇 A：`obi_detect(mode="拓片")`（§3.1） | 本节服务：`RubbingDet` + GNN |
|---|---|---|
| 整片逐字框 | ✅ | ✅（两阶段：句框 → 句内细化） |
| 每字判读 | ✅ 给 `code`（今字） | ✅ 给 **字头 id**（＝YOLO 的 `class_name`） |
| **阅读顺序（语序）** | ❌ **完全没有**（返回的是无序框列表） | ✅ **GNN 逐链预测**（这是它唯一的增量） |
| **逐句释文串** | ❌（要自己做「框→字→拼串」） | ✅ **`chains` 直接拼成释文**（§13.3） |
| 读不出的字 | 给 `U` | 给字头 id，再由字头表决定 → `隶定` / `[未释]` |
| 未知字表覆盖 | 服务端自定 | 字头表 3936 条（3094 个 YOLO 类命中） |
| 框坐标口径 | **疑为中心式**（见 §13.5 坑 7） | 左上角式 `[x1, y1, w, h]` |

**同片实测对照（h32875.jpg，拓片）**——两边**都检出 15 个字位**，但信息层次不同：

| 来源 | 输出 |
|---|---|
| 簇 A `obi_detect` | 15 个框，code＝`𤴨 貞 王 令 惠 亥 己 U 告 于 雨 丑 丁 乙 卜`（**无序**，第 8 个读不出给 `U`） |
| 本节服务 | 15 字 → 3 句：`己亥貞王叀𤴨令` ／ `于祖乙告` ／ `乙丑卜丁雨`（**有序 + 成串**） |

两处差异恰好说明两件事，**都不是谁错**：

- `7grlc2aopw` 这一个字头：本节按 `隶定[0]` 给 **叀**，簇 A 给 **惠** —— 该字头 `隶定=["叀","惠"]`。
  **同一个字形、同一个字头，两种显示口径**（§13.3 会讲清有**三种**口径）。
- 簇 A 读不出的那个 `U`：本节给出 **祖乙**（`htn7736sjm`，`隶定=["祖乙","且乙"]`——**合文**，一个框两个今字）。

> ✅ 结论（**暂定**）：两边 1:1 对应的 12 个框，**判读互相一致**（§13.4 有逐框表），
> 所以「簇 A 检测」与「本节检测」高度重叠；但**语序与释文只有本节有**。
> 两边一致**只提高可信度**，不构成证明——它们可能同源于同一套字头表。

### 13.1 服务是什么、怎么起

**管线**：`YOLO(RubbingDet 两阶段)` → `GNN(v5 = GRME-Former)` → `edges/chains` → `字头表 → 隶定 → 释文`

| 组成 | 位置 | 说明 |
|---|---|---|
| 后端 | `workflow_pipeline/backend/` | FastAPI；端口 **8800**（`backend/config.py` 的 `PORT`，可用 `ANNOTATION_PORT` 覆盖） |
| 检测器 | `rubbingdet/weights/stage1_best.pt` | 3105 类 ＝ `Sentence` + **3104 个「字头 id」**；句框 + 全局字框 |
| 检测器 | `rubbingdet/weights/stage2_tapian.pt` | 3104 类（无 `Sentence`）；对每个句框**裁剪后局部细化**，再全局 NMS |
| 语序模型 | `v5m_ablation_v5_modules_full/checkpoints/model_200.pth` + `logs/config.json` | `model_name="v5"`；13 种可选架构，默认 v5 |
| 字头表 | `字头.json` ＋ `render_rules/rules.json` | §13.3 |
| 训练词表 | `data.json`（41 MB） | 服务启动推理时要读它来建 `LabelEncoder` |

```bash
# ① 起后端（只要后端，不要前端；CPU 也能跑，config.py 自动选 cpu）
cd <workflow_pipeline 根>
set YOLO_CONFIG_DIR=%TEMP%\ultralytics-cfg        # 可选：ultralytics 想写 AppData，被拒会刷一堆 error
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8800

# ② 自检（探活 + 字头表位置）
python seq_tools.py health
```

> `start.bat` / `ecosystem.config.js` 走 pm2，会**连前端一起起**——本技能不需要前端，用上面的 uvicorn 单起后端即可。
> 依赖：`torch` / `torch_geometric` / `ultralytics` / `fastapi` / `uvicorn` / `requests`（本机实测 `torch 2.5.1+cpu` 可跑）。

### 13.2 端到端流程与接口

```
上传拓片建项 → POST /api/projects/{id}/preannotate → 轮询 GET /api/tasks/{id}
            → GET /api/images/{id}/{file}/annotations   ← 「预测结果」的原始结构
            → chains + 字头表 ⇒ 逐句释文                ← §13.3
```

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 探活 |
| POST | `/api/projects` | **multipart**：`project_name` + `files`（**至少一张图**，最多 500 张）→ `{project_id, image_count}` |
| GET | `/api/projects/{id}/images` | 图列表 + `pre_annotated` / `user_modified` / `char_count` |
| DELETE | `/api/projects/{id}` | 删项目（**跑完请清理**，见 §13.5 坑 6） |
| POST | `/api/projects/{id}/preannotate` | 异步预标注，立即返回 `task_id`；参数 `image_ids`（null＝全部未标注）、`model_name`、`det_conf`、`topk`、`decode_mode=beam`、`decode_beam_width`、`decode_beta`、`decode_gamma` |
| GET | `/api/tasks/{task_id}` | `status: pending/running/completed/failed` + `completed/total_images` + `errors[]` |
| GET | `/api/images/{id}/{file}/annotations` | **核心**：`{characters[], edges[[u,v]], chains[[idx…]]}` |
| POST | `/api/characters/resolve` | 批量把 category 转显示字（服务端口径＝**码点**，见 §13.3） |
| GET | `/api/projects/{id}/export?format=data` | 导出 `data.json` 兼容格式（`Label` 反查回字头 id） |
| GET | `/api/projects/{id}/search?q=…` | 在已标注的释文串里检索 |

`annotations` 的结构（**顺序的载体是 `chains`**）：

```json
{"pre_annotated": true, "user_modified": false,
 "characters": [{"id": 0, "bbox": [338, 220, 63, 191], "category": "ji97td3npi",
                 "confidence": 0.8874, "chain_id": 0, "order_in_chain": 6, "is_head": false}],
 "edges": [[3,4],[4,5]],           // 边表示；_edges_to_chains 以「入度 0」为链头
 "chains": [[3,4,5,6,7,8,9]]}       // 每链＝一句，链内顺序＝预测的阅读顺序
```

`seq_tools.py` 三条用法：

```python
from seq_tools import SeqToolClient, ZitouIndex, release_from_annotations
c, idx = SeqToolClient(), ZitouIndex()

# ① 一步到位：上传 → 检测 → 语序 → 注解（cleanup=True 跑完删项目）
res = c.read_rubbing(r"C:\path\to\OBIMD\rubbing\h32875.jpg", cleanup=True)
sents = release_from_annotations(res["annotations"], idx)      # → 逐句释文
for s in sents:
    print(s["text"], s["unknowns"], [d["char_id"] for d in s["detail"]])

# ② 对已有项目重跑 / 只取释文
c.preannotate("88925c3544a1", image_ids=["h32875.jpg"])
c.wait_task(task_id, verbose=True)
print(c.release("88925c3544a1", "h32875.jpg"))

# ③ 离线：拿别人给的项目 annotations.json 直接转释文（不需要服务在跑）
sents = release_from_annotations(json.load(open("annotations.json"))["images"]["h32875.jpg"], idx)
```

```bash
python seq_tools.py read C:\path\to\OBIMD\rubbing\h32875.jpg --out out.json   # 端到端
python seq_tools.py text  <项目>\annotations.json h32875.jpg                        # 离线转释文
python seq_tools.py zitou 9xhq4zclpe                                               # 查字头

# 把 out.json 画出来（见 §13.7）
python viz_seq.py out.json -o outdir --image h32875.jpg --title "…"
```

### 13.3 【核心】预测结果 → 释文：三张表、三种口径

**一句话**：释文串 ＝ 逐字把 `category`（＝YOLO 的 `class_name` ＝ **字头 id**）拿去查字头表，
取 `隶定[0]`（无隶定则取 `码点`），再**按 `chains` 的顺序拼接**。

**证据：YOLO 的类名就是 `字头.json` 的 id**（不是汉字、不是序号）——直接读权重可得：

```python
ck = torch.load("rubbingdet/weights/stage1_best.pt", map_location="cpu", weights_only=False)
ck["model"].names        # {0:'Sentence', 1:'00bv3k93fk', 2:'01fdict0ha', ...}   共 3105 类
```

本地有三张表，**口径互不相同**，选错就会给出不同的释文：

| 表 | 条目 | 内容 | 它定义的「释文口径」 |
|---|---|---|---|
| `字头.json` | 3936 | `id → {"码点": …, "隶定": [...]}` | **模型/评估侧**（`build_zitou_mapping`）：`隶定[0]` → 无则 `码点` |
| `render_rules/rules.json` | 3936 | `id → {"text": …, "font": …}` | **渲染侧**：优先选**可显示**的候选；无隶定 → `[UNK, 未释]`；不可显示 → `[□]` |
| `data.json` | 1730 个 `Label` | 训练/评估词表 | 语序模型的**输入类别空间**（只认这 1730 个） |

实测口径差异（2026-09 本机核对，`字头.json` 3936 条）：

| 现象 | 计数 | 后果 |
|---|---|---|
| `码点 == 隶定[0]` | 1929 | —— |
| **`码点 ≠ 隶定[0]`** | **848** | **同一字头，两种口径给出不同的字**（如 `顶` 类：码点 `頂` vs 隶定 `[𫖖, 頂]`） |
| **无隶定**（未释字） | **1159 (29.4%)** | 模型侧退化成 `码点`，**其中 1602 个码点在私用区（PUA）→ 字体画不出** |
| 隶定含**多字符**（合文） | **371** | `牝牡`／`祖乙`／`沈酒`／`磬京`… **释文字数 ≠ 字位数** |
| `rules.json` 与 `隶定[0]` 不一致 | 65 | 它优先给可显示的（含 29 条 `[□]`） |
| YOLO 类不在 `字头.json` | **10 / 3104** | 释文只能原样吐 id（`10sh1f47vw`…） |

> **给 agent 的硬规矩**：报告里写释文时**必须写清用的是哪个口径**，并把**逐字清单**一起带上
> （`seq_tools.release_from_annotations` 的 `detail` 字段就是为此准备的：
> `char_id / 码点 / 隶定[] / 置信度 / bbox / 是否未释`）。
> 只给一串 `己亥貞王叀𤴨令` 是无法复核的——它掩盖了「这里面有没有私用区字/未释字/合文」。

拼接规则（与后端 `build_zitou_mapping` + `chains_to_text` 同口径）：

```python
def chains_to_text(chains, labels):          # 后端 visual_pipeline.py 的原始实现
    return ["".join(labels[i] if 0 <= i < len(labels) else "?" for i in chain) for chain in chains]
# labels[i] = 隶定[0]（无则码点）；seq_tools.ZitouIndex.display(category) 是同一件事
```

**两个必须知道的语义**（都在 §13.4 实测里得到印证）：

1. **只有链内顺序是预测结果；链与链之间的次序没有语义。** `_edges_to_chains` 是按**节点下标从小到大**
   枚举链头的，所以「句1/句2/句3」的编号只是枚举序。**比较预测与真值时不要按句号对齐**，要按句子集合比。
2. **`edges` 与 `chains` 是同一信息的两表示**；`chains` 缺失时可用 `_compute_chains`（＝`seq_tools._chains_from_edges`）
   以「入度 0 者为链头」现算。

### 13.4 实测校验记录（2026-09，本机 CPU，4 片 OBIMDv2 拓片）

命令：`python seq_tools.py read <图>`；真值取自 `data.json` 的 `OrderNumber` + `Label`
（**已过滤 `Label=None` 的占位槽**——第一版比对没过滤，把 `None` 当字读，结论作废过一次）。

| 图 | 检出字 | 真值有标签字 | 未释/表外 | 句集合完全一致（不计句序） | 字位 P | 字位 R |
|---|---|---|---|---|---|---|
| `h32875` | 15 | 15 | 0 | ✅ **3/3 句** | **1.000** | **1.000** |
| `h25380` | 9 | 9 | 0 | ✅ **1/1 句** | **1.000** | **1.000** |
| `h25351` | 12 | 11 | 1 | ❌（多出 1 字，断句点不同） | 0.917 | 1.000 |
| `h25389` | 11 | 9 | 0 | ❌（多出「尤」，断句点不同） | 0.818 | 1.000 |

- **字位召回 4/4 片都是 1.000**：真值里的每个字都被检出并判读正确；误差全是**多检**（精确率 0.82–1.00）。
- **句集合 2/4 片完全一致**；不一致的 2 片也是**断句点/多字**问题，不是整句错乱。
- `h32875` 的逐句对照（**注意句序不同，内容一一对应**，正是坑 1 的实例）：

  | 预测 | 真值 |
  |---|---|
  | `己亥貞王叀𤴨令` | `于祖乙告` |
  | `于祖乙告` | `乙丑卜丁雨` |
  | `乙丑卜丁雨` | `己亥貞王叀𤴨令` |

- **延迟**（CPU）：热推理 **4.0 s / 张**；冷加载（YOLO×2 ≈265 MB ＋ `data.json` 41 MB ＋ GNN ≈30 MB）＋推理 **6.0 s**（页缓存热时）。
  模型按 `(model_name, checkpoint, device, det_conf)` 缓存，**换 `det_conf` 会触发重新加载**。
- **与簇 A 逐框对照**（`h32875`，12/15 个框按尺寸 1:1 配上）：判读**逐字一致**，
  只有 `叀/惠`（同字头两候选）与 `祖乙/U`（合文读不出）两处不同口径。→ 见 §13.0。
- **结论分级：暂定。** 4 片样本、且只在 OBIMDv2 的 H 类拓片上验证；
  字位召回好**不等于**释文可采信——`release_from_annotations` 的释文仍须回到辞例（§2 ④/⑥）复核。

### 13.5 九条必读坑

| # | 坑 | 说明 |
|---|---|---|
| 1 | **句序无语义** | 链编号只是节点下标枚举序。按句号对齐会比出假错误；用**句子集合**比（§13.3 语义 1） |
| 2 | **语序模型只认 1730 个字头** | YOLO 能认 3104 个字头，但 `label_ids = encoder.class_to_idx.get(cls, UNK)`：**1374 个（44%）不在 `data.json` 词表里 → 一律当 `<UNK>` 送进 GNN**。类别信息丢失，只剩几何位置参与构图。批量处理新字头时这点会显著拉低语序质量 |
| 3 | **10 个字头不在字头表** | YOLO 类里有 10 个（`10sh1f47vw`…）不在 `字头.json`，释文只能吐原始 id；`resolve_categories` 也原样返回 |
| 4 | **1159 个未释字 + 1602 个私用区码点** | 无隶定时模型侧退化成 `码点`，而 PUA 字符**在报告里看起来是空白/豆腐块**。宁可写 `[未释]`，也要把字头 id 留下（可回 §12 拆件） |
| 5 | **合文：释文字数 ≠ 字位数** | 371 条的隶定是多字（`牝牡`/`祖乙`/`沈酒`）。**别拿释文串长度当字位数**，做字位对齐要用 `detail` 里的逐字记录 |
| 6 | **服务会写盘** | 项目落在 `backend/projects/<id>/`（图 + `annotations.json`）。**跑完请 `cleanup=True` 或 `DELETE /api/projects/{id}`**，别把别人的标注仓库堆满。任务表 `_task_store` 在**内存**里，重启即丢 |
| 7 | **检测框坐标两套口径** | 本服务 `bbox = [x1, y1, w, h]`（左上角式，`preannotation_service` 里 `[x1, y1, x2-x1, y2-y1]`）。**簇 A `obi_detect` 的 box 疑为中心式 `[cx, cy, w, h]`**：`h32875` 上 12/15 框按尺寸配成 1:1 后，偏移量**恰为 `dx ≈ −w/2`、`dy ≈ −h/2`（残差 0–4 px）**；但 `h25380` 上两边检出集合本身不同（簇A 10 个含 `埶`/`無`，本服务 9 个），只能部分复核。→ 判为**暂定**：跨来源叠框前**必须先用已知图校准**，或直接用服务端返回的**切图哈希名**（§7.2） |
| 8 | **画图会画成豆腐块** | 判读字里有大量扩展区字形（`㱿` `㞢` `𡆥` `𰌾`…），系统字体（微软雅黑/黑体）**多半没有**，直接 `ImageFont.truetype("msyh.ttc")` 画出来是空框——等于把模型结果画丢了。正解：按 `render_rules/rules.json` 给出的 `font` 字段选字体，字体文件在 `render_rules/fonts/`（`FSung-m/-2/-3/-F/-1/-p/-X`、`seal-HanaMin`…）；脚本里用 fontTools 读 cmap 确认该字体**真的覆盖**这个码位再画。见 §13.7 |
| 9 | **书页扫描件上的印刷版号会被当成甲骨字** | 拓片图里若带书页印刷的出土单位号／图版号（`H86:13`、`M13:52`、`3629`…），检测器**会把它当甲骨字报出来**。实测一片（M13:52）模型报的 `出`（conf 0.20）放大一看就是印刷体字母 **M**；另一片报 `三` 也是印刷数字。**别用「图片下部 x%」这种阈值去滤**——本例版号落在**图高 83%**处，用底部 12% 的阈值完全拦不住。可靠做法：① 批量跑完**必须裁出每个检出框目验一遍**（这正是 `viz_seq.py` 之外还要有复核页的原因）；② 看置信度，这类误检普遍 ≤0.25；③ 有版号时以著录释文为准，模型串里对不上的字优先怀疑是印刷体 |

### 13.6 与本工具链既有链路的衔接

```
① 输入归一化   整片拓片 ──► §13 一次拿到「逐字框 + 语序 + 释文串」
                          （或簇 A obi_detect 只拿框，再自行拼）
② 字形初判     对存疑的单字框裁图 → obi_recognize / obi_radical（§3）
③ 同字判定     对存疑单字 → obi_recognize(include_qpc=true)（§3.2）
④ 取证·辞例    ★ 把 §13 的释文串拿去核：obi_interpretation(合集号) / obi_text_search（§2 ④）
⑤ 校验         obi_compare（<0.8 才可信）；跨来源形近 → obi_char_search
⑥ 辞例推勘     由释文串的**句法位置**反推词性义类（§1.2）——这一步才是释读，§13 只给「读什么」
⑦ 未释字       §13 报 `[未释]` / 私用区字头 / 合文时 → 回 §12 拆部件、查赵伟《汇释》
```

**它替代不了什么**：§13 输出的是**「检测 + 查表」**，不含任何辞例/音义判断，
因此**不能**满足 §2 的终止条件，也**不能**凭一串好看的释文就下「已证」。
正确用法是：**用它把整片先读成一句句候选释文，再逐句回 §2 的④⑥做辞例推勘**——
即把它当**加速器**，不是当**判据**。

### 13.7 可视化（`viz_seq.py`）

```bash
python viz_seq.py <seq_tools read --out 写出的>.json -o <输出目录> --image <原图> \
       --title "《合集》17409正 — 阅读顺序预测结果" [--corpus corpus.json]
```

产出两件：`<stem>_poster.png`（左＝拓片：按句着色 + 框内序号 + 顺序连线 + 放大插窗；
右＝逐句释文面板 + 与著录释文的吻合标记）、`<stem>_pred.html`（自包含页面，可开关连线/逐字标签/框，
逐字表悬停显示字头 id·码点·隶定·置信度）。

**三条设计约定**（都是踩出来的）：

1. **字体感知**：逐字按 `rules.json` 的 `font` 选字体，并用 fontTools 读 cmap 确认**真的覆盖**该码位
   （坑 8）。HTML 里把每个字形**栅格化成内嵌 PNG**，所以换一台没装 FSung 的机器打开也不会变豆腐块。
2. **把不确定画出来**：未释字＝**红色粗实线框**，置信度 < 0.40 ＝**金色虚线框**。
   释文串会把误检藏起来，图上必须先标出来——实测某片 63 个字位里 11 个低置信，
   其中 `旬`(0.08)、`辛`(0.06)、`不`(0.06) 基本可判为误检。
3. **颜色＝句，但句号不代表先后**（坑 1）；面板与表格都保留逐字置信度，便于判断哪句可信。

### 13.8 一个实战案例：模型把「競」读成「从」，靠 §12.0 的版号法纠正

2026-09 实测一片窄长拓片（下缘印 `T1③:16+20` / `3629`），走了一遍完整过程，值得记下来当模板：

1. **模型输出**（18 字位 / 3 句）：`丙寅卜大庚歲从于毓祖乙` ／ `來日歲于大庚` ／ `丙寅`。
   全部 18 字**置信度都 ≥ 0.69**，没有低置信告警——**释文串自己看不出错**。
2. **语料库查不到释文**：`obi_interpretation("屯南", "3629")` → 库内无释文（屯南整体有收录，屯南1 能查到，
   属**覆盖缺口**，不是「此片不存在」）。
3. **改用 §12.0 的版号法**：拿拓片上印的版号 `3629` 去赵伟《殷墟甲骨语词汇释》搜
   （`skills/any_5/research/yuwenhuishi.txt`），命中第 2331 行——**競**字头（0078/0068，p.0138）
   直接引了本片：「**大庚歲競于毓祖乙**」（《屯》3629）。
4. **三条证据指向同一个字**：① 赵伟把本片系于**競**下；② 簇 A `obi_detect` 在**同一个框**上给的两个
   候选就是 `競`/`伐`；③ 裁图目验：**两具「人首作辛形」的侧身人并立**，正合赵伟的「竞，从二人，
   人首部均作（辛）狀」。→ 模型的「从」被推翻。
5. **逐位复核**：「大庚（中列）歲競（左列）于毓祖乙（左列）」在这片上的**字序与所引辞例逐位吻合**，
   所以不是「碰巧读对一个字」，整句都坐实了。另经语料检索，「**毓祖乙就是小乙**，学者已取得共识」，
   且《屯南》2951 有同式「甲子卜：其又歲于毓祖乙」——句式互证。

**这个案例给出的三条可复用教训**：

- **高置信 ≠ 正确**。此例 18 个字全在 0.69 以上，错的那个（`从`，conf 0.898）反而置信度很高——
  因为「从」是常见字，字头表里有，模型很容易把它当近形常见字输出。**凡遇生僻近形组（从/競、午/牛…）
  必须回字形与文献**（§1.1、§1.6）。
- **语料库查不到 ≠ 无法核对**。著录释文只是其中一条路；**拓片上印的版号**本身就是最强的索引
  （§12.0 途径①），本片正是靠它拿到释文的。
- **纠正要落到可核的层级**：不要只说「模型读错了」，要给出「赵伟第 N 行原文 + 字形描述 + 框坐标」，
  别人才能复核。本例的校订脚本把 `_correction` 字段写回 JSON，图与页都据此重出。


