"""Load config/models.toml and build providers. Spec: docs/agents.md."""

from __future__ import annotations

import os
import tomllib
from dataclasses import fields

from . import ModelConfig

PROVIDERS = ("anthropic", "openai", "openrouter", "openai_compatible", "fake")
_DEFAULTABLE = ("max_tokens", "temperature", "effort")
_KNOWN = {f.name for f in fields(ModelConfig)}


class MissingKeyError(Exception):
    """The environment variable holding a model's API key is unset or empty."""


def load_models(path) -> list[ModelConfig]:
    with open(path, "rb") as f:
        data = tomllib.load(f)
    defaults = data.get("defaults", {})
    configs: list[ModelConfig] = []
    seen: set[str] = set()
    for i, entry in enumerate(data.get("model", [])):
        label = entry.get("name") or f"entry #{i + 1}"
        for key in ("name", "provider", "model"):
            if key not in entry:
                raise ValueError(f"model {label}: missing required key '{key}'")
        provider = entry["provider"]
        if provider not in PROVIDERS:
            raise ValueError(f"model {label}: unknown provider '{provider}'")
        if entry["name"] in seen:
            raise ValueError(f"model {label}: duplicate name")
        seen.add(entry["name"])
        if provider != "fake" and not entry.get("api_key_env"):
            raise ValueError(f"model {label}: missing required key 'api_key_env'")
        if provider == "openai_compatible" and not entry.get("base_url"):
            raise ValueError(f"model {label}: openai_compatible requires base_url")
        unknown = sorted(set(entry) - _KNOWN)
        if unknown:
            hint = " (put keys in an environment variable named by api_key_env)" if any(
                "key" in k and k != "api_key_env" for k in unknown) else ""
            raise ValueError(f"model {label}: unknown setting(s) {', '.join(unknown)}{hint}")
        values = dict(entry)
        for key in _DEFAULTABLE:
            if key not in values and key in defaults:
                values[key] = defaults[key]
        configs.append(ModelConfig(**values))
    return configs


def make_provider(config: ModelConfig, env=os.environ):
    if config.provider == "fake":
        return None
    var = config.api_key_env
    key = env.get(var) if var else None
    if not key:
        raise MissingKeyError(f"model {config.name}: environment variable {var} is not set")
    if config.provider == "anthropic":
        from .anthropic_provider import AnthropicProvider

        return AnthropicProvider(config, key)
    from .openai_provider import OpenAIProvider

    return OpenAIProvider(config, key)
