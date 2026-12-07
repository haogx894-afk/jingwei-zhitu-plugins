"""Per-account encrypted model connections and immutable run bindings."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql as pg

revision = "gis0008"
down_revision = "science0007"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "model_connections",
        sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "user_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("provider", sa.String(24), nullable=False),
        sa.Column("base_url", sa.String(1000), nullable=False),
        sa.Column("model", sa.String(160), nullable=False),
        sa.Column("key_ciphertext", sa.Text(), nullable=False),
    )
    op.create_index("ix_model_connections_user_id", "model_connections", ["user_id"])
    op.add_column(
        "users",
        sa.Column("native_model_mode", sa.String(16), nullable=False, server_default="platform"),
    )
    op.add_column(
        "users", sa.Column("native_model_profile_id", pg.UUID(as_uuid=True), nullable=True)
    )
    op.add_column("agent_runs", sa.Column("model_binding", pg.JSONB(), nullable=True))


def downgrade():
    op.drop_column("agent_runs", "model_binding")
    op.drop_column("users", "native_model_profile_id")
    op.drop_column("users", "native_model_mode")
    op.drop_table("model_connections")
