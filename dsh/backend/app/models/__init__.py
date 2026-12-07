"""模型包。新增模型后需在此导出，供 Alembic autogenerate 发现。"""

from app.models.agent_run import AgentRun
from app.models.asset import Asset
from app.models.assistant_attachment import (
    AssistantAttachment,
    AssistantConversation,
    AssistantDispatch,
)
from app.models.edit_history import EditHistory
from app.models.edit_session import EditSession, SessionAsset
from app.models.figure_version import FigureVersion
from app.models.model_connection import ModelConnection
from app.models.tool_run import ToolRun
from app.models.user import User, UserPlan, UserStatus

__all__ = [
    "AgentRun",
    "AssistantAttachment",
    "AssistantConversation",
    "AssistantDispatch",
    "ModelConnection",
    "Asset",
    "EditHistory",
    "EditSession",
    "FigureVersion",
    "SessionAsset",
    "ToolRun",
    "User",
    "UserPlan",
    "UserStatus",
]

from app.models.workbench import UserSkill, WorkbenchPreference  # noqa: F401
