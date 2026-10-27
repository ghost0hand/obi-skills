# -*- coding: utf-8 -*-
"""阅读顺序预测服务客户端 +「预测结果 → 释文」转换（技能包里的独立第三来源：既不是算法服务也不是汉典站点）

服务端＝工作区里的 `workflow_pipeline`（FastAPI，默认 http://127.0.0.1:8800）：
    YOLO(RubbingDet 两阶段检测：句框 + 字框) → GNN(v5 = GRME-Former) 预测阅读顺序
    → edges / chains → 按「字头 id → 隶定/码点」拼成释文

⚠️ 与算法服务的关系：`obi_detect(mode="拓片")` 也给整片逐字框 + 判读 code，
   但**不给语序**、也不给释文串；本服务是在同一件事上多了一层「语序模型 + 释文串」。
   两者可并列，但**不是互相验证**（见 reference/obi-service.md §13 与证据规则）。

**本模块任何输出都只是线索，不是结论。** 释文串＝模型判读 + 字头表查得的隶定，
既可能 YOLO 框错/读错，也可能隶定表本身取的是异体首项（隶定[0]），须回到辞例与字形复核。

用法（三条路）：

    # ① 整片端到端（需要服务在跑；CPU 也可，首次加载模型较慢）
    python seq_tools.py read F:\\tools\\OBIMD\\OBIMDv2\\rubbing\\h32875.jpg

    # ② 已有 annotations.json，离线转释文（服务不开也能用）
    python seq_tools.py text <项目目录>\\annotations.json h32875.jpg

    # ③ 查字头表：某个字头 id / 私用码点 / 隶定 是什么
    python seq_tools.py zitou 9xhq4zclpe

    # 作为库
    from seq_tools import SeqToolClient, ZitouIndex, release_from_annotations
    c = SeqToolClient()
    idx = ZitouIndex()
    pid = c.read_rubbing("h32875.jpg")           # 建项→预标注→轮询→取注解，一步到位
    for ch in c.release(pid, "h32875.jpg"):      # → 逐句释文
        print(ch["text"], ch["detail"])
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence

import requests

# ---- 服务地址与本地数据位置（都可用环境变量覆盖）----
DEFAULT_BASE = os.environ.get("OBI_SEQ_API", "http://127.0.0.1:8800")
DEFAULT_ROOT = os.environ.get(
    "OBI_SEQ_ROOT", r"D:\学校工作\序列预测论文\workflow_pipeline"
)

# 字头表候选位置：先看 workflow_pipeline 根，再看技能包同目录（有人会把表拷过来）
ZITOU_CANDIDATES = (
    os.environ.get("OBI_ZITOU_JSON", ""),
    str(Path(DEFAULT_ROOT) / "字头.json"),
    str(Path(__file__).resolve().parent / "字头.json"),
)
RENDER_RULES_CANDIDATES = (
    os.environ.get("OBI_RENDER_RULES", ""),
    str(Path(DEFAULT_ROOT) / "render_rules" / "rules.json"),
    str(Path(__file__).resolve().parent / "render_rules" / "rules.json"),
)

UNK_MARK = "□"           # 字头表里查不到 / 未释字的占位
UNRELEASED = "[未释]"     # 有字头、但无隶定（未释字）


def _first_existing(paths: Iterable[str]) -> Optional[str]:
    for p in paths:
        if p and os.path.exists(p):
            return p
    return None


def is_private_use(ch: str) -> bool:
    """私用区字符（PUA / 补充私用区）——字头表里未释字的『码点』多落在这些区，字体一般画不出来。"""
    if not ch:
        return False
    o = ord(ch[0])
    return (0xE000 <= o <= 0xF8FF) or (0xF0000 <= o <= 0x10FFFD)


# ============================================================
#  1. 字头表：字头 id → 码点 / 隶定（这是「预测 → 释文」唯一的语义来源）
# ============================================================

class ZitouIndex:
    """`字头.json`（3936 条）＋可选 `render_rules/rules.json` 索引。

    字头 id（如 `9xhq4zclpe`）＝YOLO 的 class_name，也是 data.json 里的 `Label`；
    它的值是 `{"码点": "曰", "隶定": ["曰", ...]}`。
    **码点**是字头本身的编码（未释字落在私用区），**隶定**是学界给的今字候选（可能多个）。
    """

    def __init__(self, zitou_path: Optional[str] = None, rules_path: Optional[str] = None):
        self.zitou_path = zitou_path or _first_existing(ZITOU_CANDIDATES)
        self.rules_path = rules_path if rules_path is not None else _first_existing(RENDER_RULES_CANDIDATES)
        self.zitou: Dict[str, dict] = {}
        self.rules: Dict[str, dict] = {}
        if self.zitou_path:
            with open(self.zitou_path, "r", encoding="utf-8") as f:
                self.zitou = json.load(f)
        if self.rules_path and os.path.exists(self.rules_path):
            with open(self.rules_path, "r", encoding="utf-8") as f:
                self.rules = json.load(f)
        # 反向索引：今字/码点 → 字头 id（给「拿今字反查字头」用）
        self._reverse: Dict[str, str] = {}
        for zid, info in self.zitou.items():
            cp = (info or {}).get("码点") or ""
            if cp and cp not in self._reverse:
                self._reverse[cp] = zid
            for li in (info or {}).get("隶定") or []:
                if li and li not in self._reverse:
                    self._reverse[li] = zid

    # ---- 基本信息
    def info(self, char_id: str) -> dict:
        return self.zitou.get(str(char_id).strip()) or {}

    def codepoint(self, char_id: str) -> str:
        return self.info(char_id).get("码点", "") or ""

    def lidings(self, char_id: str) -> List[str]:
        return list(self.info(char_id).get("隶定") or [])

    def is_known(self, char_id: str) -> bool:
        return str(char_id).strip() in self.zitou

    def is_unreleased(self, char_id: str) -> bool:
        """有字头、但没有隶定 = 未释字（实测 3936 条里 1159 条）。"""
        return self.is_known(char_id) and not self.lidings(char_id)

    def render_rule(self, char_id: str) -> dict:
        """`render_rules/rules.json` 的条目：`{text, font}`——平台自己认的显示串与字体。

        与「隶定[0]」**口径不同**：实测 65 条两者不一致（它优先选**可显示**的候选），
        无隶定 → `[UNK, 未释]`，不可显示 → `[□]`。
        """
        return self.rules.get(str(char_id).strip()) or {}

    def resolve_char(self, text: str) -> Optional[str]:
        """今字 / 私用码点 → 字头 id（反查）。"""
        return self._reverse.get(str(text).strip())

    # ---- 核心：一个字头 id → 释文用字
    def display(self, char_id: str, mode: str = "liding_first", join: str = "/") -> str:
        """把一个字头 id 变成可在释文里落字的字符串。

        mode:
          liding_first（默认，＝模型侧 `build_zitou_mapping` 的口径）：
            隶定[0] → 有则用；否则用码点；都没有 → □
          liding_all：全部隶定候选用 join 连起来（自己看分歧，不替读者选）
          render_rule（＝标注台实际渲染口径）：rules.json 的 text；无则退 liding_first
        """
        cid = str(char_id).strip()
        info = self.info(cid)
        if not info:
            return UNK_MARK if not cid else cid   # 表里没有 → 原样吐回（实测有 10 个 YOLO 类不在表里）
        ld = list(info.get("隶定") or [])
        cp = info.get("码点", "") or ""
        if mode == "liding_all":
            return join.join(ld) if ld else (cp or UNRELEASED)
        if mode == "render_rule":
            txt = self.render_rule(cid).get("text")
            if txt:
                return txt
        if ld:
            return str(ld[0])
        return cp or UNRELEASED     # 无隶定 → 码点（未释字常是私用区字符）

    def describe(self, char_id: str) -> str:
        """给证据链用的一行人话：`id 码点=… 隶定=[…] 渲染=… (未释)`"""
        cid = str(char_id).strip()
        info = self.info(cid)
        if not info:
            return f"{cid}｜字头表无此条（释文只能原样吐 id）"
        ld = list(info.get("隶定") or [])
        cp = info.get("码点", "") or ""
        rr = self.render_rule(cid).get("text")
        bits = [f"{cid}｜码点={cp!r}{'（私用区，字体画不出）' if is_private_use(cp) else ''}"]
        bits.append(f"隶定={ld}" if ld else "隶定=无（**未释字**）")
        if rr:
            bits.append(f"渲染={rr}")
        return " ".join(bits)


# ============================================================
#  2. 服务客户端（workflow_pipeline 后台 REST）
# ============================================================

class SeqToolClient:
    """`workflow_pipeline/backend`（FastAPI）客户端。

    起服务（在 workflow_pipeline 根目录）：
        python -m uvicorn backend.main:app --host 127.0.0.1 --port 8800
    （或 `start.bat` / pm2，但那会连前端一起起；本技能只要后端）
    """

    def __init__(self, base_url: str = DEFAULT_BASE, timeout: int = 120, poll_interval: float = 2.0):
        self.base = base_url.rstrip("/")
        self.timeout = timeout
        self.poll_interval = poll_interval
        self.s = requests.Session()

    # ---- 底层
    def _get(self, path: str, **params):
        r = self.s.get(self.base + path, params=params, timeout=self.timeout)
        r.raise_for_status()
        return r.json()

    def _post(self, path: str, body=None):
        r = self.s.post(self.base + path, json=body or {}, timeout=self.timeout)
        r.raise_for_status()
        return r.json()

    # ---- 0. 自检
    def health(self) -> dict:
        return self._get("/api/health")

    def alive(self) -> bool:
        try:
            return self.health().get("status") == "ok"
        except Exception:
            return False

    # ---- 1. 项目 / 上传
    def list_projects(self) -> list:
        return self._get("/api/projects").get("projects", [])

    def create_project(self, project_name: str, image_paths: Sequence[str]) -> dict:
        """上传一张或多张拓片建项。**必须先有至少一张图**（服务端 files 为必填）。"""
        files = []
        handles = []
        try:
            for p in image_paths:
                p = str(p)
                fh = open(p, "rb")
                handles.append(fh)
                files.append(("files", (os.path.basename(p), fh, "application/octet-stream")))
            r = self.s.post(
                self.base + "/api/projects",
                data={"project_name": project_name},
                files=files,
                timeout=max(self.timeout, 300),
            )
            r.raise_for_status()
            return r.json()
        finally:
            for fh in handles:
                fh.close()

    def project_images(self, project_id: str) -> dict:
        return self._get(f"/api/projects/{project_id}/images")

    def delete_project(self, project_id: str) -> dict:
        r = self.s.delete(self.base + f"/api/projects/{project_id}", timeout=self.timeout)
        r.raise_for_status()
        return r.json()

    def image_bytes(self, project_id: str, filename: str) -> bytes:
        r = self.s.get(f"{self.base}/api/images/{project_id}/{filename}/file", timeout=self.timeout)
        r.raise_for_status()
        return r.content

    def save_image(self, project_id: str, filename: str, out_path: str) -> str:
        data = self.image_bytes(project_id, filename)
        with open(out_path, "wb") as f:
            f.write(data)
        return out_path

    # ---- 2. 预标注（YOLO + GNN）
    def preannotate(
        self,
        project_id: str,
        image_ids: Optional[List[str]] = None,
        model_name: str = "v5",
        det_conf: float = 0.2,
        decode_mode: str = "beam",
        decode_beam_width: int = 8,
        decode_beta: float = 0.0,
        decode_gamma: float = 0.5,
        topk: int = 10,
    ) -> dict:
        """返回任务对象（含 task_id）。异步：必须再 wait_task。"""
        body = {
            "image_ids": image_ids,
            "model_name": model_name,
            "det_conf": det_conf,
            "decode_mode": decode_mode,
            "decode_beam_width": decode_beam_width,
            "decode_beta": decode_beta,
            "decode_gamma": decode_gamma,
            "topk": topk,
        }
        return self._post(f"/api/projects/{project_id}/preannotate", body)

    def task(self, task_id: str) -> dict:
        return self._get(f"/api/tasks/{task_id}")

    def wait_task(self, task_id: str, timeout_s: float = 3600.0, verbose: bool = False) -> dict:
        """轮询到 completed / failed。首次调用会加载 YOLO+GNN（CPU 上以分钟计）。"""
        t0 = time.time()
        last = None
        while time.time() - t0 < timeout_s:
            st = self.task(task_id)
            if verbose and st.get("completed") != (last or {}).get("completed"):
                print(f"[task] {st.get('completed')}/{st.get('total_images')} "
                      f"status={st.get('status')}", file=sys.stderr)
            last = st
            if st.get("status") in ("completed", "failed"):
                return st
            time.sleep(self.poll_interval)
        raise TimeoutError(f"任务 {task_id} 超时（{timeout_s}s），最后状态：{last}")

    # ---- 3. 注解（这就是「预测结果」的原始结构）
    def annotations(self, project_id: str, filename: str) -> dict:
        """→ `{pre_annotated, user_modified, characters[], edges[[u,v]], chains[[id...]]}`

        characters[i] = {id, bbox:[x,y,w,h]、category(＝字头 id)、confidence,
                         chain_id, order_in_chain, is_head}
        **顺序的载体是 chains**（每链按阅读顺序排列的索引）；edges 是它的边表示。
        """
        return self._get(f"/api/images/{project_id}/{filename}/annotations")

    # ---- 4. 字头显示口径（服务端自带）
    def resolve(self, categories: Sequence[str]) -> dict:
        return self._post("/api/characters/resolve", {"categories": list(categories)}).get("mapping", {})

    def search(self, project_id: str, q: str) -> dict:
        return self._get(f"/api/projects/{project_id}/search", q=q)

    def export_data(self, project_id: str) -> list:
        """导出 data.json 兼容格式（Label 会反查回字头 id）。"""
        r = self.s.get(f"{self.base}/api/projects/{project_id}/export",
                       params={"format": "data"}, timeout=max(self.timeout, 300))
        r.raise_for_status()
        return json.loads(r.text)

    # ---- 5. 一步到位：图 → 释文
    def read_rubbing(
        self,
        image_path: Optional[str] = None,
        project_id: Optional[str] = None,
        filename: Optional[str] = None,
        project_name: Optional[str] = None,
        cleanup: bool = False,
        timeout_s: float = 3600.0,
        verbose: bool = True,
        **preannotate_kwargs,
    ) -> dict:
        """整片端到端：建项上传 → preannotate → 轮询 → 取注解（并把注解挂在返回值上）。

        传 image_path 则新建项目；传 project_id+filename 则对已有项目重跑。
        cleanup=True 时结束后删掉本次新建的项目（默认保留，便于在标注台复核）。
        返回 `{project_id, filename, annotations, task}`。
        """
        if project_id is None:
            if not image_path:
                raise ValueError("要么给 image_path（新建项目），要么给 project_id+filename")
            filename = os.path.basename(str(image_path))
            name = project_name or f"seq-{Path(filename).stem}-{time.strftime('%m%d-%H%M%S')}"
            created = self.create_project(name, [image_path])
            project_id = created["project_id"]
            if verbose:
                print(f"[seq] 建项 {project_id} ← {filename}", file=sys.stderr)
        if not filename:
            raise ValueError("缺少 filename")

        task = self.preannotate(project_id, image_ids=[filename], **preannotate_kwargs)
        task = self.wait_task(task["task_id"], timeout_s=timeout_s, verbose=verbose)
        if task.get("status") != "completed":
            raise RuntimeError(f"预标注失败：{task.get('errors')}")
        ann = self.annotations(project_id, filename)
        out = {"project_id": project_id, "filename": filename, "annotations": ann, "task": task}
        if cleanup:
            self.delete_project(project_id)
        return out

    def release(self, project_id: str, filename: str, idx: Optional["ZitouIndex"] = None,
                mode: str = "liding_first") -> List[dict]:
        """取注解 → 逐句释文。"""
        return release_from_annotations(self.annotations(project_id, filename), idx, mode=mode)


# ============================================================
#  3. 预测结果 → 释文（本文件的重点；与后端 model_eval_visual.chains_to_text 同口径）
# ============================================================

def release_from_annotations(
    ann: dict,
    idx: Optional[ZitouIndex] = None,
    mode: str = "liding_first",
    unk: str = UNK_MARK,
) -> List[dict]:
    """把一版 annotations 转成逐句释文。

    规则（对齐后端 `build_zitou_mapping` + `chains_to_text`）：
      · 每字先由 `category`（字头 id）查字头表 → `隶定[0]`，无隶定用 `码点`；
      · 按 `chains` 给出的顺序拼接 → 一句释文（**一句一条链**）；
      · chains 缺失时用 edges 现算链（等价于后端 `_compute_chains`）。

    返回每句：`{chain_index, text, char_ids, codepoints, lidings, unknowns, detail}`
      detail 是逐字清单，**务必带回证据里**——释文串会掩盖「这一句里有几个未释字」。
    """
    idx = idx or ZitouIndex()
    chars = list(ann.get("characters") or [])
    chains = ann.get("chains") or []
    if not chains and chars:
        chains = _chains_from_edges(chars, ann.get("edges") or [])

    by_id = {int(c["id"]): c for c in chars}
    out: List[dict] = []
    for ci, chain in enumerate(chains):
        text_parts, ids, cps, lds, unknowns, detail = [], [], [], [], [], []
        for cid in chain:
            c = by_id.get(int(cid))
            cat = str((c or {}).get("category", "")) if c else ""
            lid = idx.lidings(cat)
            cp = idx.codepoint(cat)
            piece = idx.display(cat, mode=mode)
            if not piece:
                piece = unk
            text_parts.append(piece)
            ids.append(cat)
            cps.append(cp)
            lds.append(lid)
            if idx.is_unreleased(cat) or not idx.is_known(cat):
                unknowns.append(cat)
            detail.append({
                "order": len(detail),
                "char_id": cat,
                "display": piece,
                "codepoint": cp,
                "lidings": lid,
                "render_rule": idx.render_rule(cat).get("text"),
                "confidence": (c or {}).get("confidence"),
                "bbox": (c or {}).get("bbox"),
                "is_head": (c or {}).get("is_head"),
                "unreleased": idx.is_unreleased(cat),
                "unknown_to_table": not idx.is_known(cat),
            })
        out.append({
            "chain_index": ci,
            "text": "".join(text_parts),
            "char_ids": ids,
            "codepoints": cps,
            "lidings": lds,
            "unknowns": unknowns,
            "n_chars": len(chain),
            "detail": detail,
        })
    return out


def _chains_from_edges(chars: list, edges: list) -> List[List[int]]:
    """edges → chains（与后端 `_compute_chains` 同义：以入度为 0 者为链头）。"""
    ids = {int(c["id"]) for c in chars}
    nxt, in_deg = {}, {}
    for e in edges:
        u, v = int(e[0]), int(e[1])
        nxt[u] = v
        in_deg[v] = in_deg.get(v, 0) + 1
        in_deg.setdefault(u, 0)
    chains, seen = [], set()
    for r in [i for i in ids if in_deg.get(i, 0) == 0]:
        cur, chain = r, []
        while cur is not None and cur not in seen:
            seen.add(cur)
            chain.append(cur)
            cur = nxt.get(cur)
        if chain:
            chains.append(chain)
    for i in sorted(ids - seen):
        chains.append([i])
    return chains


def format_release(sentences: Sequence[dict], with_detail: bool = True, max_detail: int = 400) -> str:
    """把 `release_from_annotations` 的结果排成可直接进报告的文本。"""
    lines = []
    for s in sentences:
        mark = f"  ⚠ 含 {len(s['unknowns'])} 个未释/表外字" if s["unknowns"] else ""
        lines.append(f"[句{s['chain_index'] + 1}] {s['text']}   （{s['n_chars']} 字位）{mark}")
        if with_detail:
            for d in s["detail"][:max_detail]:
                note = []
                if d["unreleased"]:
                    note.append("未释")
                if d["unknown_to_table"]:
                    note.append("字头表无此条")
                if d["codepoint"] and is_private_use(d["codepoint"]):
                    note.append("码点在私用区")
                if d["lidings"] and len(d["lidings"]) > 1:
                    note.append(f"另有隶定候选 {d['lidings'][1:]}")
                conf = f" conf={d['confidence']}" if d["confidence"] is not None else ""
                lines.append(
                    f"    {d['order']:>2}. {d['char_id']} → {d['display']!r}"
                    f"（码点={d['codepoint']!r}{conf}）" + ("　" + "；".join(note) if note else "")
                )
    return "\n".join(lines)


# ============================================================
#  4. CLI
# ============================================================

def _cmd_health(args):
    c = SeqToolClient(args.api)
    if not c.alive():
        print(f"[×] 服务不可达：{args.api}/api/health\n    起服务：在 workflow_pipeline 根目录执行\n"
              f"    python -m uvicorn backend.main:app --host 127.0.0.1 --port 8800")
        return 1
    print(json.dumps(c.health(), ensure_ascii=False))
    idx = ZitouIndex()
    print(f"[字头表] {idx.zitou_path or '未找到'}  条目={len(idx.zitou)}")
    print(f"[渲染规则] {idx.rules_path or '未找到'}  条目={len(idx.rules)}")
    return 0


def _cmd_read(args):
    c = SeqToolClient(args.api)
    if not c.alive():
        print(f"[×] 服务不可达：{args.api}（先起 backend，见 seq_tools.py --help / SKILL.md §13）", file=sys.stderr)
        return 1
    idx = ZitouIndex(args.zitou)
    res = c.read_rubbing(args.image, cleanup=args.cleanup, timeout_s=args.timeout,
                         det_conf=args.det_conf, topk=args.topk, verbose=True)
    ann = res["annotations"]
    sents = release_from_annotations(ann, idx, mode=args.mode)
    print(f"\n=== {res['filename']}  project={res['project_id']} ===")
    print(f"检出 {len(ann.get('characters') or [])} 字 / {len(sents)} 句")
    print(format_release(sents, with_detail=not args.no_detail))
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump({"project_id": res["project_id"], "filename": res["filename"],
                       "annotations": ann, "release": sents}, f, ensure_ascii=False, indent=2)
        print(f"\n[已写出] {args.out}")
    return 0


def _cmd_text(args):
    """离线：annotations.json（或 --data-json 风格的导出）+ 图片名 → 释文。"""
    with open(args.annotations, "r", encoding="utf-8") as f:
        raw = json.load(f)
    idx = ZitouIndex(args.zitou)
    if "images" in raw and args.key:
        ann = (raw["images"].get(args.key) or {})
    elif "images" in raw and not args.key:
        print(f"[!] 这是整个项目的 annotations.json，请给图片名。可用：{list(raw['images'])[:10]}")
        return 2
    elif args.key:
        ann = raw.get(args.key, raw)
    else:
        ann = raw
    sents = release_from_annotations(ann, idx, mode=args.mode)
    print(f"检出 {len(ann.get('characters') or [])} 字 / {len(sents)} 句")
    print(format_release(sents, with_detail=not args.no_detail))
    return 0


def _cmd_zitou(args):
    idx = ZitouIndex(args.zitou)
    q = args.query
    cid = q if idx.is_known(q) else idx.resolve_char(q)
    if not cid:
        print(f"[×] 字头表里既没有 id={q!r}，也没有可作为隶定/码点的 {q!r}")
        return 1
    print(idx.describe(cid))
    print("释文口径：", "liding_first=", idx.display(cid, "liding_first"),
          "｜liding_all=", idx.display(cid, "liding_all"),
          "｜render_rule=", idx.display(cid, "render_rule"))
    return 0


def main(argv: Optional[Sequence[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="阅读顺序预测服务客户端 + 预测→释文转换")
    ap.add_argument("--api", default=DEFAULT_BASE, help=f"服务地址（默认 {DEFAULT_BASE}）")
    ap.add_argument("--zitou", default=None, help="字头.json 路径（默认自动找）")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("health", help="探活 + 字头表位置")
    p.set_defaults(func=_cmd_health)

    p = sub.add_parser("read", help="整片端到端：上传→检测→语序→释文")
    p.add_argument("image")
    p.add_argument("--mode", default="liding_first", choices=["liding_first", "liding_all", "render_rule"])
    p.add_argument("--det-conf", type=float, default=0.2)
    p.add_argument("--topk", type=int, default=10)
    p.add_argument("--timeout", type=float, default=3600.0)
    p.add_argument("--cleanup", action="store_true", help="跑完删掉新建的项目")
    p.add_argument("--no-detail", action="store_true", help="只打释文串，不打逐字清单")
    p.add_argument("--out", default=None, help="把 annotations+释文 写到这个 JSON")
    p.set_defaults(func=_cmd_read)

    p = sub.add_parser("text", help="离线：annotations.json → 释文")
    p.add_argument("annotations")
    p.add_argument("key", nargs="?", default=None, help="项目 annotations.json 里的图片名")
    p.add_argument("--mode", default="liding_first", choices=["liding_first", "liding_all", "render_rule"])
    p.add_argument("--no-detail", action="store_true")
    p.set_defaults(func=_cmd_text)

    p = sub.add_parser("zitou", help="查字头表：id / 隶定 / 码点")
    p.add_argument("query")
    p.set_defaults(func=_cmd_zitou)

    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
