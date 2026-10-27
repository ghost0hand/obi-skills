"""obi_tools.py — 甲骨文研究工具链的即用客户端（无需依赖 LangGraph/LangChain）。

导入即可用。供 Claude Code / 任意 Python agent 直接调用，覆盖 obi_agent 算法服务
全部 15 个工具 + 图片取回（/images）+ 字头同字匹配（qpc）。

依赖：requests（可选 PIL，仅在需要裁剪/转码图片时用）。
用法示例见文件末尾 `__main__`，或参考 SKILL.md 第 5、6、7、8 节。

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
实测要点（2026 校验，与旧版文档不同，务必先读）
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
1) 图片入参必须是 **data URL**（`data:image/png;base64,....`）。
   传裸 base64 会 400：`image_base64 非法，请以 data: 开头、英文逗号分隔…`
   本模块 image_to_base64(..., add_prefix=True) 为默认行为，与原项目
   ImageBase64Converter.image_to_base64(add_prefix=True) 一致。

2) 三种图片入参字段（服务端按 base64 > url > path 择一使用）：
   * image_base64 : data URL 或裸 base64（推荐，最稳）
   * image_url    : 公网 URL，**服务端自行下载，超时仅 5 秒**，易失败，少用
   * image_path   : **服务端图片资源目录下的文件名**，即算法返回的哈希名
                    （如 `bmrfvifjzieqejoazrmvxbuolwmh.jpg`）。**不接受客户端本地路径**，
                    传本地路径会 400「服务器图片资源目录下不存在 …」。

3) 算法返回的哈希名可直接喂回任何一个工具（这就是串联的官方姿势）：
   把 `<tag_xxx_hash_name>NAME.jpg</tag_xxx_hash_name>` 去标签后作为 image_path 传入即可，
   服务端自己取图，**无需下载再上传**。

4) 展示图片用 `GET {API_BASE_URL}/images/{哈希名}`（本模块 client.get_image）。
   注意：资源库只物化了部分图片，未物化的名字返回 404
   `{"detail":"未找到该图片"}`，此时该图无法可视化（不代表结果无效）。

5) `/api/retrieval/rubbing-text` 只面向拓片整图：喂摹本单字会 500
   `{"detail":"expected string or bytes-like object"}`。

6) **比对类接口的两张图不能混用入参形式**（compare_obc）：
   要么都用 base64、要么都用 url、要么都用 path，混用会 400
   `图片只能选择全部用 url 或者 base64 或者路径，不能混用`。
   本模块 `_img_pair()` 已自动侦测并统一转成 base64，调用方无需关心。
"""
import base64
import io
import os
import re
from typing import Dict, Iterable, List, Optional, Tuple, Union

import requests

try:
    from PIL import Image
except ImportError:  # PIL 可选
    Image = None

# 算法服务根地址（部署环境可能不同，按需覆盖）
API_BASE_URL = "https://obi-gateway.example.com/obi"

# 算法返回的「哈希名」形如 bmrfvifjzieqejoazrmvxbuolwmh.jpg（28 位左右小写字母 + 扩展名）
HASH_NAME_RE = re.compile(r"^[a-z]{16,48}\.(?:jpg|jpeg|png|webp|bmp|gif)$", re.IGNORECASE)

# 结果里「值本身是一张图（哈希名）」的标签 → 可用 /images/{哈希名} 取回后可视化
IMAGE_TAG_NAMES = (
    "tag_document_hash_name",        # 文献中的摹本/拓片图
    "tag_font_match_hash_name",      # 乔老师字库对应图片
    "tag_all_font_match_hash_name",  # 143 万字库匹配结果
    "tag_object_detection_crop",     # 目标检测切图
    "tag_complete_fasical",          # 拓片整图生成摹本
    "tag_single_fasical",            # 拓片单字生成摹本
)
# 值不是图的标签
TEXT_TAG_NAMES = (
    "tag_document",            # 文档名
    "tag_document_real_name",  # 文档内真实编号
    "tag_font_match",          # 乔老师字库编码（如 U60D25）
    "tag_rubbing_name",        # 拓片号，如「合,1」
    "tag_user_input",          # 用户输入链接
)
ALL_TAG_NAMES = IMAGE_TAG_NAMES + TEXT_TAG_NAMES

