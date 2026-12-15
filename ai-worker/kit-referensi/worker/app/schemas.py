from pydantic import BaseModel, Field
from typing import Literal, Optional

class JobRequest(BaseModel):
    job_id: str = Field(min_length=8, max_length=100)
    media_id: str = Field(min_length=1, max_length=150)
    media_url: str
    requested_language: Literal["id", "ja", "auto"] = "auto"
    media_filename: Optional[str] = None

class JobAccepted(BaseModel):
    job_id: str
    status: str
    task_id: str
