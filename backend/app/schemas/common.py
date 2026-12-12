from pydantic import BaseModel


class ErrorDetail(BaseModel):
    code: str
    message: str


class HealthOut(BaseModel):
    status: str
    database: str
    version: str
    ai_provider: str
