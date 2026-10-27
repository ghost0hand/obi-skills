# -*- coding: utf-8 -*-
"""obi-data-api 客户端（技能包只需带这个文件 + 服务地址）

    from client import ObiDataClient
    c = ObiDataClient()          # 需先设 OBI_DATA_API / OBI_API_KEY（或显式传参）
    # c = ObiDataClient("http://127.0.0.1:8791")        # 局域网直连
    # c = ObiDataClient(api_key="...")                     # 覆盖密钥
    c.health()
    c.investigate("glyph.png")                         # 一条链：形近→今字→构件→KG
    c.vec_search("glyph.png", k=10, pool="plate:合28209")
    c.comp_char("U60119"); c.comp_component("U500AE")
    c.kg_char("U60119"); c.kg_slots("U60119"); c.kg_plate("合28209")
    c.save(c.comp_render(["U50001","U500AE","U500AE"]), "comps.png")
"""
from __future__ import annotations

import base64
import json
import os

import requests

# 服务地址与密钥：由服务部署方提供；本文件不内置真实地址或密钥，下方默认值只是占位。
# 配置方式：环境变量 OBI_DATA_API / OBI_API_KEY，或显式传参 ObiDataClient(url, api_key=...)。
DEFAULT_BASE = os.environ.get("OBI_DATA_API", "http://127.0.0.1:8791")
DEFAULT_API_KEY = os.environ.get("OBI_API_KEY", "")


def _b64(image) -> str:
    if isinstance(image, (bytes, bytearray)):
        return base64.b64encode(bytes(image)).decode()
    if isinstance(image, str) and os.path.exists(image):
        with open(image, "rb") as f:
            return base64.b64encode(f.read()).decode()
    if isinstance(image, str):          # 已是 base64 / data URL
        return image.split(",", 1)[-1] if image.startswith("data:") else image
    raise ValueError("无法识别的图片输入")


class ObiDataClient:
    def __init__(self, base_url: str = DEFAULT_BASE, timeout: int = 300, api_key: str | None = None):
        self.base = base_url.rstrip("/")
        self.timeout = timeout
        # 密钥来自环境变量 / 显式传参；两者都没有时不发密钥头（服务端会回 401）。
        # 若要强制不带密钥（验证 401 行为），显式传 api_key=""。
        self.api_key = api_key if api_key is not None else DEFAULT_API_KEY
        self.s = requests.Session()
        if self.api_key:
            self.s.headers["X-API-Key"] = self.api_key

    def _get(self, path, **params):
        r = self.s.get(self.base + path, params=params, timeout=self.timeout)
        r.raise_for_status()
        return r.json()

    def _post(self, path, body):
        r = self.s.post(self.base + path, json=body, timeout=self.timeout)
        r.raise_for_status()
        return r.json()

    # ---- 总览
    def health(self):
        return self._get("/health")

    # ---- 1. 字形向量检索（OBIMD 220,473 × 512）
    def vec_info(self):
        return self._get("/vec/info")

    def vec_search(self, image=None, key=None, k=10, pool="all"):
        body = {"k": k, "pool": pool}
        if key:
            body["key"] = key
        if image is not None:
            body["image_base64"] = _b64(image)
        return self._post("/vec/search", body)

    def investigate(self, image=None, key=None, k=12, pool="all", top_chars=3):
        """一条链：形近候选 → 今字候选 → 构件分解 → 知识图谱实体/字位证据"""
        body = {"k": k, "pool": pool, "top_chars": top_chars}
        if key:
            body["key"] = key
        if image is not None:
            body["image_base64"] = _b64(image)
        return self._post("/investigate", body)

    # ---- 2. 构件 / 部首（字形库母表 + bsk.ttf）
    def comp_stats(self):
        return self._get("/comp/stats")

    def comp_char(self, code):
        return self._get("/comp/char", code=code)

    def comp_component(self, code, limit=50):
        return self._get("/comp/component", code=code, limit=limit)

    def comp_search(self, text, limit=30):
        return self._get("/comp/search", q=text, limit=limit)

    def comp_render(self, codes, cell=120, labels=True):
        if isinstance(codes, str):
            codes = [c for c in codes.split(",") if c.strip()]
        r = self.s.get(self.base + "/comp/render",
                       params={"codes": ",".join(codes), "cell": cell, "labels": int(bool(labels))},
                       timeout=self.timeout)
        r.raise_for_status()
        return r.content

    # ---- 3. 知识图谱
    def kg_char(self, key):
        return self._get("/kg/char", key=key)

    def kg_slots(self, key, limit=50):
        return self._get("/kg/slots", key=key, limit=limit)

    def kg_plate(self, key):
        return self._get("/kg/plate", key=key)

    def kg_reading(self, char, limit=30):
        return self._get("/kg/reading", char=char, limit=limit)

    def kg_unread(self, limit=40, with_evidence=True):
        return self._get("/kg/unread", limit=limit, with_evidence=int(bool(with_evidence)))

    def kg_sql(self, sql, limit=50):
        return self._get("/kg/sql", sql=sql, limit=limit)

    def kg_image(self, character_id):
        r = self.s.get(self.base + "/kg/entity_image", params={"character_id": character_id}, timeout=self.timeout)
        r.raise_for_status()
        return r.content

    # ---- 4. 释文数据库（145,780 句 / 779,446 字 / 义类关键词 + AI 翻译分析 + 词性字义）
    def txt_health(self):
        return self._get("/txt/health")

    def txt_stats(self):
        return self._get("/txt/stats")

    def txt_schema(self):
        return self._get("/txt/schema")

    def txt_fragment(self, fragment_id, limit=50):
        """某片全部释文句（含 AI 翻译/分析）+ 逐字词性与字义"""
        return self._get("/txt/fragment", fragment_id=fragment_id, limit=limit)

    def txt_char(self, char, limit=20):
        """某字用法概览：次数/涉片/词性分布/字义/例句"""
        return self._get("/txt/char", char=char, limit=limit)

    def txt_search(self, q, field="transcription", group_type="", limit=30):
        """field: transcription | keywords | char | meaning | fragment_id"""
        return self._get("/txt/search", q=q, field=field, group_type=group_type, limit=limit)

    def txt_keywords(self, limit=60):
        return self._get("/txt/keywords", limit=limit)

    def txt_sql(self, sql, limit=100):
        return self._get("/txt/sql", sql=sql, limit=limit)

    # ---- 通用
    def get_image(self, path_or_url):
        u = path_or_url if path_or_url.startswith("http") else self.base + path_or_url
        r = self.s.get(u, timeout=self.timeout)
        r.raise_for_status()
        return r.content

    @staticmethod
    def save(data: bytes, path: str) -> str:
        with open(path, "wb") as f:
            f.write(data)
        return path


if __name__ == "__main__":
    import sys
    c = ObiDataClient(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_BASE)
    print(json.dumps(c.health(), ensure_ascii=False, indent=1))
