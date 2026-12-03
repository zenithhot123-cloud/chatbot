from sqlalchemy import Column, DateTime, Index, Integer, Text, text
from sqlalchemy.sql import func
from database.db import Base


class Knowledge(Base):
    __tablename__ = "knowledge"
    __table_args__ = (
        Index("uq_knowledge_singleton", text("(1)"), unique=True),
    )

    knowledge_id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    knowledge_md_text = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