_TAG_RE = re.compile(r"<(tag_[a-z_]+)>(.*?)</\1>", re.DOTALL)


# ---------------------------------------------------------------------------
# 图片 <-> base64 / data URL 转换
# ---------------------------------------------------------------------------
def _guess_mime_from_bytes(data: bytes) -> str:
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:2] == b"BM":
        return "image/bmp"
    return "image/png"


def _guess_mime_from_b64(b64: str) -> str:
    """从 base64 头部字符猜 MIME（服务端要求 data URL 必须带正确前缀）。"""
    head = b64[:16]
    if head.startswith("iVBORw0KGgo"):
        return "image/png"
    if head.startswith("/9j/"):
        return "image/jpeg"
    if head.startswith("R0lGOD"):
        return "image/gif"
    if head.startswith("UklGR"):
        return "image/webp"
    if head.startswith("Qk"):
        return "image/bmp"
    return "image/png"


def to_data_url(image: Union[str, bytes, "Image.Image"], fmt: str = "PNG") -> str:
    """任意图片输入 -> data URL（服务端要求的唯一可靠形式）。"""
    if Image is not None and isinstance(image, Image.Image):
        buf = io.BytesIO()
        image.save(buf, format=image.format or fmt)
        data = buf.getvalue()
    elif isinstance(image, (bytes, bytearray)):
        data = bytes(image)
    elif isinstance(image, str):
        if image.startswith("data:"):
            return image                      # 已是 data URL，原样返回
        if os.path.exists(image):
            with open(image, "rb") as f:
                data = f.read()
        else:                                  # 已是裸 base64
            b64 = image.strip()
            return f"data:{_guess_mime_from_b64(b64)};base64,{b64}"
    else:
        raise ValueError(f"无法识别的图片输入: {type(image)}")
    return f"data:{_guess_mime_from_bytes(data)};base64," + base64.b64encode(data).decode()


def image_to_base64(image: Union[str, bytes, "Image.Image"], fmt: str = "PNG",
                    add_prefix: bool = True) -> str:
    """图片 -> base64 字符串。

    add_prefix=True（默认）返回 data URL —— 这是当前服务端唯一接受的 image_base64 形式。
    add_prefix=False 返回裸 base64（仅供本地调试/存储，直接发给服务端会 400）。
    """
    du = to_data_url(image, fmt=fmt)
    return du if add_prefix else du.split(",", 1)[1]


def base64_to_image(b64: str) -> "Image.Image":
    """裸/带前缀的 base64 -> PIL.Image。"""
    if b64.startswith("data:"):
        b64 = b64.split(",", 1)[1]
    return Image.open(io.BytesIO(base64.b64decode(b64)))


def crop_image(image: Union[str, bytes, "Image.Image"], box: List[float]) -> "Image.Image":
    """按 [x, y, w, h]（中心点 + 宽高）裁剪单字，等价于服务端 crop_images 的内部逻辑。"""
    img = image if Image is not None and isinstance(image, Image.Image) else base64_to_image(
        to_data_url(image))
    x, y, w, h = box
    left, top = int(x - w / 2), int(y - h / 2)
    right, bottom = int(x + w / 2), int(y + h / 2)
    return img.crop((left, top, right, bottom))


# ---------------------------------------------------------------------------
# 哈希名 / 标签 工具
# ---------------------------------------------------------------------------
def is_hash_name(s: str) -> bool:
    """判断字符串是否为算法返回的图片哈希名（如 bmrfvifjzieqejoazrmvxbuolwmh.jpg）。"""
    return isinstance(s, str) and bool(HASH_NAME_RE.match(s.strip()))


