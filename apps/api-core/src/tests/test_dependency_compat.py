"""Data written by earlier releases must stay readable after a dependency upgrade.

Every constant below was produced by api-core at revision 968e01b with bcrypt 5.0.0, python-jose 3.5.0, cryptography 50.0.0, imagehash 4.3.2 and pillow 12.3.0, using the two throwaway secrets defined here. Do not regenerate them with the current libraries: that would make these tests prove nothing.
"""

import base64
import io

import numpy as np
import pytest
from fastapi import Request
from PIL import Image

from app.config import settings
from app.core import security
from app.main import global_exception_handler
from app.services import storage_s3
from app.services.image_quality_service import ImageQualityService

OLD_JWT_SECRET = "compat-jwt-secret-only-for-tests-0123456789"
OLD_SECRET_KEY = "compat-storage-secret-only-for-tests"
USER_ID = "11111111-2222-3333-4444-555555555555"

OLD_PASSWORD = "Old-Pass-2026! ünï " + "x" * 90
OLD_PASSWORD_HASH = "$2b$12$USvJIiqh7uxf.Njh6LuAw.SWM4rXbpUGw01U4YqEV8DeMbfjbOs.m"

OLD_ACCESS_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMTExMTExMS0yMjIyLTMzMzMtNDQ0NC01NTU1NTU"
    "1NTU1NTUiLCJleHAiOjQ5NTE2NTA2MTYsInR5cGUiOiJhY2Nlc3MifQ.AIsg5lM8C2ycwFg7iKxv0mSuHRDqJOqG"
    "ibP4kyyJOmI"
)
OLD_REFRESH_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMTExMTExMS0yMjIyLTMzMzMtNDQ0NC01NTU1NTU"
    "1NTU1NTUiLCJleHAiOjQ5NTE2NTA2MTYsInR5cGUiOiJyZWZyZXNoIiwianRpIjoiOGMxZGRmNDQ1NTAwNDkzZGE"
    "xMzdiNmZiNGQzZWIyYWEifQ.K54ShkB2yBH_Crnh4Lx-EHeTaMBnCrrLW_QvtrXxfco"
)
OLD_CROP_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI0MiIsImV4cCI6NDk1MTY1MDYxNiwidHlwZSI6InF"
    "jX2Nyb3AifQ.Vqt3D6fHBx51ExhJ3vBjefv7JEYhf2B8wXNbZgzIeAs"
)
OLD_EXPIRED_TOKEN = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ4IiwiZXhwIjoxNzk4MDUwNTU2LCJ0eXBlIjoiYWN"
    "jZXNzIn0.Z9w1aAvKApCe3ookJ7rdQZp3LCwkLuQnCbjyeXJ6P44"
)

OLD_SECRET_PLAIN = "s3-secret/with+symbols=ünï"
OLD_SECRET_ENCRYPTED = (
    "gAAAAABrLBM5Cpv0fs0lhBrFxUB8hc8cz61svOxQXCLjliOO_0ZcNf5l9E76MWN9evVA8FmmMbTR43-WheBprJJQ"
    "nGybDyeJ9MQQxS6p9XDGASxDb4MAlDQ="
)

OLD_PATTERN_PHASH = "fa02ff02ff0a1455"
OLD_JPEG_PHASH = "a90357543e1c7f54"
OLD_JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsj"
    "HBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgo"
    "KCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCABIAGADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAA"
    "AAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAk"
    "M2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKT"
    "lJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QA"
    "HwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdh"
    "cRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hp"
    "anN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk"
    "5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD56tPC2uHH/El1L/wFf/CvovwlqelWnh/S7W81KxguYLWKOWKW"
    "dFeN1QAqyk5BBBBBrN0/x74XOP8AiZ/+S8v/AMTXMT+Bde1jVbzUtOsPOsryZ7iCTzo13xuxZTgsCMgjgjNeRhsD"
    "LO0oYyPsktm9L/ecOGUszShmC9io6pvS77e9Yf4z0K+1jxbfX2k2NzfWUvl+XcW0TSxviNQcMoIOCCPqDXpfwjhg"
    "0Lw/Pa65LFpty900qw3jCF2QogDBWwcZBGfY0eEfEmkeENCtdD1u4Fvq1rvE0Plu4TcxdfmUFTwwPB/I1m+NrO/8"
    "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"
)


