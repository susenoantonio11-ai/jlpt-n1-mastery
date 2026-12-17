"""Kontrak JSON antara MANABI dan worker transkripsi VPS (dipakai kedua sisi).

Arah MANABI -> worker: JobDispatch. Arah worker -> MANABI: WorkerProgress, WorkerResult, WorkerFailure,
WorkerPending. Semua dibatasi ukurannya agar callback palsu atau rusak tidak bisa membebani database.
"""
import uuid
from typing import Literal

from pydantic import BaseModel, Field, model_validator

WORKER_ID = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_.:-]+$")


class JobDispatch(BaseModel):
    job_id: uuid.UUID
    attempt: int = Field(ge=1, le=10)
    run: str = Field(default="", max_length=40, pattern=r"^[0-9.]*$")
    language: Literal["auto", "id", "ja"] = "auto"
    model: Literal["small", "medium"] = "small"
    enable_topics: bool = True


class WorkerProgress(BaseModel):
    attempt: int = Field(ge=1, le=10)
    worker_id: str = WORKER_ID
    status: Literal["extracting", "transcribing", "segmenting"]
    progress: int = Field(ge=0, le=100)
    message: str = Field(default="", max_length=160)


class ProgressReply(BaseModel):
    cancel: bool = False


class ResultSegment(BaseModel):
    sequence_number: int = Field(ge=0)
    start_time: float = Field(ge=0)
    end_time: float = Field(ge=0)
    text: str = Field(max_length=4000)
    confidence: float | None = Field(default=None, ge=0, le=1)
    language: str | None = Field(default=None, max_length=8)

    @model_validator(mode="after")
    def _time_order(self):
        if self.end_time < self.start_time:
            raise ValueError("end_time lebih kecil dari start_time")
        return self


class ResultTopic(BaseModel):
    sequence_number: int = Field(ge=0)
    title: str = Field(max_length=400)
    summary: str = Field(default="", max_length=4000)
    keywords: list[str] = Field(default_factory=list, max_length=40)
    start_time: float = Field(ge=0)
    end_time: float = Field(ge=0)
    boundary_score: float | None = None
    segment_indices: list[int] = Field(max_length=20000)


class WorkerResult(BaseModel):
    attempt: int = Field(ge=1, le=10)
    worker_id: str = WORKER_ID
    segments: list[ResultSegment] = Field(max_length=20000)
    topics: list[ResultTopic] = Field(default_factory=list, max_length=2000)
    meta: dict = Field(default_factory=dict)
    metrics: dict = Field(default_factory=dict)

    @model_validator(mode="after")
    def _indices(self):
        n = len(self.segments)
        for t in self.topics:
            if any(i < 0 or i >= n for i in t.segment_indices):
                raise ValueError("segment_indices di luar jangkauan")
        return self


ErrorCode = Literal["CANCELLED", "MEDIA_TOO_LARGE", "MEDIA_TOO_LONG", "MEDIA_INVALID", "DOWNLOAD_FAILED",
                    "TIMEOUT", "PROCESSING_FAILED", "WORKER_SHUTDOWN"]

# Pesan yang ditampilkan ke user. Worker hanya mengirim kode, sehingga URL bertanda tangan atau detail
# internal tidak pernah tersimpan di database.
ERROR_MESSAGES: dict[str, str] = {
    "MEDIA_TOO_LARGE": "Ukuran file melebihi batas worker",
    "MEDIA_TOO_LONG": "Durasi media melebihi batas worker",
    "MEDIA_INVALID": "File rusak atau tidak berisi audio yang bisa dibaca",
    "DOWNLOAD_FAILED": "Worker gagal mengunduh file sumber",
    "TIMEOUT": "Pemrosesan melebihi batas waktu",
    "PROCESSING_FAILED": "Kesalahan worker saat memproses audio",
    "WORKER_SHUTDOWN": "Worker dimatikan, job dikembalikan ke antrean",
}


class WorkerFailure(BaseModel):
    attempt: int = Field(ge=1, le=10)
    worker_id: str = WORKER_ID
    code: ErrorCode
    retryable: bool = False
    metrics: dict = Field(default_factory=dict)


class WorkerPending(BaseModel):
    worker_id: str = WORKER_ID
    running: list[uuid.UUID] = Field(default_factory=list, max_length=50)


class PendingReply(BaseModel):
    jobs: list[JobDispatch]
    retry_after_seconds: int | None = None


class MediaLocation(BaseModel):
    storage_backend: str
    storage_key: str
    filename: str
    mime_type: str | None
    size_bytes: int | None
    url: str | None = None  # URL GET bertanda tangan (backend s3) untuk worker