def image_url(name: str, base_url: str = API_BASE_URL) -> str:
    """哈希名 -> 可展示的图片 URL。"""
    return f"{base_url.rstrip('/')}/images/{name}"


def iter_tags(text: str) -> List[Tuple[str, str]]:
    """抽取所有 <tag_x>v</tag_x>，返回 [(完整标签名, 值)]（标签名含 `tag_` 前缀），保持原文顺序。"""
    return [(m.group(1), m.group(2)) for m in _TAG_RE.finditer(text or "")]


def extract_hash_names(text: str) -> List[str]:
    """抽取文本中所有「图片哈希名」标签的值（去重、保序）。"""
    seen, out = set(), []
    for tag, val in iter_tags(text):
        val = val.strip()
        if tag in IMAGE_TAG_NAMES and is_hash_name(val) and val not in seen:
            seen.add(val)
            out.append(val)
    return out


def strip_tags(text: str) -> str:
    """去掉全部标签，只留值。

    用途：把算法结果喂回工具时，务必先去标签（原作 GLOBAL_TOOL_PROMPT：
    「需要进入传入的 image_path 为 kkk…jpg，需要将标签去除」）。
    """
    return _TAG_RE.sub(lambda m: m.group(2), text or "")


def strip_hash_tags(text: str) -> str:
    """把图片类标签替换为可直接当 image_path 用的裸哈希名（其余标签去壳留值）。"""
    return _TAG_RE.sub(lambda m: m.group(2).strip(), text or "")


