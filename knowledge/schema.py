from datetime import datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


MAX_KNOWLEDGE_MD_CHARS = 300_000


class KnowledgeUpsert(BaseModel):
    knowledge_md_text: str = Field(
        ...,
        min_length=1,
        max_length=MAX_KNOWLEDGE_MD_CHARS,
        description="Markdown text content of the single knowledge document",
    )

    @field_validator("knowledge_md_text")
    @classmethod
    def must_not_be_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("knowledge_md_text cannot be empty or whitespace only")
        return value


class KnowledgeResponse(BaseModel):
    knowledge_id: int
    knowledge_md_text: str
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)
