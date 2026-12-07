"""Select isolated test storage before importing any application database module."""

import os

import pytest
from sqlalchemy.engine import make_url

from app.config import get_settings

settings = get_settings()
application_url = make_url(settings.database_url)
test_url = make_url(
    os.environ.get("TEST_DATABASE_URL")
    or application_url.set(database=f"{application_url.database}_pytest").render_as_string(
        hide_password=False
    )
)
if not test_url.database or not test_url.database.endswith("_pytest"):
    raise pytest.UsageError("TEST_DATABASE_URL must use a dedicated database ending in _pytest")
if test_url.database == application_url.database:
    raise pytest.UsageError("Tests must not connect to the application database")
settings.database_url = test_url.render_as_string(hide_password=False)
settings.s3_bucket = f"{settings.s3_bucket}-pytest"