# ---------------------------------------------------------------------------
# HTTP 客户端
# ---------------------------------------------------------------------------
class ObiToolClient:
    """算法工具 REST 封装：15 个算法工具 + get_image + 字头同字匹配（qpc）。

    参数:
        hash_name_mode: 当入参是「哈希名」字符串时的处理方式
            "path"（默认）-> 作为 image_path 交给服务端自取，最省流量（官方姿势）
            "data"        -> 先 GET /images/{name} 下载，再以 data URL 上传（服务端资源
                             未物化时更早暴露 404 错误）
    """

    def __init__(self, base_url: str = API_BASE_URL, timeout: int = 120,
                 hash_name_mode: str = "path"):
        self.base_url = base_url.rstrip("/")
        self.session = requests.Session()
        self.session.headers["Content-Type"] = "application/json"
        self.timeout = timeout
        self.hash_name_mode = hash_name_mode

    # -- 底层 ---------------------------------------------------------------
    def _post(self, endpoint: str, payload: Dict) -> Dict:
        r = self.session.post(f"{self.base_url}{endpoint}", json=payload, timeout=self.timeout)
        if r.status_code >= 400:
            # 服务端的 detail 里通常写明原因（入参格式 / 路径不存在等），原样抛出便于定位
            raise requests.HTTPError(
                f"{r.status_code} {endpoint} -> {r.text[:400]}", response=r)
        return r.json()

    def _img(self, image, field: str = "image") -> Dict:
        """把任意图片输入归一化为算法接口入参字段。

        优先级：data URL（原样透传）> http(s) URL > 本地路径（转 data URL）
                > 哈希名（默认交服务端取）> 裸 base64（补 data URL 前缀）
        """
        if image is None:
            return {}
        if Image is not None and isinstance(image, Image.Image):
            return {f"{field}_base64": to_data_url(image)}
        if isinstance(image, (bytes, bytearray)):
            return {f"{field}_base64": to_data_url(image)}
        if isinstance(image, str):
            s = image.strip()
            if s.startswith("data:"):
                return {f"{field}_base64": s}                 # ★ 修复：不再剥掉前缀
            if s.startswith(("http://", "https://")):
                return {f"{field}_url": s}
            if os.path.exists(s):
                return {f"{field}_base64": to_data_url(s)}      # 本地路径 -> data URL
            if is_hash_name(s):
                if self.hash_name_mode == "data":
                    return {f"{field}_base64": self.get_image_base64(s)}
                return {f"{field}_path": s}                     # 服务端资源目录内取图
            if len(s) > 64:                                     # 当作裸 base64
                return {f"{field}_base64": to_data_url(s)}
            raise ValueError(f"无法识别的图片输入: {image!r}")
        raise ValueError(f"无法识别的图片输入: {type(image)}")

    def _force_base64(self, image) -> str:
        """把任意图片输入强制转成 data URL（哈希名/URL 会先下载）。"""
        if isinstance(image, str):
            s = image.strip()
            if is_hash_name(s):
                return self.get_image_base64(s)
            if s.startswith(("http://", "https://")):
                r = self.session.get(s, timeout=self.timeout)
                r.raise_for_status()
                return to_data_url(r.content)
        return to_data_url(image)

    def _img_pair(self, image1, image2) -> Dict:
        """比对类接口的双图入参。

        服务端要求两张图**同一种入参形式**（全 url / 全 base64 / 全 path），
        混用会 400「图片只能选择全部用 url 或者 base64 或者路径，不能混用」。
        这里侦测到形式不一致时，统一降级为 base64。
        """
        d1, d2 = self._img(image1, "image1"), self._img(image2, "image2")
        f1 = next(iter(d1)).rsplit("_", 1)[-1] if d1 else None
        f2 = next(iter(d2)).rsplit("_", 1)[-1] if d2 else None
        if f1 == f2 or not d1 or not d2:
            return {**d1, **d2}
        return {"image1_base64": self._force_base64(image1),
                "image2_base64": self._force_base64(image2)}

    # -- 图片取回（/images，原项目 ToolsAPI.get_image）------------------------
    def get_image(self, file_path: str) -> bytes:
        """GET {base_url}/images/{file_path} -> 原始图片字节。

        file_path 为算法返回的哈希名（可带子路径）。未物化时服务端返回
        404 {"detail":"未找到该图片"}，本方法会抛 HTTPError。
        """
        r = self.session.get(f"{self.base_url}/images/{file_path.lstrip('/')}", timeout=self.timeout)
        if r.status_code >= 400:
            raise requests.HTTPError(
                f"{r.status_code} /images/{file_path} -> {r.text[:200]}", response=r)
        return r.content

    def get_image_base64(self, file_path: str) -> str:
        """哈希名 -> data URL（下载后转码）。"""
        return to_data_url(self.get_image(file_path))

    def save_image(self, file_path: str, out_path: Optional[str] = None) -> str:
        """哈希名 -> 落盘保存，返回保存路径（默认存到 ./obi_images/{哈希名}）。"""
        if out_path is None:
            out_dir = os.path.join(os.getcwd(), "obi_images")
            os.makedirs(out_dir, exist_ok=True)
            out_path = os.path.join(out_dir, os.path.basename(file_path))
        else:
            os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
        with open(out_path, "wb") as f:
            f.write(self.get_image(file_path))
        return out_path

    def image_available(self, file_path: str) -> bool:
        """探测该哈希名在服务端是否真的可取（已物化）。

        必要性：**未物化**的哈希名（如某些文献摹本）既不能用 `/images/` 取回（404），
        也不能作为 `image_path` 喂回工具（400 服务器图片资源目录下不存在），
        必须先探测再决定串联哪个候选。
        """
        try:
            self.get_image(file_path)
            return True
        except Exception:
            return False

    def pick_chainable(self, text_or_obj, limit: Optional[int] = None) -> Optional[str]:
        """从结果里挑一个「服务端确实有图」的哈希名，用于串联下一步。

        返回第一个可取的名字；全不可取返回 None。limit 限制探测个数（默认全探）。
        """
        import json as _json
        text = text_or_obj if isinstance(text_or_obj, str) else _json.dumps(
            text_or_obj, ensure_ascii=False)
        names = extract_hash_names(text)
        if limit:
            names = names[:limit]
        for n in names:
            if self.image_available(n):
                return n
        return None

    # -- 识别类（RecognizeAPI）-----------------------------------------------
    def compare_obc(self, image1, image2) -> Dict:
        """两个摹本单字相似度（欧氏距离，越小越好，<0.8 可信）。

        建议先做自比基线（同一张图互比应为 0.0）确认度量尺度。
        入参形式混用会被服务端拒绝，本方法已自动统一（见 _img_pair）。
        """
        return self._post("/api/recognize/glyph-compare", self._img_pair(image1, image2))

    # 注：rubbing_compare_obc(/api/recognize/rubbing-glyph-compare) 已从现网下线
    # （2026-09 实测 404，openapi.json 亦未注册），故移除。拓片单字请先转摹本再比。

    def radical_recognizer(self, image) -> Dict:
        """部首识别，返回部首列表 + 得分（越高越好，最高 1）。"""
        return self._post("/api/recognize/radical", self._img(image))

    def obc_recognizer(self, image) -> Dict:
        """单字识别，返回今意候选及相似度（候选含乔老师字库编码与对应图哈希名）。"""
        return self._post("/api/recognize/glyph-matching-single", self._img(image))

    def single_char_qpc(self, image) -> Dict:
        """字头/同字匹配（qpc）：返回 simple_char（字头，未释字为私用区字符）
        及其在数据集资源库中的 asset 路径列表 —— 这是「同字」的官方判定，
        比 obc_recognizer 的相似度打分更硬。OpenAPI 有该端点，原项目源码未使用。
        """
        return self._post("/api/recognize/glyph-matching-single-qpc", self._img(image))

    def char_retrieval(self, image) -> Dict:
        """字形匹配（大库）：主输出是 143 万字库的形近字形匹配，并附 105 本著录的词例命中。

        返回 `data.results = {obimd, xiaojing, 143w, simple_char, agent_infos, statistic}`：
        - `143w`（实测 200 项）＝143 万字库匹配，含 position（框）/distance/bookName/bookItemId/oracle_texts；
        - `obimd` / `statistic` / `agent_infos` ＝ 著录辞例命中；`agent_infos` 含**完整释文**，
          `{"tag":X}` 标出被查字在句中的位置，附 `rubbing_name`（如「合集31487」）；
        - `simple_char` ＝ 库内字头。

        注意：命中的是「与查询字形最相近的库内字形」及其在释文中的**转录字**，
        **不等于本字的出现处**（尤其对孤例字）。
        """
        return self._post("/api/recognize/glyph-matching-db", self._img(image))

    # -- 检索类（RetrievalAPI）-----------------------------------------------
    def retrieve_image(self, image, top_k: int = 10) -> Dict:
        """以图搜图：返回文献中相似字形图片哈希名 + 相似度（得分越低越相似，>0.9 可信度大降）。"""
        return self._post("/api/retrieval/image", {**self._img(image), "top_k": top_k})

    def retrieve_text(self, query: str, top_k: int = 10) -> Dict:
        """文本检索 top-k。查询只能含一个主题；返回文本中 #编码# 为图片占位，
        引用须原样保留；<tag_document>…</tag_document> 为文档名。"""
        return self._post("/api/retrieval/text", {"text": query, "top_k": top_k})

    def interpretation_retrieval(self, name: str, id: str) -> Dict:
        """按著录名 + 编号检索释文。name: 合集/合补/花东/屯南（模糊匹配，如「合」）；
        id: 如 2、3反、123正。

        - `id=""` ⇒ **释文模糊检索**：按 name 找含该串的辞例。
        - 响应为对象嵌套：`data.interpretation = {name, interpretation, retrieval}`；
          精确模式释文在 `interpretation`（数组），模糊模式 `interpretation` 为 `null`
          而候选在 `retrieval`（`[{collection:"合集1", text:"…"}]`）。
          切勿对 `data.interpretation` 做 Array.isArray 判断（会把成功返回误判为无释文）。
        """
        return self._post("/api/retrieval/interpretation-text", {"name": name, "id": id})

    def rubbing_retrieval(self, image) -> Dict:
        """拓片检索返回 top2（score 越大越好，<0.8 基本不可信）。

        仅支持**拓片整图**；喂摹本单字会 500「expected string or bytes-like object」。
        """
        return self._post("/api/retrieval/rubbing-text", self._img(image))

    # -- 检测类（DetectionAPI）-----------------------------------------------
    def rubbing_interpretation(self, image) -> Dict:
        """拓片目标检测，返回 boxes [x,y,w,h] 与每个框的 code / 切图哈希名。"""
        return self._post("/api/detection/rubbing", self._img(image))

    def fasical_interpretation(self, image) -> Dict:
        """摹本目标检测，返回 boxes [x,y,w,h] 与每个框的 code / 切图哈希名。"""
        return self._post("/api/detection/fasical", self._img(image))

    # -- 生成类（GenerationAPI）----------------------------------------------
    def complete_fasical_generator(self, image) -> Dict:
        """拓片整图 -> 摹本（返回 <tag_complete_fasical>哈希名</tag_complete_fasical>）。"""
        return self._post("/api/generation/complete-fasical", self._img(image))

    def single_fasical_generator(self, image) -> Dict:
        """拓片单字 -> 摹本（返回 <tag_single_fasical>哈希名</tag_single_fasical>）。"""
        return self._post("/api/generation/single-fasical", self._img(image))

    # -- 分类（ClassificationAPI）---------------------------------------------
    def classify_image(self, image) -> Dict:
        """拓片/摹本分类。"""
        return self._post("/api/classification", self._img(image))

    # -- 本地裁剪（无 HTTP 调用，服务端 crop_images 的等价实现）------------------
    def crop_images(self, image, boxes: List[List[float]]) -> Dict[str, List[float]]:
        """按 boxes 裁剪，返回 {单字data_url: box}。"""
        return {to_data_url(crop_image(image, b)): b for b in boxes}

    # -- 结果可视化：标签 -> 图片 ---------------------------------------------
    def resolve_tag_images(self, text_or_obj, out_dir: Optional[str] = None,
                           download: bool = True) -> Dict[str, Optional[str]]:
        """把结果文本/对象里所有「图片哈希名」标签解析出来。

        download=True: 下载并落盘（默认 ./obi_images），返回 {哈希名: 本地路径或 None}
        download=False: 只列出哈希名（值为 None），供调用方自行拼 URL
        取不到的（服务端未物化，404）记为 None，不影响其余解析。
        """
        import json as _json
        text = text_or_obj if isinstance(text_or_obj, str) else _json.dumps(
            text_or_obj, ensure_ascii=False)
        names = extract_hash_names(text)
        result: Dict[str, Optional[str]] = {}
        if not download:
            return {n: None for n in names}
        out_dir = out_dir or os.path.join(os.getcwd(), "obi_images")
        os.makedirs(out_dir, exist_ok=True)
        for n in names:
            try:
                result[n] = self.save_image(n, os.path.join(out_dir, n))
            except Exception:
                result[n] = None
        return result

    def tags_to_markdown(self, text: str, out_dir: Optional[str] = None,
                         image_mode: str = "remote", base_url: Optional[str] = None) -> str:
        """把结果文本里的标签渲染成 Markdown，便于在通用前端/聊天窗口可视化。

        image_mode:
            "remote"（默认）-> ![图]({API_BASE_URL}/images/哈希名)，无需下载
            "local"         -> 先下载到 out_dir，再引用本地文件
            "none"          -> 图片标签渲染为 `` `哈希名` `` 代码文本
        文本类标签一律「去壳留值」，并做轻量美化（拓片号 / 文档名 / 字库编码）。
        """
        base = (base_url or self.base_url).rstrip("/")

        def rep(m):
            tag, val = m.group(1), m.group(2).strip()
            if tag in IMAGE_TAG_NAMES:
                if image_mode == "none":
                    return f"`{val}`"
                if image_mode == "local":
                    try:
                        p = self.save_image(val, os.path.join(
                            out_dir or os.path.join(os.getcwd(), "obi_images"), os.path.basename(val)))
                        return f"![{tag}]({p})"
                    except Exception:
                        return f"`{val}`（图片未物化，404）"
                return f"![{tag}]({image_url(val, base)})"
            if tag == "tag_font_match":
                return f"`{val}`"
            if tag == "tag_rubbing_name":
                return f"〔拓片 {val}〕"
            if tag == "tag_document":
                return f"《{val}》"
            if tag == "tag_document_real_name":
                return f"（文档内编号 {val}）"
            if tag == "tag_user_input":
                return f"[用户输入]({val})"
            return val

        return _TAG_RE.sub(rep, text or "")


