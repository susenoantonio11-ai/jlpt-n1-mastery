"""Segmentasi topik transkrip dengan semantic change-point detection (dipakai worker, butuh numpy).

Metode: TextTiling (Hearst 1997, Computational Linguistics 23(1)) dengan embedding kalimat sebagai
pengganti vektor kata, seperti pada Solbiati dkk. 2021 "Unsupervised Topic Segmentation of Meetings with
BERT Embeddings" (arXiv:2106.12978):

1. Setiap segmen transkrip diberi embedding (paraphrase-multilingual-MiniLM-L12-v2, ternormalisasi).
2. Untuk setiap celah antar segmen dihitung kemiripan kosinus antara rata-rata embedding jendela kiri dan
   jendela kanan (window = beberapa segmen), sehingga satu kalimat pendek tidak langsung memutus topik.
3. Skor kedalaman (depth) = (puncak kiri - lembah) + (puncak kanan - lembah). Celah yang merupakan lembah
   lokal dan kedalamannya melewati ambang adaptif (rata-rata + faktor x simpangan baku) menjadi batas.
   Jumlah topik tidak ditetapkan: ditentukan oleh data.
4. Durasi minimum dan maksimum hanya batas pengaman: topik terlalu pendek digabung lewat batas terlemahnya,
   topik terlalu panjang dipecah pada celah terdalam di dalamnya. Interval waktu tidak pernah dipakai
   sebagai aturan utama, dan jeda hening saja tidak membuat topik baru.

Ambang default belum dikalibrasi dengan data berlabel bahasa Indonesia/Jepang. Nilainya bisa diatur lewat
SegmentationConfig dan perlu dituning dengan rekaman nyata.
"""
from dataclasses import dataclass

import numpy as np

from app.services import transcript_text as tt


@dataclass(frozen=True)
class SegmentationConfig:
    window: int = 4                 # jumlah segmen per sisi jendela
    depth_std_factor: float = 0.5   # ambang = mean(depth) + faktor * std(depth) pada lembah lokal
    min_depth: float = 0.10         # batas bawah absolut agar noise kecil tidak jadi batas (perlu kalibrasi)
    min_topic_seconds: float = 90.0
    max_topic_seconds: float = 1200.0
    min_topic_segments: int = 3


def _normalize(e: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(e, axis=1, keepdims=True)
    n[n == 0] = 1.0
    return e / n


def gap_similarities(emb: np.ndarray, window: int) -> np.ndarray:
    """sim[g] untuk celah g = 1..n-1 (antara segmen g-1 dan g). Index 0 diisi 1.0."""
    n = len(emb)
    sims = np.ones(n, dtype=np.float64)
    csum = np.vstack([np.zeros((1, emb.shape[1])), np.cumsum(emb, axis=0)])
    for g in range(1, n):
        lo, hi = max(0, g - window), min(n, g + window)
        left = (csum[g] - csum[lo]) / (g - lo)
        right = (csum[hi] - csum[g]) / (hi - g)
        d = np.linalg.norm(left) * np.linalg.norm(right)
        sims[g] = float(left @ right / d) if d else 1.0
    return sims


def depth_scores(sims: np.ndarray) -> np.ndarray:
    n = len(sims)
    depth = np.zeros(n, dtype=np.float64)
    for g in range(1, n):
        lp = sims[g]
        i = g - 1
        while i >= 1 and sims[i] >= lp:
            lp = sims[i]
            i -= 1
        rp = sims[g]
        j = g + 1
        while j < n and sims[j] >= rp:
            rp = sims[j]
            j += 1
        depth[g] = (lp - sims[g]) + (rp - sims[g])
    return depth


def _local_minima(sims: np.ndarray) -> list[int]:
    n = len(sims)
    out = []
    for g in range(1, n):
        left = sims[g - 1] if g > 1 else np.inf
        right = sims[g + 1] if g + 1 < n else np.inf
        if sims[g] <= left and sims[g] <= right:
            out.append(g)
    return out


def find_boundaries(segments: list[dict], embeddings: np.ndarray,
                    cfg: SegmentationConfig = SegmentationConfig()) -> tuple[list[int], np.ndarray]:
    """Index segmen yang memulai topik baru (tanpa 0) dan skor kedalaman per celah."""
    n = len(segments)
    if n < 2 * cfg.min_topic_segments:
        return [], np.zeros(n)
    emb = _normalize(np.asarray(embeddings, dtype=np.float64))
    sims = gap_similarities(emb, max(1, cfg.window))
    depth = depth_scores(sims)
    minima = _local_minima(sims)
    if minima:
        d = depth[minima]
        thr = max(cfg.min_depth, float(d.mean() + cfg.depth_std_factor * d.std()))
        bounds = sorted(g for g in minima if depth[g] >= thr)
    else:
        bounds = []

    start = lambda i: segments[i]["start_time"]  # noqa: E731
    end = lambda i: segments[i]["end_time"]  # noqa: E731

    def spans(bs: list[int]) -> list[tuple[int, int]]:
        edges = [0, *bs, n]
        return [(edges[k], edges[k + 1]) for k in range(len(edges) - 1)]

    def too_short(a: int, b: int) -> bool:
        return (end(b - 1) - start(a)) < cfg.min_topic_seconds or (b - a) < cfg.min_topic_segments

    # Pengaman durasi minimum: hapus batas terlemah dari topik terpendek, ulangi
    while bounds:
        sp = spans(bounds)
        short = [k for k, (a, b) in enumerate(sp) if too_short(a, b)]
        if not short:
            break
        k = min(short, key=lambda k: end(sp[k][1] - 1) - start(sp[k][0]))
        cands = []
        if k > 0:
            cands.append(bounds[k - 1])
        if k < len(bounds):
            cands.append(bounds[k])
        bounds.remove(min(cands, key=lambda g: depth[g]))

    # Pengaman durasi maksimum: pecah topik terlalu panjang pada celah terdalam yang aman
    changed = True
    while changed:
        changed = False
        for a, b in spans(bounds):
            if end(b - 1) - start(a) <= cfg.max_topic_seconds:
                continue
            inner = [g for g in range(a + 1, b) if not too_short(a, g) and not too_short(g, b)]
            if not inner:
                continue
            g = max(inner, key=lambda g: (depth[g], -sims[g]))
            bounds = sorted([*bounds, g])
            changed = True
            break
    return bounds, depth


def segment_topics(segments: list[dict], embeddings: np.ndarray,
                   cfg: SegmentationConfig = SegmentationConfig()) -> list[dict]:
    """Kelompokkan segmen menjadi topik. segments: [{start_time, end_time, text}] urut waktu."""
    if not segments:
        return []
    emb = _normalize(np.asarray(embeddings, dtype=np.float64)) if len(segments) else None
    bounds, depth = find_boundaries(segments, emb, cfg)
    edges = [0, *bounds, len(segments)]
    groups = [list(range(edges[k], edges[k + 1])) for k in range(len(edges) - 1)]
    texts = [[segments[i]["text"] for i in g] for g in groups]
    centrality = []
    for g in groups:
        c = emb[g].mean(axis=0)
        c = c / (np.linalg.norm(c) or 1.0)
        centrality.append([float(emb[i] @ c) for i in g])
    described = tt.describe_topics(texts, centrality)
    topics = []
    for k, g in enumerate(groups):
        topics.append({
            "sequence_number": k,
            "segment_indices": g,
            "start_time": segments[g[0]]["start_time"],
            "end_time": segments[g[-1]]["end_time"],
            "boundary_score": float(depth[g[0]]) if k > 0 else None,
            **described[k],
        })
    return topics
