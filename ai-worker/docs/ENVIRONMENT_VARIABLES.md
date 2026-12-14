# Environment variables

| Variable | Meaning |
|---|---|
| WORKER_API_TOKEN | Bearer token Hostinger uses to submit jobs |
| MANABI_CALLBACK_URL | Fixed Hostinger callback endpoint |
| MANABI_CALLBACK_TOKEN | Separate callback authentication token |
| MEDIA_ALLOWED_HOSTS | Exact storage hostnames permitted for downloads |
| MAX_MEDIA_BYTES | Maximum accepted media bytes |
| DOWNLOAD_TIMEOUT_SECONDS | Download timeout |
| JOB_TIMEOUT_SECONDS | Upper processing limit |
| REDIS_URL | Internal Redis URL |
| WHISPER_MODEL | tiny/base/small/medium/large-v3; benchmark first |
| WHISPER_DEVICE | cpu |
| WHISPER_COMPUTE_TYPE | int8 recommended starting point on CPU |
| WHISPER_BEAM_SIZE | Decoding beam size |
| ENABLE_TOPIC_SEGMENTATION | Enable semantic topic segmentation |
| EMBEDDING_MODEL | Multilingual sentence embedding model |
| TOPIC_SIMILARITY_THRESHOLD | Semantic boundary threshold; tune on MANABI data |
| CELERY_CONCURRENCY | Start at 1 |

Do not commit `.env`. Do not reuse the same token for API and callback.
