"""Takes reports from the phone.

Home Assistant answers 200 with an empty body even for an unknown address, so the reply names the
stored workouts: only that tells the phone that they have arrived. No reply names an id that the sender has not named
first, except with the key from the settings: with an id a workout can be deleted.
"""

from __future__ import annotations

import json
import logging
from typing import Any

import voluptuous as vol
from aiohttp.web import Request, Response, json_response
from homeassistant.core import HomeAssistant

from .const import DOMAIN, MAX_BODY
from .log import REPORT, TrainingLog
from .records import BACK, HAVE, KEEP, NotStored

_LOGGER = logging.getLogger(__name__)


def _shown(part: object) -> str:
    """A part of the path for the log. Keys may come from the sender, so only plain names are let through."""
    text = str(part)
    return text if isinstance(part, int) or (text.isidentifier() and len(text) <= 32) else "<key>"


async def _merge(log: TrainingLog, report: dict[str, Any]) -> Response:
    stored = await log.async_merge(report)
    return json_response({"version": 1, "stored": stored, "records": len(log.records.held)})


async def _keep(log: TrainingLog, sent: dict[str, Any]) -> Response:
    await log.async_keep(sent["records"])
    return json_response({"version": 1, "records": {name: log.records.held[name] for name in sent["records"]}})


async def _compare(log: TrainingLog, phone: dict[str, Any]) -> Response:
    lacks, others = log.records.compare(phone["have"])
    return json_response({"version": 1, "lacks": lacks, "others": others})


async def _give_back(log: TrainingLog, phone: dict[str, Any]) -> Response:
    if not log.records.opens(phone["key"]):
        return json_response({"error": "closed"}, status=403)
    return json_response({"version": 1, "records": await log.async_get(phone["beyond"])})


_REQUESTS = {"records": (KEEP, _keep), "have": (HAVE, _compare), "beyond": (BACK, _give_back)}


async def async_handle_report(hass: HomeAssistant, webhook_id: str, request: Request) -> Response:
    # Home Assistant writes the whole address to its log when the method is not allowed or when this raises,
    # and the address is the secret. So every method is let in, and nothing is raised.
    if request.method != "POST":
        return Response(status=405)
    try:
        if (request.content_length or 0) > MAX_BODY or len(raw := await request.read()) > MAX_BODY:
            return json_response({"error": "too large"}, status=413)
        sent = json.loads(raw)
        kind = next((k for k in _REQUESTS if isinstance(sent, dict) and k in sent), None)
        schema, handle = _REQUESTS[kind] if kind else (REPORT, _merge)
        request_data = schema(sent)
    except (ValueError, RecursionError, vol.Invalid) as err:
        # Only where it went wrong: the values are personal.
        path = "/".join(_shown(p) for p in err.path) if isinstance(err, vol.Invalid) else "not JSON"
        _LOGGER.warning("Report from the phone was rejected at: %s", path or "top level")
        return json_response({"error": "invalid report", "at": path}, status=400)
    except Exception:
        _LOGGER.exception("Report from the phone could not be read")
        return json_response({"error": "internal"}, status=500)
    try:
        return await handle(hass.data[DOMAIN], request_data)
    except NotStored:
        _LOGGER.error("Report from the phone could not be written to disk")
        return json_response({"error": "not stored"}, status=500)
    except Exception:
        _LOGGER.exception("Report from the phone was not taken in")
        return json_response({"error": "internal"}, status=500)
