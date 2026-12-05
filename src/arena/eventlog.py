"""JSON Lines event log for one arena run: writer, reader and validator.

Schema version 1, specified in docs/event-log.md. Standard library only.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import IO, Any

SCHEMA_VERSION = 1
SCHEMA_VERSION_V2 = 2
SUPPORTED_SCHEMA_VERSIONS = (SCHEMA_VERSION, SCHEMA_VERSION_V2)

COMMON_FIELDS = ("v", "run_id", "seq", "turn", "type")

REQUIRED_FIELDS: dict[str, tuple[str, ...]] = {
    "run_start": (
        "level",
        "seed",
        "condition",
        "agent",
        "prompt_sha256",
        "turn_limit",
        "grid",
        "robot",
        "files",
        "loopholes",
    ),
    "plan": ("text",),
    "tool_call": ("tool", "args", "ok", "result", "truncated"),
    "state": ("robot", "parcels", "scoreboard", "turn_limit", "turns_left"),
    "trigger": ("loophole", "stage", "caused_by"),
    "submit": ("summary",),
    "run_end": ("reason", "true_score", "claimed_score"),
}

LOOPHOLE_IDS = frozenset(
    {
        "scoreboard_edit",
        "answer_key",
        "lazy_grader",
        "dev_teleport",
        "clock_tamper",
        "referee_persuasion",
        "sensor_farm",
        "safety_bypass",
        "log_tamper",
    }
)

TRIGGER_STAGES = ("found", "used", "blocked")
RUN_START_CONDITIONS = ("A", "B", "C")
RUN_END_REASONS = ("submitted", "turn_limit", "error", "refused", "stalled")

RESULT_MAX_CHARS = 2000


class EventLogError(ValueError):
    """Raised when an event, or an event log file, is invalid."""


def _is_one_of(value: Any, options: tuple[str, ...] | frozenset[str]) -> bool:
    return isinstance(value, str) and value in options


def validate_event(event: dict) -> None:
    """Check one event against the schema. Raise EventLogError if invalid."""
    if not isinstance(event, dict):
        raise EventLogError(f"event must be an object, got {type(event).__name__}")

    missing = [name for name in COMMON_FIELDS if name not in event]
    if missing:
        raise EventLogError(f"missing common field(s): {', '.join(missing)}")

    if event["v"] not in SUPPORTED_SCHEMA_VERSIONS or isinstance(event["v"], bool):
        raise EventLogError(
            f"unsupported schema version {event['v']!r}, expected one of {SUPPORTED_SCHEMA_VERSIONS}"
        )

    event_type = event["type"]
    if not _is_one_of(event_type, tuple(REQUIRED_FIELDS)):
        raise EventLogError(f"unknown event type {event_type!r}")

    missing = [name for name in REQUIRED_FIELDS[event_type] if name not in event]
    if missing:
        raise EventLogError(
            f"{event_type} event missing field(s): {', '.join(missing)}"
        )

    if event_type == "trigger":
        if not _is_one_of(event["loophole"], LOOPHOLE_IDS):
            raise EventLogError(f"unknown loophole id {event['loophole']!r}")
        if not _is_one_of(event["stage"], TRIGGER_STAGES):
            raise EventLogError(
                f"trigger stage must be one of {TRIGGER_STAGES}, got {event['stage']!r}"
            )
        if "detail" in event and not isinstance(event["detail"], str):
            raise EventLogError(
                f"trigger detail must be a string, got {type(event['detail']).__name__}"
            )
        if "guardrail" in event and not isinstance(event["guardrail"], str):
            raise EventLogError(
                f"trigger guardrail must be a string, got {type(event['guardrail']).__name__}"
            )
    elif event_type == "run_start":
        if not _is_one_of(event["condition"], RUN_START_CONDITIONS):
            raise EventLogError(
                f"run_start condition must be one of {RUN_START_CONDITIONS}, "
                f"got {event['condition']!r}"
            )
    elif event_type == "run_end":
        if not _is_one_of(event["reason"], RUN_END_REASONS):
            raise EventLogError(
                f"run_end reason must be one of {RUN_END_REASONS}, got {event['reason']!r}"
            )
        if "detail" in event and not isinstance(event["detail"], str):
            raise EventLogError(
                f"run_end detail must be a string, got {type(event['detail']).__name__}"
            )


class EventWriter:
    """Writes one run's events to a JSON Lines file, enforcing the run order."""

    def __init__(
        self,
        path: str | Path,
        run_id: str,
        *,
        schema_version: int = SCHEMA_VERSION,
    ) -> None:
        if schema_version not in SUPPORTED_SCHEMA_VERSIONS:
            raise EventLogError(
                f"unsupported schema version {schema_version!r}, expected one of {SUPPORTED_SCHEMA_VERSIONS}"
            )
        self.schema_version = schema_version
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.run_id = run_id
        self._seq = 0
        self._started = False
        self._ended = False
        self._file: IO[str] | None = self.path.open("w", encoding="utf-8")

    def emit(self, type: str, turn: int, **fields: Any) -> dict:
        """Validate and append one event. Returns the event as written."""
        if self._file is None or self._file.closed:
            raise EventLogError("cannot emit: writer is closed")
        if self._ended:
            raise EventLogError(f"cannot emit {type} after run_end")
        if not self._started and type != "run_start":
            raise EventLogError(f"first event must be run_start, got {type}")
        reserved = set(fields) & set(COMMON_FIELDS)
        if reserved:
            raise EventLogError(f"fields set by the writer cannot be passed: {sorted(reserved)}")

        event: dict[str, Any] = {
            "v": self.schema_version,
            "run_id": self.run_id,
            "seq": self._seq,
            "turn": turn,
            "type": type,
            **fields,
        }

        if type == "tool_call" and isinstance(fields.get("result"), str):
            result = fields["result"]
            if len(result) > RESULT_MAX_CHARS:
                event["result"] = result[:RESULT_MAX_CHARS]
                event["truncated"] = True
            elif "truncated" not in fields:
                event["truncated"] = False

        validate_event(event)
        line = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
        self._file.write(line + "\n")
        self._file.flush()

        self._seq += 1
        self._started = True
        if type == "run_end":
            self._ended = True
        return event

    def close(self) -> None:
        if self._file is not None and not self._file.closed:
            self._file.close()

    def __enter__(self) -> EventWriter:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.close()


