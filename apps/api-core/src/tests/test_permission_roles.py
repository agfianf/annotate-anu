"""A misspelt role in a permission check must fail at start-up, not let every member in."""

import pytest

from app.dependencies.rbac import ROLE_HIERARCHY, ProjectPermission


def test_known_roles_are_accepted():
    for role in ROLE_HIERARCHY:
        assert ProjectPermission(role).required_role == role


def test_an_unknown_role_is_refused_when_the_route_is_defined():
    with pytest.raises(ValueError, match="editor"):
        ProjectPermission("editor")
