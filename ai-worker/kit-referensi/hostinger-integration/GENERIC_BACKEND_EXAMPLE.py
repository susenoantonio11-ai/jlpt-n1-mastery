"""
Framework-neutral pseudocode. Adapt to MANABI's actual backend.
Do not paste as-is until repository audit identifies framework and conventions.
"""

def request_transcription(user, media):
    assert user_can_access_media(user, media)
    job = create_job_record(
        media_id=media.id,
        user_id=user.id,
        status="queued",
        requested_language="auto",
    )
    signed_url = storage.create_temporary_download_url(media.storage_key, ttl_seconds=1800)
    response = http_post(
        AWAN_WORKER_URL + "/v1/jobs",
        headers={"Authorization": "Bearer " + WORKER_API_TOKEN},
        json={
            "job_id": str(job.id),
            "media_id": str(media.id),
            "media_url": signed_url,
            "requested_language": job.requested_language,
            "media_filename": media.safe_filename,
        },
        timeout=20,
    )
    response.raise_for_status()
    update_job(job.id, status="queued", worker_task_id=response.json()["task_id"])
    return job

def receive_worker_callback(request):
    require_constant_time_bearer(request, MANABI_CALLBACK_TOKEN)
    payload = validate_callback_schema(request.json)
    job = find_job(payload["job_id"])
    if job is None or str(job.media_id) != str(payload["media_id"]):
        return http_404()
    if job.status == "completed":
        return http_200()  # idempotent duplicate callback
    with database_transaction():
        if payload["status"] == "completed":
            replace_transcript_segments(job.id, payload["segments"])
            replace_topic_groups(job.id, payload["topics"])
            update_job(job.id, status="completed", language=payload["language"])
        else:
            update_job(job.id, status="failed", error_code=payload["error"]["code"])
    return http_200()
