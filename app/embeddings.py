from threading import Lock

_lock = Lock()
_model = None


def embed(text: str) -> list[float]:
    global _model
    with _lock:
        if _model is None:
            from sentence_transformers import SentenceTransformer

            _model = SentenceTransformer("BAAI/bge-m3")
        return _model.encode(text).tolist()
