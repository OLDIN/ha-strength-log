"""The training log: what the phone sent, kept in `.storage/strength_log`.

The phone decides everything about the program. Here the data is only merged and stored, so a phone
that lost its history (the app was reinstalled) can never erase what is already here: a workout goes
away only when the phone names it in `deleted`.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import date, datetime
from typing import Any

import voluptuous as vol
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .records import NotStored, Records

STORAGE_VERSION = 1


def _moment(value: Any) -> str:
    if not isinstance(value, str) or (parsed := dt_util.parse_datetime(value)) is None or parsed.tzinfo is None:
        raise vol.Invalid("expected a date and time with a time zone")
    # In one form, so that whatever got in can also be read back
    return parsed.isoformat()


def _day(value: Any) -> str:
    try:
        return date.fromisoformat(value).isoformat()
    except (TypeError, ValueError) as err:
        raise vol.Invalid("expected YYYY-MM-DD") from err


_COUNT = vol.All(int, vol.Range(min=0, max=1000))
_NAME = vol.All(str, vol.Length(min=1, max=64))
_WHOLE = vol.Any(None, vol.All(int, vol.Range(min=-1000, max=1000)))
_REST = vol.All(int, vol.Range(min=0, max=3600))
_TEXT = vol.All(str, vol.Length(max=500))
_BODY = vol.Schema({_NAME: vol.Schema({_day: vol.All(vol.Coerce(float), vol.Range(min=0, max=1000))})})

# Unknown fields are kept: a newer app may already send what this version does not show yet.
_WORKOUT = vol.Schema(
    {
        vol.Required("id"): _NAME,
        vol.Required("start"): _moment,
        vol.Required("end"): _moment,
        vol.Required("exercises"): vol.All(
            [
                vol.Schema(
                    {
                        vol.Required("name"): _NAME,
                        vol.Required("test"): bool,
                        vol.Required("plan"): [_COUNT],
                        vol.Required("sets"): vol.All([_COUNT], vol.Length(min=1)),
                        vol.Optional("variant"): _NAME,
                    },
                    extra=vol.ALLOW_EXTRA,
                )
            ],
            vol.Length(min=1),
        ),
        vol.Optional("maxPulse"): _WHOLE,
        vol.Optional("pulseDrop"): _WHOLE,
        vol.Optional("pain"): bool,
        vol.Optional("painAt"): [_NAME],
    },
    extra=vol.ALLOW_EXTRA,
)
_NEXT = vol.Schema(
    {
        vol.Required("date"): _day,
        vol.Required("validUntil"): _day,
        vol.Required("exercise"): _NAME,
        vol.Required("sets"): [_COUNT],
        vol.Required("rest"): _REST,
        vol.Optional("text"): _TEXT,
    },
    extra=vol.ALLOW_EXTRA,
)
_COMING = vol.Schema(
    {
        vol.Required("date"): _day,
        vol.Required("exercises"): vol.All(
            [
                vol.Schema(
                    {
                        vol.Required("name"): _NAME,
                        vol.Optional("variant"): _NAME,
                        # No sets: not known yet. An empty list: as many reps as possible.
                        vol.Optional("sets"): [_COUNT],
                        vol.Optional("rest"): _REST,
                        vol.Optional("text"): _TEXT,
                    },
                    extra=vol.ALLOW_EXTRA,
                )
            ],
            vol.Length(min=1),
        ),
    },
    extra=vol.ALLOW_EXTRA,
)
REPORT = vol.Schema(
    {
        vol.Required("version"): 1,
        vol.Required("workouts"): [_WORKOUT],
        vol.Optional("deleted", default=list): [_NAME],
        vol.Optional("next"): _NEXT,
        vol.Optional("coming"): vol.All([_COMING], vol.Length(max=5)),
        vol.Optional("program"): vol.Schema(
            {vol.Required("rows"): vol.All([[_COUNT]], vol.Length(min=1)), vol.Optional("next"): vol.Any(None, _COUNT)},
            extra=vol.ALLOW_EXTRA,
        ),
        vol.Optional("body", default=dict): _BODY,
    },
    extra=vol.REMOVE_EXTRA,
)


class TrainingLog:
    def __init__(self, hass: HomeAssistant) -> None:
        self._hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, DOMAIN)
        self._lock = asyncio.Lock()
        self._listeners: list[Callable[[], None]] = []
        self.data: dict[str, Any] = {"workouts": {}, "body": {}}
        self.records = Records(hass)

    async def async_load(self) -> None:
        if (data := await self._store.async_load()) is not None:
            self.data = data
        await self.records.async_load()

    async def async_keep(self, records: dict[str, str]) -> None:
        async with self._lock:
            await self.records.async_keep(records)

    async def async_get(self, beyond: list[str]) -> dict[str, str]:
        async with self._lock:
            return await self.records.async_get(beyond)

    async def async_merge(self, report: dict[str, Any]) -> list[str]:
        """Take in a validated report. Returns the ids that are safely on disk, raises NotStored if none are."""
        async with self._lock:
            workouts = {**self.data["workouts"], **{w["id"]: w for w in report["workouts"]}}
            for workout_id in report["deleted"]:
                workouts.pop(workout_id, None)
            body = {**self.data["body"]}
            for name, points in report["body"].items():
                if points:
                    # The phone sends a whole recent period, so what is gone from it was deleted there.
                    first = min(points)
                    body[name] = {d: v for d, v in body.get(name, {}).items() if d < first} | points
            data = {
                **self.data,
                "workouts": workouts,
                "body": body,
                "updated_at": datetime.now(dt_util.UTC).isoformat(),
            }
            # An older app does not send `coming`; what a newer one left here would be out of date
            data.pop("coming", None)
            for key in ("next", "coming", "program"):
                if key in report:
                    data[key] = report[key]
            await self._store.async_save(data)
            # async_save only logs a failed write, and the phone forgets what it was told is stored.
            written = await Store[dict[str, Any]](self._hass, STORAGE_VERSION, DOMAIN).async_load()
            if not written or written.get("updated_at") != data["updated_at"]:
                raise NotStored
            await self.records.async_drop(report["deleted"])
            self.data = data
        for listener in list(self._listeners):
            listener()
        return [w["id"] for w in report["workouts"] if w["id"] in workouts]

    @callback
    def async_listen(self, listener: Callable[[], None]) -> CALLBACK_TYPE:
        self._listeners.append(listener)
        return lambda: self._listeners.remove(listener)

    def view(self) -> dict[str, Any]:
        """What the page gets."""
        return {
            **self.data,
            "workouts": sorted(self.data["workouts"].values(), key=lambda w: datetime.fromisoformat(w["start"])),
        }