# ---------------------------------------------------------------------------
# 长程任务编排：单字破译推理链路
# ---------------------------------------------------------------------------
def decipher_char(client: ObiToolClient, image) -> Dict:
    """按专家考释流程对单个待释字走一遍证据链，返回结构化证据（供 agent 继续推勘）。

    推理链路：字形初判 -> 部首分解 -> 同字判定(qpc) -> 著录普查 -> 文献字形比对。
    得到的结果按需继续喂给 compare_obc / retrieve_text / interpretation_retrieval 深入推勘。
    """
    evidence = {
        "字形识别候选（obc_recognizer）": client.obc_recognizer(image),
        "部首分解（radical_recognizer）": client.radical_recognizer(image),
        "字头同字匹配（single_char_qpc）": client.single_char_qpc(image),
        "著录形近普查（char_retrieval）": client.char_retrieval(image),
        "文献字形比对（retrieve_image）": client.retrieve_image(image),
        "图片分类（classify_image）": client.classify_image(image),
    }
    return evidence


def decipher_rubbing(client: ObiToolClient, image, kind: str = "auto") -> Dict:
    """对整片拓片/摹本走完整释读链路：分类 -> 检测 -> 逐字裁剪 -> 逐字识别候选。

    kind: "auto"（先 classify_image 判定）| "rubbing" | "fasical"
    """
    if kind == "auto":
        try:
            label = client.classify_image(image).get("data", {}).get("预测类别", "")
        except Exception:
            label = ""
        kind = "fasical" if "摹本" in label else "rubbing"
    det = (client.fasical_interpretation(image) if kind == "fasical"
           else client.rubbing_interpretation(image))
    boxes = []
    if isinstance(det, dict):
        boxes = det.get("boxes", []) or det.get("interpretation", {}).get("boxes", [])
        boxes = [b.get("box", b) if isinstance(b, dict) else b for b in boxes]
    return {
        "输入类型": kind,
        "检测结果": det,
        "逐字识别": [client.obc_recognizer(crop_image(image, b)) for b in boxes],
    }


if __name__ == "__main__":
    import sys
    client = ObiToolClient()
    print("ObiToolClient 已就绪")
    print("API_BASE_URL =", client.base_url)
    print("提示：图片入参必须是 data URL；哈希名可作 image_path 直接喂回工具。")
    if "--smoke" in sys.argv:
        p = sys.argv[sys.argv.index("--smoke") + 1]
        print("\n[smoke] classify:", client.classify_image(p).get("data"))
        print("[smoke] radical :", client.radical_recognizer(p).get("data"))
        print("[smoke] qpc     :", str(client.single_char_qpc(p).get("data"))[:300])
