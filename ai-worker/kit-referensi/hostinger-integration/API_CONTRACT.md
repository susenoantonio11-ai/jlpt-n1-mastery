# Hostinger ↔ Awan API contract

## Hostinger → Awan
`POST https://ai-worker.your-domain/v1/jobs`

Headers:
`Authorization: Bearer <WORKER_API_TOKEN>`
`Content-Type: application/json`

Body:
```json
{
  "job_id": "uuid-or-unique-id",
  "media_id": "manabi-media-id",
  "media_url": "https://allowlisted-storage-host/path?temporary-signature=...",
  "requested_language": "ja",
  "media_filename": "lesson-video.mp4"
}
```

Response 202:
```json
{
  "job_id": "uuid-or-unique-id",
  "status": "queued",
  "task_id": "celery-task-id"
}
```

## Awan → Hostinger callback
Configured once in Awan environment as `MANABI_CALLBACK_URL`.
Header:
`Authorization: Bearer <MANABI_CALLBACK_TOKEN>`

Success body:
```json
{
  "job_id": "uuid-or-unique-id",
  "media_id": "manabi-media-id",
  "status": "completed",
  "language": "ja",
  "language_probability": 0.98,
  "duration_seconds": 3600.0,
  "segments": [
    {
      "start_seconds": 0.0,
      "end_seconds": 3.2,
      "text": "今日は日本語を勉強します。",
      "avg_logprob": -0.2,
      "no_speech_prob": 0.01
    }
  ],
  "topics": [
    {
      "topic_id": 1,
      "label": "日本語の勉強について",
      "start_seconds": 0.0,
      "end_seconds": 180.0,
      "segment_indexes": [0]
    }
  ],
  "worker": {
    "model": "small",
    "compute_type": "int8",
    "task_id": "celery-task-id"
  }
}
```

Failure body:
```json
{
  "job_id": "uuid-or-unique-id",
  "media_id": "manabi-media-id",
  "status": "failed",
  "error": {
    "code": "PROCESSING_FAILED",
    "message": "Safe short error description"
  }
}
```

Hostinger must:
- authenticate callback;
- verify job_id exists and media_id matches;
- make callback idempotent;
- persist segments/topics transactionally;
- not trust arbitrary fields without validation;
- avoid storing signed media_url or secrets in logs;
- return 2xx only after persistence succeeds.
