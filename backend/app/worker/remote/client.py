"""Klien HTTPS worker -> MANABI: unduh media, laporan progress, hasil, gagal, dan daftar job tertunda.

Keamanan:
- Alamat MANABI tetap dari konfigurasi (MANABI_BASE_URL), tidak pernah dari isi job.
- Unduhan mengikuti redirect secara manual. Token worker hanya dikirim ke host MANABI. Redirect ke host
  lain wajib HTTPS, berakhiran host Blob yang diizinkan, dan beralamat IP publik (mencegah SSRF).
- Pesan log tidak memuat URL bertanda tangan maupun isi transkrip.
"""
import ipaddress
import logging
import socket
import time
import uuid
from pathlib import Path
from urllib.parse import urljoin, urlparse

import httpx

from app.worker.remote.settings import RemoteSettings

log = logging.getLogger("manabi.worker.client")


class StaleJob(Exception):
    """MANABI menolak callback (409): percobaan ini sudah tidak berlaku. Worker berhenti tanpa lapor."""


class CallbackError(Exception):
    pass


class DownloadError(Exception):
    def __init__(self, message: str, code: str = "DOWNLOAD_FAILED", retryable: bool = True):
        super().__init__(message)
        self.code, self.retryable = code, retryable


def _public_host(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast \
                or ip.is_unspecified:
            return False
    return True


class ManabiClient:
    def __init__(self, cfg: RemoteSettings, http: httpx.Client | None = None):
        self.cfg = cfg
        self.base = cfg.manabi_base_url.rstrip("/")
        self.base_host = urlparse(self.base).hostname
        self.http = http or httpx.Client(timeout=httpx.Timeout(30.0, connect=15.0), follow_redirects=False,
                                         headers={"User-Agent": "manabi-ai-worker/1"})

    # ------------------------------------------------------------------ callback
    def _auth(self) -> dict[str, str]:
        h = {"Authorization": f"Bearer {self.cfg.manabi_callback_token.get_secret_value()}"}
        if proxy := self.cfg.manabi_proxy_secret.get_secret_value():
            h["x-proxy-secret"] = proxy
        return h

    def _post(self, path: str, body: dict, attempts: int, prefix: str = "/api/v1/internal/transcriptions") -> dict:
        url = f"{self.base}{prefix}{path}"
        delay = 2.0
        for i in range(1, attempts + 1):
            try:
                r = self.http.post(url, json=body, headers=self._auth())
            except httpx.HTTPError as e:
                err = f"{type(e).__name__}"
            else:
                if r.status_code == 409:
                    raise StaleJob(path)
                if r.status_code < 300:
                    return r.json() if r.content else {}
                if r.status_code not in (429, 500, 502, 503, 504):
                    raise CallbackError(f"MANABI menolak {path}: HTTP {r.status_code}")
                err = f"HTTP {r.status_code}"
            if i < attempts:
                log.warning("Callback %s gagal (%s), coba lagi %d dtk", path, err, int(delay))
                time.sleep(delay)
                delay = min(delay * 2, 60.0)
        raise CallbackError(f"Callback {path} gagal setelah {attempts} percobaan ({err})")

    def progress(self, job_id: str, attempt: int, status: str, pct: int, message: str) -> bool:
        """Kirim progress. Mengembalikan True bila user meminta batal."""
        r = self._post(f"/{job_id}/progress", {"attempt": attempt, "worker_id": self.cfg.worker_id,
                                               "status": status, "progress": pct, "message": message[:160]}, 3)
        return bool(r.get("cancel"))

    def result(self, job_id: str, attempt: int, segments: list[dict], topics: list[dict], meta: dict,
               metrics: dict) -> dict:
        return self._post(f"/{job_id}/result", {"attempt": attempt, "worker_id": self.cfg.worker_id,
                                                "segments": segments, "topics": topics, "meta": meta,
                                                "metrics": metrics}, self.cfg.callback_attempts)

    def failed(self, job_id: str, attempt: int, code: str, retryable: bool, metrics: dict | None = None) -> dict:
        return self._post(f"/{job_id}/failed", {"attempt": attempt, "worker_id": self.cfg.worker_id, "code": code,
                                                "retryable": retryable, "metrics": metrics or {}},
                          self.cfg.callback_attempts)

    def pending(self, running: list[str]) -> tuple[list[dict], int | None]:
        r = self._post("/pending", {"worker_id": self.cfg.worker_id, "running": running}, 3)
        return r.get("jobs", []), r.get("retry_after_seconds")

    # ------------------------------------------------------------------ OCR dokumen
    DOCS = "/api/v1/internal/documents"

    def doc_start(self, job_id: str, run: int) -> dict:
        uuid.UUID(job_id)
        return self._post(f"/{job_id}/start", {"run": run, "worker_id": self.cfg.worker_id}, 5, self.DOCS)

    def doc_page(self, job_id: str, run: int, index: int, text: str, confidence: float | None, engine: str | None,
                 error: str | None = None, detail: dict | None = None, status: str | None = None) -> bool:
        """Kirim hasil OCR satu halaman. Mengembalikan True bila job dibatalkan admin.
        detail = provenance pipeline hybrid (baris+bbox, konflik cross-check, garis bawah, preprocessing)."""
        body = {"run": run, "worker_id": self.cfg.worker_id, "index": index, "text": text,
                "confidence": confidence, "engine": engine, "error": error}
        if detail is not None:
            body["detail"] = detail
        if status:
            body["status"] = status
        r = self._post(f"/{job_id}/page", body, self.cfg.callback_attempts, self.DOCS)
        return bool(r.get("cancel"))

    def doc_failed(self, job_id: str, run: int, message: str, fatal: bool) -> None:
        self._post(f"/{job_id}/failed", {"run": run, "worker_id": self.cfg.worker_id, "message": message[:500],
                                         "fatal": fatal}, self.cfg.callback_attempts, self.DOCS)

    def download_url(self, url: str, dst: Path) -> Path:
        """Unduh file dokumen dari URL yang diberikan MANABI (URL S3 bertanda tangan, atau path MANABI untuk dev).
        Host di luar MANABI wajib lolos allowlist + cek IP publik seperti unduhan media."""
        url = urljoin(self.base + "/", url)
        with_auth = self._check_redirect(url)
        timeout = (15.0, 120.0, 60.0, 60.0)  # connect, read, write, pool
        start = time.monotonic()
        headers = self._auth() if with_auth else {}
        with self.http.stream("GET", url, headers=headers, timeout=timeout) as r:
            if r.status_code in (404, 410):
                raise DownloadError(f"File sumber tidak tersedia (HTTP {r.status_code})", retryable=False)
            if r.status_code >= 300:
                raise DownloadError(f"Unduhan gagal (HTTP {r.status_code})")
            total = 0
            with open(dst, "wb") as f:
                for chunk in r.iter_bytes(1024 * 1024):
                    total += len(chunk)
                    if total > self.cfg.max_media_bytes:
                        raise DownloadError("Ukuran file melebihi batas", "MEDIA_TOO_LARGE", retryable=False)
                    if time.monotonic() - start > self.cfg.download_timeout_seconds:
                        raise DownloadError("Unduhan melebihi batas waktu")
                    f.write(chunk)
        if total == 0:
            raise DownloadError("File sumber kosong", "MEDIA_INVALID", retryable=False)
        return dst

    # ------------------------------------------------------------------ media
    def _check_redirect(self, url: str) -> bool:
        """True bila host = MANABI (boleh membawa token). Melempar DownloadError bila tujuan tidak diizinkan."""
        p = urlparse(url)
        host = (p.hostname or "").lower().rstrip(".")
        if host == self.base_host:
            return True
        if p.scheme != "https" and not self.cfg.allow_insecure_http:
            raise DownloadError("Redirect unduhan bukan HTTPS", retryable=False)
        if not any(host.endswith(s) if s.startswith(".") else host == s for s in self.cfg.allowed_suffixes):
            raise DownloadError("Host unduhan tidak diizinkan", retryable=False)
        if not self.cfg.allow_insecure_http and not _public_host(host):
            raise DownloadError("Host unduhan tidak beralamat publik", retryable=False)
        return False

    def download(self, job_id: str, dst: Path) -> Path:
        uuid.UUID(job_id)  # validasi bentuk id sebelum dipakai di URL
        url, with_auth = f"{self.base}/api/worker-media?job={job_id}", True
        timeout = httpx.Timeout(60.0, connect=15.0, read=120.0)
        start = time.monotonic()
        for _hop in range(4):
            headers = self._auth() if with_auth else {}
            with self.http.stream("GET", url, headers=headers, timeout=timeout) as r:
                if r.status_code in (301, 302, 303, 307, 308):
                    url = urljoin(url, r.headers.get("location", ""))
                    with_auth = self._check_redirect(url)
                    continue
                if r.status_code == 409:
                    raise StaleJob("media")
                if r.status_code in (404, 410):
                    raise DownloadError(f"File sumber tidak tersedia (HTTP {r.status_code})", retryable=False)
                if r.status_code >= 300:
                    raise DownloadError(f"Unduhan gagal (HTTP {r.status_code})")
                length = int(r.headers.get("content-length") or 0)
                if length > self.cfg.max_media_bytes:
                    raise DownloadError("Ukuran file melebihi batas", "MEDIA_TOO_LARGE", retryable=False)
                total = 0
                with open(dst, "wb") as f:
                    for chunk in r.iter_bytes(1024 * 1024):
                        total += len(chunk)
                        if total > self.cfg.max_media_bytes:
                            raise DownloadError("Ukuran file melebihi batas", "MEDIA_TOO_LARGE", retryable=False)
                        if time.monotonic() - start > self.cfg.download_timeout_seconds:
                            raise DownloadError("Unduhan melebihi batas waktu")
                        f.write(chunk)
                if total == 0:
                    raise DownloadError("File sumber kosong", "MEDIA_INVALID", retryable=False)
                return dst
        raise DownloadError("Terlalu banyak redirect")
