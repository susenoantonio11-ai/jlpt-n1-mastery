# Test plan

## Functional
- [ ] Health endpoint.
- [ ] Unauthorized job request ditolak.
- [ ] Job valid masuk queue.
- [ ] Bahasa `id`, `ja`, `auto`.
- [ ] Video MP4 dan audio MP3/WAV.
- [ ] Timestamp start/end valid dan berurutan.
- [ ] Callback Hostinger berhasil.
- [ ] Duplicate job_id tidak membuat hasil ganda.

## Language quality
- [ ] Indonesian clean speech.
- [ ] Japanese clean speech.
- [ ] Mixed Indonesian/Japanese if expected.
- [ ] Background noise / multiple speakers.
- [ ] Compare transcript against human reference.
- [ ] WER for Indonesian; CER for Japanese.
- [ ] Manual timestamp review.

## Long media
Test 5, 15, 30, 60, 120 minutes one at a time. Record:
- media duration and bytes;
- model/compute type;
- wall-clock processing time;
- peak RAM;
- CPU utilization;
- temp disk peak;
- language and quality notes.

Do not raise Celery concurrency until memory and CPU tests show headroom.

## Failure and recovery
- [ ] Expired media URL.
- [ ] Disallowed media hostname.
- [ ] Oversized file.
- [ ] Corrupt media.
- [ ] Worker restart while queued.
- [ ] Callback timeout/retry.
- [ ] Disk near full.
- [ ] Redis unavailable.
