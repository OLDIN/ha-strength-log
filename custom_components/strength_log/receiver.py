"""Takes reports from the phone.

Home Assistant answers 200 with an empty body even for an unknown address, so the reply names the
stored workouts: only that tells the phone that they have arrived.
"""

from __future__ import annotations

import json
import logging

import voluptuous as vol
from aiohttp.web import Request, Response, json_response
from homeassistant.core import HomeAssistant

from .const import DOMAIN, MAX_BODY
from .log import REPORT, NotStored

_LOGGER = logging.getLogger(__name__)


async def async_handle_report(hass: HomeAssistant, webhook_id: str, request: Request) -> Response:
    # Home Assistant writes the whole address to its log when the method is not allowed or when this raises,
    # and the address is the secret. So every method is let in, and nothing is raised.
    if request.method != "POST":
        return Response(status=405)
    try:
        if (request.content_length or 0) > MAX_BODY or len(raw := await request.read()) > MAX_BODY:
            return json_response({"error": "too large"}, status=413)
        report = REPORT(json.loads(raw))
    except (ValueError, RecursionError, vol.Invalid) as err:
        # Only where it went wrong: the values are personal.
        path = "/".join(str(p) for p in err.path) if isinstance(err, vol.Invalid) else "not JSON"
        _LOGGER.warning("Report from the phone was rejected at: %s", path or "top level")
        return json_response({"error": "invalid report", "at": path}, status=400)
    except Exception:
        _LOGGER.exception("Report from the phone could not be read")
        return json_response({"error": "internal"}, status=500)
    try:
        stored = await hass.data[DOMAIN].async_merge(report)
    except NotStored:
        _LOGGER.error("Report from the phone could not be written to disk")
        return json_response({"error": "not stored"}, status=500)
    except Exception:
        _LOGGER.exception("Report from the phone was not taken in")
        return json_response({"error": "internal"}, status=500)
    return json_response({"version": 1, "stored": stored})
