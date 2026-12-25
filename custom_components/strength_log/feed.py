"""WebSocket feed for the page. Admins only: it is one person's body and training."""

from __future__ import annotations

import io
from typing import Any
from urllib.parse import quote

import pyqrcode
import voluptuous as vol
from homeassistant.components import webhook, websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_WEBHOOK_ID
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.network import NoURLAvailableError

from .const import APP_LINK, DOMAIN


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@websocket_api.require_admin
@callback
def ws_subscribe(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    log = hass.data[DOMAIN]

    @callback
    def push() -> None:
        connection.send_message(websocket_api.event_message(msg["id"], log.view()))

    connection.subscriptions[msg["id"]] = log.async_listen(push)
    connection.send_result(msg["id"])
    push()


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/pair"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_pair(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    """The link that connects a phone, and the same as a QR code."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    link = pair_link(hass, entries[0]) if entries else None
    if link is None:
        connection.send_error(msg["id"], "no_https_url", "Home Assistant has no external https address")
        return
    connection.send_result(msg["id"], {"link": link, "qr": await hass.async_add_executor_job(_qr, link)})


@callback
def pair_link(hass: HomeAssistant, entry: ConfigEntry) -> str | None:
    """The link that opens the app with the secret address, or None without an external https address."""
    try:
        url = webhook.async_generate_url(hass, entry.data[CONF_WEBHOOK_ID])
    except NoURLAvailableError:
        return None
    return APP_LINK.format(url=quote(url, safe="")) if url.startswith("https://") else None


def _qr(text: str) -> str:
    out = io.BytesIO()
    pyqrcode.create(text, error="M").svg(
        out, scale=4, omithw=True, xmldecl=False, svgns=True, module_color="#000", background="#fff"
    )
    return out.getvalue().decode()


@callback
def async_register_websocket(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_pair)
