"""Workspace conversations, durable attachment queue and native dispatches."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql as pg

revision = "gis0009"
down_revision = "gis0008"
branch_labels = None
depends_on = None


def base():
    return [
        sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def upgrade():
    op.create_table(
        "assistant_conversations",
        *base(),
        sa.Column(
            "workspace_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("edit_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("client_id", sa.String(160), nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.UniqueConstraint("workspace_id", "client_id"),
    )
    op.create_index(
        "ix_assistant_conversations_workspace_id", "assistant_conversations", ["workspace_id"]
    )
    op.create_table(
        "assistant_attachments",
        *base(),
        sa.Column(
            "conversation_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("assistant_conversations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "asset_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("assets.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("client_file_id", sa.String(160), nullable=False),
        sa.Column("stage", sa.String(24), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("data", pg.JSONB(), nullable=False),
        sa.Column("committed", sa.Boolean(), nullable=False),
        sa.Column("detached", sa.Boolean(), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True)),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("conversation_id", "client_file_id"),
    )
    op.create_index(
        "ix_assistant_attachments_conversation_id", "assistant_attachments", ["conversation_id"]
    )
    op.create_index("ix_assistant_attachments_stage", "assistant_attachments", ["stage"])
    op.create_table(
        "assistant_dispatches",
        *base(),
        sa.Column(
            "conversation_id",
            pg.UUID(as_uuid=True),
            sa.ForeignKey("assistant_conversations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("client_message_id", sa.String(160), nullable=False),
        sa.Column("data", pg.JSONB(), nullable=False),
        sa.UniqueConstraint("conversation_id", "client_message_id"),
    )
    op.create_index(
        "ix_assistant_dispatches_conversation_id", "assistant_dispatches", ["conversation_id"]
    )


def downgrade():
    op.drop_table("assistant_dispatches")
    op.drop_table("assistant_attachments")
    op.drop_table("assistant_conversations")
