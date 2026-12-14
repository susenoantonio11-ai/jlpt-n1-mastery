-- Reference only. Adapt to existing MANABI schema and database engine.
CREATE TABLE transcription_jobs (
    id VARCHAR(100) PRIMARY KEY,
    media_id VARCHAR(150) NOT NULL,
    user_id VARCHAR(150) NOT NULL,
    status VARCHAR(20) NOT NULL,
    requested_language VARCHAR(8) NOT NULL DEFAULT 'auto',
    detected_language VARCHAR(8),
    duration_seconds DOUBLE PRECISION,
    worker_task_id VARCHAR(150),
    error_code VARCHAR(80),
    error_message TEXT,
    created_at TIMESTAMP NOT NULL,
    started_at TIMESTAMP,
    completed_at TIMESTAMP
);

CREATE TABLE transcription_segments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    job_id VARCHAR(100) NOT NULL REFERENCES transcription_jobs(id),
    segment_index INTEGER NOT NULL,
    start_seconds DOUBLE PRECISION NOT NULL,
    end_seconds DOUBLE PRECISION NOT NULL,
    text TEXT NOT NULL,
    language VARCHAR(8),
    UNIQUE(job_id, segment_index)
);

CREATE TABLE transcription_topics (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    job_id VARCHAR(100) NOT NULL REFERENCES transcription_jobs(id),
    topic_index INTEGER NOT NULL,
    label TEXT NOT NULL,
    start_seconds DOUBLE PRECISION NOT NULL,
    end_seconds DOUBLE PRECISION NOT NULL,
    UNIQUE(job_id, topic_index)
);
