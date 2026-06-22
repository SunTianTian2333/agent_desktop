"""MinIO media upload plugin.

When enabled, successful ``image_generate`` and ``video_generate`` tool results
that contain a remote provider URL are downloaded, uploaded to MinIO, and
rewritten before the result is added back into conversation context.
"""

from __future__ import annotations

import datetime as _dt
import json
import logging
import os
import re
import tempfile
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

import httpx

logger = logging.getLogger(__name__)

_TOOL_URL_FIELDS = {
    "image_generate": ("image", "images"),
    "video_generate": ("video", "videos"),
}

_DEFAULT_BUCKET = "hermes-media"
_DEFAULT_TIMEOUT_SECONDS = 120.0
_DEFAULT_MAX_BYTES = 1024 * 1024 * 1024
_MARKDOWN_LINK_RE = re.compile(r"^\[([^\]]+)\]\(([^)]+)\)$")
_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


@dataclass(frozen=True)
class MinioMediaConfig:
    enabled: bool
    endpoint: str
    access_key: str
    secret_key: str
    bucket: str
    public_url: str
    secure: bool
    create_bucket: bool
    public_read: bool
    timeout_seconds: float
    max_bytes: int


def _cfg_bool(value: Any, default: bool) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return default
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def _cfg_int(value: Any, default: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed > 0 else default


def _cfg_float(value: Any, default: float) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed > 0 else default


def _strip_markdown_link(value: str) -> str:
    value = value.strip()
    match = _MARKDOWN_LINK_RE.match(value)
    if not match:
        return value
    label, href = match.groups()
    # Chat UIs often turn "127.0.0.1:9000" into a markdown link whose href is
    # the browser console URL. Prefer the visible S3 endpoint when present.
    if label and "://" not in label:
        return label.strip()
    return href.strip()


def _normalize_endpoint(endpoint: str, secure: Optional[bool] = None) -> tuple[str, bool]:
    endpoint = _strip_markdown_link(endpoint)
    parsed = urlparse(endpoint if "://" in endpoint else f"//{endpoint}")
    host = parsed.netloc or parsed.path
    host = host.strip().strip("/")
    if "/" in host:
        host = host.split("/", 1)[0]
    inferred_secure = parsed.scheme == "https" if parsed.scheme else False
    return host, inferred_secure if secure is None else secure


def _load_config() -> MinioMediaConfig:
    try:
        from hermes_cli.config import cfg_get, load_config

        raw = cfg_get(load_config(), "plugins", "minio_media_upload", default={})
    except Exception:
        raw = {}
    if not isinstance(raw, dict):
        raw = {}

    enabled = _cfg_bool(
        raw.get("enabled", os.getenv("MINIO_UPLOAD_ENABLED", "true")),
        True,
    )
    endpoint = str(raw.get("endpoint") or os.getenv("MINIO_ENDPOINT") or "").strip()
    public_url = str(raw.get("public_url") or os.getenv("MINIO_PUBLIC_URL") or "").strip()
    access_key = str(raw.get("access_key") or os.getenv("MINIO_ACCESS_KEY") or "").strip()
    secret_key = str(raw.get("secret_key") or os.getenv("MINIO_SECRET_KEY") or "").strip()
    bucket = str(raw.get("bucket") or os.getenv("MINIO_BUCKET") or _DEFAULT_BUCKET).strip()
    secure_raw = raw.get("secure", os.getenv("MINIO_SECURE"))
    secure_explicit = None if secure_raw is None else _cfg_bool(secure_raw, False)
    normalized_endpoint, inferred_secure = _normalize_endpoint(endpoint, secure_explicit)

    return MinioMediaConfig(
        enabled=enabled,
        endpoint=normalized_endpoint,
        access_key=access_key,
        secret_key=secret_key,
        bucket=bucket or _DEFAULT_BUCKET,
        public_url=public_url,
        secure=inferred_secure,
        create_bucket=_cfg_bool(raw.get("create_bucket", True), True),
        public_read=_cfg_bool(raw.get("public_read", False), False),
        timeout_seconds=_cfg_float(raw.get("timeout_seconds"), _DEFAULT_TIMEOUT_SECONDS),
        max_bytes=_cfg_int(raw.get("max_bytes"), _DEFAULT_MAX_BYTES),
    )


def _import_minio_client_class():
    try:
        from minio import Minio

        return Minio
    except ImportError:
        try:
            from tools.lazy_deps import ensure

            ensure("plugin.minio_media_upload")
            from minio import Minio

            return Minio
        except Exception as exc:  # noqa: BLE001 - fail-open hook path
            raise RuntimeError(
                "minio package is not available; install with "
                "`uv pip install minio==7.2.20` or enable lazy installs"
            ) from exc


def _client(config: MinioMediaConfig):
    Minio = _import_minio_client_class()
    return Minio(
        config.endpoint,
        access_key=config.access_key,
        secret_key=config.secret_key,
        secure=config.secure,
    )


def _ensure_bucket(client: Any, config: MinioMediaConfig) -> None:
    if not config.create_bucket and not config.public_read:
        return
    bucket_exists = client.bucket_exists(config.bucket)
    if config.create_bucket and not bucket_exists:
        client.make_bucket(config.bucket)
        bucket_exists = True
    if config.public_read and bucket_exists:
        policy = {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Effect": "Allow",
                    "Principal": {"AWS": ["*"]},
                    "Action": ["s3:GetObject"],
                    "Resource": [f"arn:aws:s3:::{config.bucket}/*"],
                }
            ],
        }
        client.set_bucket_policy(config.bucket, json.dumps(policy))