@pytest.fixture(autouse=True)
def old_secrets(monkeypatch):
    monkeypatch.setattr(settings, "JWT_SECRET_KEY", OLD_JWT_SECRET)
    monkeypatch.setattr(settings, "JWT_ALGORITHM", "HS256")
    monkeypatch.setattr(settings, "SECRET_KEY", OLD_SECRET_KEY)


def _pattern(width: int, height: int) -> np.ndarray:
    y, x = np.mgrid[0:height, 0:width]
    channels = [(x * 7 + y * 3) % 256, ((x // 9 + y // 7) % 2) * 220, (x * y) % 251]
    return np.dstack(channels).astype(np.uint8)


def test_old_password_hash_still_verifies():
    assert security.verify_password(OLD_PASSWORD, OLD_PASSWORD_HASH)
    assert not security.verify_password(OLD_PASSWORD + "!", OLD_PASSWORD_HASH)


def test_old_access_and_refresh_tokens_still_decode():
    access = security.decode_token(OLD_ACCESS_TOKEN)
    assert access["sub"] == USER_ID
    assert access["type"] == "access"

    refresh = security.decode_token(OLD_REFRESH_TOKEN)
    assert refresh["sub"] == USER_ID
    assert refresh["type"] == "refresh"
    assert refresh["jti"]


def test_old_crop_token_is_bound_to_its_annotation():
    assert security.verify_qc_crop_token(OLD_CROP_TOKEN, "42")
    assert not security.verify_qc_crop_token(OLD_CROP_TOKEN, "43")
    assert not security.verify_qc_crop_token(OLD_ACCESS_TOKEN, USER_ID)


def test_new_tokens_round_trip():
    token = security.create_access_token({"sub": USER_ID})
    assert security.decode_token(token)["sub"] == USER_ID


@pytest.mark.parametrize(
    "token",
    [
        OLD_EXPIRED_TOKEN,
        OLD_ACCESS_TOKEN[:-4] + ("AAAA" if not OLD_ACCESS_TOKEN.endswith("AAAA") else "BBBB"),
        "",
        "not-a-token",
        "a.b.c",
        # alg "none" with no signature must never be accepted
        "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJ4IiwidHlwZSI6ImFjY2VzcyJ9.",
    ],
    ids=["expired", "tampered", "empty", "garbage", "three-garbage-parts", "alg-none"],
)
def test_bad_tokens_decode_to_none(token):
    assert security.decode_token(token) is None


def test_old_storage_secret_still_decrypts():
    assert storage_s3.decrypt_secret(OLD_SECRET_ENCRYPTED) == OLD_SECRET_PLAIN
    assert storage_s3.decrypt_secret(storage_s3.encrypt_secret("round trip")) == "round trip"


def test_perceptual_hashes_match_stored_ones():
    pattern = Image.fromarray(_pattern(320, 240))
    photo = Image.open(io.BytesIO(OLD_JPEG)).convert("RGB")

    assert ImageQualityService.compute_perceptual_hash(pattern) == OLD_PATTERN_PHASH
    assert ImageQualityService.compute_perceptual_hash(photo) == OLD_JPEG_PHASH
    assert ImageQualityService.compute_hash_similarity(OLD_PATTERN_PHASH, OLD_PATTERN_PHASH) == 1.0
    similarity = ImageQualityService.compute_hash_similarity(OLD_PATTERN_PHASH, OLD_JPEG_PHASH)
    assert 0.0 <= similarity < 1.0
    assert isinstance(similarity, float)


async def test_unhandled_errors_announce_that_the_connection_closes():
    """uvloop 0.24 sends the 500 before uvicorn drops the socket, so without this header a client reuses it and gets a reset."""
    request = Request({"type": "http", "method": "GET", "path": "/", "headers": []})
    response = await global_exception_handler(request, RuntimeError("boom"))

    assert response.status_code == 500
    assert response.headers["connection"] == "close"
