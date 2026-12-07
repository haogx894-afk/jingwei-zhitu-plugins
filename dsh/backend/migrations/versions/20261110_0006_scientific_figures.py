"""Scientific datasets and immutable figure versions."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg
from alembic import op

revision = "science0006"
down_revision = "a1b2c3d4e5f6"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("assets", sa.Column("details", pg.JSONB(), server_default="{}", nullable=False))
    op.add_column("tool_runs", sa.Column("request_key", sa.String(80), nullable=True))
    op.create_unique_constraint("uq_tool_request", "tool_runs", ["session_id", "request_key"])
    op.create_table(
        "figure_versions",
        sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "session_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("edit_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("document", pg.JSONB(), nullable=False),
        sa.Column(
            "asset_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("assets.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("parent_id", pg.UUID(as_uuid=True), nullable=True),
    )
    op.create_index("ix_figure_versions_session_id", "figure_versions", ["session_id"])


def downgrade():
    op.drop_table("figure_versions")
    op.drop_constraint("uq_tool_request", "tool_runs", type_="unique")
    op.drop_column("tool_runs", "request_key")
    op.drop_column("assets", "details")
