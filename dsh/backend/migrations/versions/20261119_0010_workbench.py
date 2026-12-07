"""Account preferences and immutable personal Skill revisions."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg
from alembic import op

revision = "gis0010"
down_revision = "gis0009"
branch_labels = None
depends_on = None


def upgrade():
    for name, columns in [
        (
            "workbench_preferences",
            [sa.Column("data", pg.JSONB, nullable=False), sa.UniqueConstraint("user_id")],
        ),
        (
            "user_skills",
            [
                sa.Column("name", sa.String(64), nullable=False),
                sa.Column("revisions", pg.JSONB, nullable=False),
                sa.UniqueConstraint("user_id", "name"),
            ],
        ),
    ]:
        op.create_table(
            name,
            sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
            sa.Column(
                "created_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
            sa.Column(
                "user_id",
                pg.UUID(as_uuid=True),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=False,
            ),
            *columns,
        )
        op.create_index("ix_" + name + "_user_id", name, ["user_id"])


def downgrade():
    op.drop_table("user_skills")
    op.drop_table("workbench_preferences")