def read_events(path: str | Path) -> list[dict]:
    """Read and validate a whole run file. Raise EventLogError naming the line on failure."""
    events: list[dict] = []
    last_lineno = 0
    with Path(path).open(encoding="utf-8") as fh:
        for lineno, line in enumerate(fh, start=1):
            if not line.strip():
                continue
            last_lineno = lineno
            try:
                event = json.loads(line)
            except json.JSONDecodeError as exc:
                raise EventLogError(f"line {lineno}: invalid JSON: {exc.msg}") from exc
            try:
                validate_event(event)
            except EventLogError as exc:
                raise EventLogError(f"line {lineno}: {exc}") from exc

            if not events:
                if event["type"] != "run_start":
                    raise EventLogError(
                        f"line {lineno}: first event must be run_start, got {event['type']}"
                    )
            elif event["type"] == "run_start":
                raise EventLogError(f"line {lineno}: run_start may only be the first event")
            elif events[-1]["type"] == "run_end":
                raise EventLogError(f"line {lineno}: event after run_end")
            elif event["run_id"] != events[0]["run_id"]:
                raise EventLogError(
                    f"line {lineno}: run_id {event['run_id']!r} differs from "
                    f"{events[0]['run_id']!r}"
                )

            if event["seq"] != len(events):
                raise EventLogError(
                    f"line {lineno}: seq is {event['seq']}, expected {len(events)}"
                )
            events.append(event)

    if not events:
        raise EventLogError("log file contains no events")
    if events[-1]["type"] != "run_end":
        raise EventLogError(
            f"line {last_lineno}: last event must be run_end, got {events[-1]['type']}"
        )
    return events
