"""singleton single md knowledge

Revision ID: b7e91c4d2f10
Revises: aab3a50624a6
Create Date: 2026-12-01 12:12:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "b7e91c4d2f10"
down_revision: Union[str, Sequence[str], None] = "aab3a50624a6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Keep only the newest knowledge row and drop the legacy tag description column."""
    op.execute(
        sa.text(
            "DELETE FROM knowledge "
            "WHERE knowledge_id NOT IN ("
            "  SELECT COALESCE(MAX(knowledge_id), -1) FROM knowledge"
            ")"
        )
    )
    op.drop_column("knowledge", "knowledge_description")


def downgrade() -> None:
    """Restore knowledge_description column."""
    op.add_column(
        "knowledge",
        sa.Column(
            "knowledge_description",
            sa.String(length=255),
            server_default="Human written tag",
            nullable=False,
        ),
    )
