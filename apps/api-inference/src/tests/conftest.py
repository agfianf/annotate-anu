import pytest

from app.config import settings


@pytest.fixture(autouse=True)
def no_sign_in(monkeypatch):
    """What the routes do is tested without api-core. test_sign_in.py turns the check on."""
    monkeypatch.setattr(settings, "CORE_API_URL", "")
