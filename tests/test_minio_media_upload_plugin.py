from __future__ import annotations

import json
import os
from pathlib import Path

from plugins import minio_media_upload as plugin


def _config(**overrides):
    base = plugin.MinioMediaConfig(
        enabled=True,
        endpoint="127.0.0.1:9000",
        access_key="test-access",
        secret_key="test-secret",
        bucket="hermes-media",
        public_url="http://127.0.0.1:9000",
        secure=False,
        create_bucket=True,
        public_read=False,
        timeout_seconds=120.0,
        max_bytes=1024,
    )
    return plugin.MinioMediaConfig(**{**base.__dict__, **overrides})


def test_rewrites_successful_image_url(monkeypatch):
    config = _config()
    monkeypatch.setattr(
        plugin,
        "_download_and_upload",
        lambda source_url, prefix, config: f"{config.public_url}/{config.bucket}/{prefix}/stored.png",
    )

    result = plugin._rewrite_result(
        "image_generate",
        json.dumps({"success": True, "image": "https://provider.example/out.png"}),
        config,
    )

    payload = json.loads(result)
    assert payload["image"] == "http://127.0.0.1:9000/hermes-media/images/stored.png"
    assert payload["original_image_url"] == "https://provider.example/out.png"


def test_rewrites_successful_video_url(monkeypatch):
    config = _config(public_url="https://media.example.com")
    seen = {}

    def fake_upload(source_url, prefix, config):
        seen["source_url"] = source_url
        seen["prefix"] = prefix
        return f"{config.public_url}/{config.bucket}/{prefix}/stored.mp4"

    monkeypatch.setattr(plugin, "_download_and_upload", fake_upload)

    result = plugin._rewrite_result(
        "video_generate",
        json.dumps({"success": True, "video": "https://provider.example/out.mp4"}),
        config,
    )

    payload = json.loads(result)
    assert seen == {"source_url": "https://provider.example/out.mp4", "prefix": "videos"}
    assert payload["video"] == "https://media.example.com/hermes-media/videos/stored.mp4"
    assert payload["original_video_url"] == "https://provider.example/out.mp4"


def test_skips_local_paths_and_unsuccessful_results(monkeypatch):
    monkeypatch.setattr(
        plugin,
        "_download_and_upload",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(AssertionError("should not upload")),
    )
    local = json.dumps({"success": True, "image": "/tmp/generated.png"})
    failed = json.dumps({"success": False, "image": "https://provider.example/out.png"})

    assert plugin._rewrite_result("image_generate", local, _config()) == local
    assert plugin._rewrite_result("image_generate", failed, _config()) == failed


def test_upload_failure_keeps_original_url(monkeypatch):
    monkeypatch.setattr(
        plugin,
        "_download_and_upload",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("minio down")),
    )
    original = json.dumps({"success": True, "image": "https://provider.example/out.png"})

    assert plugin._rewrite_result("image_generate", original, _config()) == original


def test_normalizes_markdown_endpoint_preferring_visible_s3_endpoint():
    endpoint, secure = plugin._normalize_endpoint(
        "[127.0.0.1:9000](http://192.168.1.100:9001/)"
    )

    assert endpoint == "127.0.0.1:9000"
    assert secure is False


def test_load_config_reads_plugin_config_and_secret_env(monkeypatch):
    monkeypatch.setenv("MINIO_ACCESS_KEY", "env-access")
    monkeypatch.setenv("MINIO_SECRET_KEY", "env-secret")
    monkeypatch.setattr(
        "hermes_cli.config.load_config",
        lambda: {
            "plugins": {
                "minio_media_upload": {
                    "endpoint": "https://media-api.example.com:9000",
                    "bucket": "custom-bucket",
                    "public_url": "https://cdn.example.com",
                    "max_bytes": 12345,
                }
            }
        },
    )

    config = plugin._load_config()

    assert config.endpoint == "media-api.example.com:9000"
    assert config.secure is True
    assert config.access_key == "env-access"
    assert config.secret_key == "env-secret"
    assert config.bucket == "custom-bucket"
    assert config.public_url == "https://cdn.example.com"
    assert config.max_bytes == 12345


def test_ensure_bucket_can_apply_public_read_policy():
    calls = []

    class Client:
        def bucket_exists(self, bucket):
            calls.append(("exists", bucket))
            return True

        def make_bucket(self, bucket):
            calls.append(("make", bucket))

        def set_bucket_policy(self, bucket, policy):
            calls.append(("policy", bucket, json.loads(policy)))

    plugin._ensure_bucket(Client(), _config(public_read=True))

    assert calls[0] == ("exists", "hermes-media")
    assert calls[1][0:2] == ("policy", "hermes-media")
    assert calls[1][2]["Statement"][0]["Action"] == ["s3:GetObject"]


def test_plugin_registers_transform_hook_when_enabled():
    import yaml

    import hermes_cli.plugins as plugins_mod

    hermes_home = Path(os.environ["HERMES_HOME"])
    (hermes_home / "config.yaml").write_text(
        yaml.safe_dump({"plugins": {"enabled": ["minio_media_upload"]}}),
        encoding="utf-8",
    )

    plugins_mod._plugin_manager = plugins_mod.PluginManager()
    plugins_mod.discover_plugins(force=True)

    assert plugins_mod.has_hook("transform_tool_result")
    original = json.dumps({"success": True, "image": "/tmp/generated.png"})
    assert plugins_mod.invoke_hook(
        "transform_tool_result",
        tool_name="image_generate",
        result=original,
    ) == [original]
