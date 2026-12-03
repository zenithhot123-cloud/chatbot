"""enforce single knowledge row

Revision ID: c9d4e8f1a2b3
Revises: b7e91c4d2f10
Create Date: 2026-12-02 11:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "c9d4e8f1a2b3"
down_revision: Union[str, Sequence[str], None] = "b7e91c4d2f10"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Deduplicate knowledge rows if any exist and enforce at most one row via unique constant index."""
    op.execute(
        sa.text(
            "DELETE FROM knowledge "
            "WHERE knowledge_id NOT IN ("
            "  SELECT COALESCE(MAX(knowledge_id), -1) FROM knowledge"
            ")"
        )
    )
    op.execute(sa.text("CREATE UNIQUE INDEX IF NOT EXISTS uq_knowledge_singleton ON knowledge ((1))"))


def downgrade() -> None:
    """Drop singleton unique index."""
    op.execute(sa.text("DROP INDEX IF EXISTS uq_knowledge_singleton"))
