from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT_DIR / ".env", env_file_encoding="utf-8", extra="ignore"
    )

    app_env: str = "development"
    api_port: int = 7302

    database_url: str = "postgresql+asyncpg://retouch:retouch_dev@localhost:7311/retouch"

    s3_endpoint: str = "http://localhost:7313"
    # 浏览器打开签名 URL 的地址；空则与 s3_endpoint 相同
    s3_public_endpoint: str = ""
    s3_access_key: str = "retouch"
    s3_secret_key: str = "retouch_dev"
    s3_bucket: str = "retouch"
    # 签名 URL 有效期，秒
    s3_url_ttl: int = 900

    # HS256 要求密钥不短于 32 字节
    jwt_secret: str = "dev-only-secret-please-change-in-production"
    jwt_ttl_hours: int = 24
    # 直连 HTTP 的公网 IP 部署需要关闭 Secure Cookie；启用 HTTPS 后应设为 true。
    session_cookie_secure: bool | None = None

    # 生产环境建议保持开启；开发测试可显式关闭
    require_registration_approval: bool = True
    admin_username: str = "admin"
    admin_password: str = ""
    free_agent_input_limit: int = 2
    free_agent_output_limit: int = 2
    vip_agent_input_limit: int = 100
    vip_agent_output_limit: int = 100
    svip_agent_input_limit: int = 500
    svip_agent_output_limit: int = 500

    # Compatibility fallback for existing platform chat-model credentials.
    dashscope_api_key: str = ""
    # 业务空间专属域名为 https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com
    dashscope_base_url: str = "https://dashscope.aliyuncs.com"
    planner_model: str = "qwen-plus"
    planner_api_key: str = ""
    planner_base_url: str = ""
    assistant_worker_enabled: bool = True
    planner_timeout: float = 90
    # Dedicated Fernet key; never reuse JWT secrets or include in projects.
    model_credential_key: str = ""

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def cookie_secure(self) -> bool:
        if self.session_cookie_secure is not None:
            return self.session_cookie_secure
        return self.is_production

    @property
    def frontend_dist(self) -> Path:
        return ROOT_DIR / "frontend" / "dist"


@lru_cache
def get_settings() -> Settings:
    return Settings()
