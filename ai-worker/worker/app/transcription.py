from faster_whisper import WhisperModel
from .config import settings

_model = None

def get_model():
    global _model
    if _model is None:
        _model = WhisperModel(
            settings.whisper_model,
            device=settings.whisper_device,
            compute_type=settings.whisper_compute_type,
        )
    return _model

def transcribe(audio_path: str, requested_language: str):
    model = get_model()
    language = None if requested_language == "auto" else requested_language
    segments, info = model.transcribe(
        audio_path,
        language=language,
        beam_size=settings.whisper_beam_size,
        vad_filter=True,
        condition_on_previous_text=True,
    )
    output = []
    for s in segments:
        output.append({
            "start_seconds": round(float(s.start), 3),
            "end_seconds": round(float(s.end), 3),
            "text": s.text.strip(),
            "avg_logprob": float(s.avg_logprob) if s.avg_logprob is not None else None,
            "no_speech_prob": float(s.no_speech_prob) if s.no_speech_prob is not None else None,
        })
    return {
        "language": info.language,
        "language_probability": float(info.language_probability),
        "duration_seconds": float(info.duration),
        "segments": output,
    }
