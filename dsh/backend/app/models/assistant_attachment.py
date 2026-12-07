"""Workspace-owned conversations, immutable file references and browser dispatches."""

import uuid
from datetime import datetime

from sqlalchemy import ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import TIMESTAMPTZ, UUIDBase


class AssistantConversation(UUIDBase):
    __tablename__ = "assistant_conversations"
    __table_args__ = (UniqueConstraint("workspace_id", "client_id"),)
    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("edit_sessions.id", ondelete="CASCADE"), index=True
    )
    client_id: Mapped[str] = mapped_column(String(160))
    title: Mapped[str] = mapped_column(String(120), default="新对话")


class AssistantAttachment(UUIDBase):
    __tablename__ = "assistant_attachments"
    __table_args__ = (UniqueConstraint("conversation_id", "client_file_id"),)
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assistant_conversations.id", ondelete="CASCADE"), index=True
    )
    asset_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("assets.id", ondelete="CASCADE"))
    client_file_id: Mapped[str] = mapped_column(String(160))
    stage: Mapped[str] = mapped_column(String(24), default="queued", index=True)
    revision: Mapped[int] = mapped_column(default=1)
    # All provider IDs/bindings are private, never serialized wholesale.
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
    committed: Mapped[bool] = mapped_column(default=False)
    detached: Mapped[bool] = mapped_column(default=False)
    lease_until: Mapped[datetime | None] = mapped_column(TIMESTAMPTZ, default=None)
    updated_at: Mapped[datetime] = mapped_column(
        TIMESTAMPTZ, server_default=func.now(), onupdate=func.now()
    )
    __mapper_args__ = {"eager_defaults": True}


class AssistantDispatch(UUIDBase):
    __tablename__ = "assistant_dispatches"
    __table_args__ = (UniqueConstraint("conversation_id", "client_message_id"),)
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assistant_conversations.id", ondelete="CASCADE"), index=True
    )
    client_message_id: Mapped[str] = mapped_column(String(160))
    data: Mapped[dict] = mapped_column(JSONB, default=dict)
