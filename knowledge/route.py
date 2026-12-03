from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from database.db import get_db
from knowledge.models import Knowledge
from knowledge.schema import KnowledgeUpsert, KnowledgeResponse
from knowledge.tool import invalidate_knowledge_cache
from security.jwt import require_admin

router = APIRouter(prefix="/knowledge", tags=["Knowledge"])
verify_admin = require_admin


@router.get("/", response_model=KnowledgeResponse, status_code=status.HTTP_200_OK)
async def get_knowledge(
    db: AsyncSession = Depends(get_db),
    admin: dict = Depends(verify_admin),
):
    """Admin-only endpoint to retrieve the active single Markdown knowledge document."""
    result = await db.execute(select(Knowledge).order_by(Knowledge.knowledge_id.desc()).limit(1))
    item = result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledge document not found")
    return item


@router.put("/", response_model=KnowledgeResponse, status_code=status.HTTP_200_OK)
async def upsert_knowledge(
    payload: KnowledgeUpsert,
    db: AsyncSession = Depends(get_db),
    admin: dict = Depends(verify_admin),
):
    """Admin-only endpoint to create or replace the single Markdown knowledge document."""
    result = await db.execute(select(Knowledge).order_by(Knowledge.knowledge_id.desc()))
    rows = result.scalars().all()

    if rows:
        item = rows[0]
        item.knowledge_md_text = payload.knowledge_md_text
        for extra in rows[1:]:
            await db.delete(extra)
    else:
        item = Knowledge(knowledge_md_text=payload.knowledge_md_text)
        db.add(item)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing_res = await db.execute(select(Knowledge).order_by(Knowledge.knowledge_id.desc()).limit(1))
        existing = existing_res.scalar_one()
        existing.knowledge_md_text = payload.knowledge_md_text
        await db.commit()
        item = existing
    await db.refresh(item)
    await invalidate_knowledge_cache()
    return item


@router.delete("/", status_code=status.HTTP_200_OK)
async def delete_knowledge(
    db: AsyncSession = Depends(get_db),
    admin: dict = Depends(verify_admin),
):
    """Admin-only endpoint to delete the single Markdown knowledge document."""
    result = await db.execute(select(Knowledge))
    rows = result.scalars().all()
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Knowledge document not found")

    for row in rows:
        await db.delete(row)
    await db.commit()
    await invalidate_knowledge_cache()
    return {"message": "Knowledge document successfully deleted"}