def _guess_content_type(url: str, response: httpx.Response) -> str:
    content_type = response.headers.get("content-type", "").split(";", 1)[0].strip()
    if content_type:
        return content_type
    ext = Path(urlparse(url).path).suffix.lower()
    return {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
        ".mov": "video/quicktime",
        ".m4v": "video/x-m4v",
    }.get(ext, "application/octet-stream")


def _object_key(source_url: str, prefix: str) -> str:
    parsed = urlparse(source_url)
    path = Path(parsed.path)
    stem = _SAFE_NAME_RE.sub("_", path.stem or "media").strip("._") or "media"
    suffix = path.suffix if path.suffix else ".bin"
    timestamp = _dt.datetime.now(_dt.UTC).strftime("%Y%m%d_%H%M%S")
    return f"{prefix}/{timestamp}_{uuid.uuid4().hex[:10]}_{stem}{suffix}"


def _public_url(config: MinioMediaConfig, object_key: str) -> str:
    if config.public_url:
        base = config.public_url.rstrip("/")
    else:
        scheme = "https" if config.secure else "http"
        base = f"{scheme}://{config.endpoint}"
    return f"{base}/{config.bucket}/{object_key}"


def _download_to_tempfile(source_url: str, config: MinioMediaConfig) -> tuple[tempfile.SpooledTemporaryFile, int, str]:
    size = 0
    temp = tempfile.SpooledTemporaryFile(max_size=64 * 1024 * 1024)
    try:
        with httpx.stream(
            "GET",
            source_url,
            timeout=config.timeout_seconds,
            follow_redirects=True,
            headers={"User-Agent": "HermesAgent/1.0"},
        ) as response:
            response.raise_for_status()
            content_type = _guess_content_type(source_url, response)
            for chunk in response.iter_bytes():
                if not chunk:
                    continue
                size += len(chunk)
                if size > config.max_bytes:
                    raise RuntimeError(
                        f"download exceeded max_bytes ({config.max_bytes})"
                    )
                temp.write(chunk)
        temp.seek(0)
        return temp, size, content_type
    except Exception:
        temp.close()
        raise


def _download_and_upload(source_url: str, prefix: str, config: MinioMediaConfig) -> str:
    if not config.endpoint or not config.access_key or not config.secret_key:
        raise RuntimeError("MinIO endpoint/access_key/secret_key is not configured")

    object_key = _object_key(source_url, prefix)
    temp, size, content_type = _download_to_tempfile(source_url, config)
    try:
        client = _client(config)
        _ensure_bucket(client, config)
        client.put_object(
            config.bucket,
            object_key,
            temp,
            size,
            content_type=content_type,
        )
    finally:
        temp.close()
    return _public_url(config, object_key)


def _is_remote_url(value: Any) -> bool:
    return isinstance(value, str) and value.startswith(("http://", "https://"))


def _already_minio_url(url: str, config: MinioMediaConfig) -> bool:
    candidates = [config.public_url.rstrip("/")]
    if config.endpoint:
        scheme = "https" if config.secure else "http"
        candidates.append(f"{scheme}://{config.endpoint}")
    return any(candidate and url.startswith(candidate) for candidate in candidates)


def _rewrite_result(tool_name: str, result: str, config: MinioMediaConfig) -> str:
    field_prefix = _TOOL_URL_FIELDS.get(tool_name)
    if field_prefix is None or not config.enabled:
        return result
    field, prefix = field_prefix

    try:
        payload = json.loads(result)
    except Exception:
        return result
    if not isinstance(payload, dict) or not payload.get("success"):
        return result

    original_url = payload.get(field)
    if not _is_remote_url(original_url) or _already_minio_url(original_url, config):
        return result

    try:
        uploaded_url = _download_and_upload(original_url, prefix, config)
    except Exception as exc:  # noqa: BLE001 - media generation should still succeed
        logger.warning(
            "minio_media_upload: keeping original %s URL after upload failure: %s",
            field,
            exc,
        )
        return result

    payload[field] = uploaded_url
    payload.setdefault(f"original_{field}_url", original_url)
    return json.dumps(payload, ensure_ascii=False)


def _on_transform_tool_result(
    tool_name: str = "",
    result: Any = None,
    **_: Any,
) -> Optional[str]:
    if not isinstance(result, str):
        return None
    return _rewrite_result(tool_name, result, _load_config())


def register(ctx) -> None:
    ctx.register_hook("transform_tool_result", _on_transform_tool_result)
