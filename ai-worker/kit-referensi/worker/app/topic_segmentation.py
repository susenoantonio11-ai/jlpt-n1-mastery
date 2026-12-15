from sentence_transformers import SentenceTransformer
from sklearn.metrics.pairwise import cosine_similarity
from .config import settings

_embedder = None

def get_embedder():
    global _embedder
    if _embedder is None:
        _embedder = SentenceTransformer(settings.embedding_model, device="cpu")
    return _embedder

def segment_topics(segments):
    # Heuristic semantic boundary detection. Must be evaluated on MANABI recordings.
    # Very short/noisy segments can create false boundaries; threshold is configurable.
    if len(segments) < settings.min_topic_segments:
        return [{"topic_id": 1, "label": "Topik 1",
                 "start_seconds": segments[0]["start_seconds"] if segments else 0,
                 "end_seconds": segments[-1]["end_seconds"] if segments else 0,
                 "segment_indexes": list(range(len(segments)))}] if segments else []

    texts = [s["text"] or " " for s in segments]
    vectors = get_embedder().encode(texts, normalize_embeddings=True)
    boundaries = [0]
    for i in range(1, len(texts)):
        sim = float(cosine_similarity([vectors[i-1]], [vectors[i]])[0][0])
        if sim < settings.topic_similarity_threshold and (i - boundaries[-1]) >= settings.min_topic_segments:
            boundaries.append(i)
    boundaries.append(len(segments))

    topics = []
    for topic_num, (start, end) in enumerate(zip(boundaries[:-1], boundaries[1:]), start=1):
        chunk = segments[start:end]
        joined = " ".join(s["text"] for s in chunk).strip()
        label = (joined[:72] + "…") if len(joined) > 72 else (joined or f"Topik {topic_num}")
        topics.append({
            "topic_id": topic_num,
            "label": label,
            "start_seconds": chunk[0]["start_seconds"],
            "end_seconds": chunk[-1]["end_seconds"],
            "segment_indexes": list(range(start, end)),
        })
    return topics
