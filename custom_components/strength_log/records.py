"""The phone's own files, kept so that a new phone can get them back.

The page does not need them, so they are neither in the log nor in memory: one file for each, exactly as the phone wrote
it. Whoever has got hold of the address alone can neither read them nor learn their ids, with which they could be
deleted. For that takes the key in the QR code of the settings, which only an admin can open; it works for a short time.
"""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import time
from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import STORAGE_DIR
from homeassistant.util.file import WriteError, write_utf8_file_atomic

from .const import MAX_RECORD, MAX_RETURNED, RECORDS_DIR, RETURN_WINDOW

KINDS = ("workouts", "steptests", "cardio")
# The name becomes a path. Capitals only, as the phone writes them: in two spellings one record would be two files.
_NAME = re.compile(rf"(?:{'|'.join(KINDS)})/([0-9A-F]{{8}}(?:-[0-9A-F]{{4}}){{3}}-[0-9A-F]{{12}})")


class NotStored(Exception):
    """Something the phone sent did not reach the disk."""


def _name(value: Any) -> str:
    if not isinstance(value, str) or not _NAME.fullmatch(value):
        raise vol.Invalid("expected the kind and the id of a record")
    return value


def _record(value: Any) -> str:
    if not isinstance(value, str) or len(value) > MAX_RECORD:
        raise vol.Invalid("expected the text of a record")
    try:
        value.encode()
    except UnicodeEncodeError as err:  # half of a character, JSON allows it
        raise vol.Invalid("cannot be written down") from err
    return value


def _named_as_inside(records: dict[str, str]) -> dict[str, str]:
    for name, text in records.items():
        try:
            inside = json.loads(text)
        except ValueError as err:
            raise vol.Invalid("not JSON") from err
        if not isinstance(inside, dict) or inside.get("id") != name.partition("/")[2]:
            raise vol.Invalid("a record under the wrong name")
    return records


KEEP = vol.Schema(
    {
        vol.Required("version"): 1,
        vol.Required("records"): vol.All({_name: _record}, vol.Length(min=1), _named_as_inside),
    }
)
HAVE = vol.Schema(
    {vol.Required("version"): 1, vol.Required("have"): {_name: vol.All(str, vol.Match(r"^[0-9a-f]{64}\Z"))}}
)
BACK = vol.Schema({vol.Required("version"): 1, vol.Required("key"): str, vol.Required("beyond"): [_name]})


class Records:
    """Blocking work is done in the executor. Whoever calls holds the lock of the log."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._hass = hass
        self._folder = Path(hass.config.path(STORAGE_DIR, RECORDS_DIR))
        self._key = b""
        self._open_until = 0.0
        self.held: dict[str, str] = {}  # name: SHA-256 of the file on disk

    def allow_return(self) -> str:
        """The key that opens the records for a short time. An older one stops working."""
        key = secrets.token_urlsafe(16)
        self._key, self._open_until = key.encode(), time.monotonic() + RETURN_WINDOW
        return key

    def opens(self, key: str) -> bool:
        is_right = secrets.compare_digest(key.encode(errors="replace"), self._key)
        return is_right and time.monotonic() < self._open_until

    def compare(self, have: dict[str, str]) -> tuple[list[str], dict[str, int]]:
        """Which of these are missing or different here, and how many others there are."""
        others = [name.partition("/")[0] for name in self.held if name not in have]
        return [n for n, digest in have.items() if self.held.get(n) != digest], {k: others.count(k) for k in KINDS}

    async def async_load(self) -> None:
        self.held = await self._hass.async_add_executor_job(self._read_all)

    async def async_keep(self, records: dict[str, str]) -> None:
        await self._hass.async_add_executor_job(self._write, records)

    async def async_drop(self, idents: list[str]) -> None:
        names = [name for name in self.held if name.partition("/")[2] in idents]
        await self._hass.async_add_executor_job(self._remove, names)

    async def async_get(self, beyond: list[str]) -> dict[str, str]:
        """Some of the others."""
        names = sorted(self.held.keys() - set(beyond))[:MAX_RETURNED]
        return await self._hass.async_add_executor_job(
            lambda: {name: self._path(name).read_bytes().decode() for name in names}
        )

    def _path(self, name: str) -> Path:
        return self._folder / f"{name}.json"

    def _read_all(self) -> dict[str, str]:
        files = {f"{path.parent.name}/{path.stem}": path for path in sorted(self._folder.glob("*/*.json"))}
        return {n: hashlib.sha256(p.read_bytes()).hexdigest() for n, p in files.items() if _NAME.fullmatch(n)}

    def _write(self, records: dict[str, str]) -> None:
        try:
            for name, text in records.items():
                path = self._path(name)
                path.parent.mkdir(parents=True, exist_ok=True)
                data = text.encode()
                write_utf8_file_atomic(str(path), data, private=True, mode="wb")
                self.held[name] = hashlib.sha256(data).hexdigest()
        except (OSError, WriteError) as err:
            raise NotStored from err

    def _remove(self, names: list[str]) -> None:
        try:
            for name in names:
                self._path(name).unlink(missing_ok=True)
                self.held.pop(name, None)
        except OSError as err:
            raise NotStored from err
