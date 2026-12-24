"""Strength Log: workouts from the phone and a page to look at them."""

from __future__ import annotations

from pathlib import Path

from homeassistant.components import frontend, panel_custom, webhook
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_WEBHOOK_ID
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .const import DOMAIN, PANEL_ELEMENT, PANEL_URL, STATIC_URL
from .log import TrainingLog
from .receiver import async_handle_report
from .feed import async_register_websocket

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    log = hass.data[DOMAIN] = TrainingLog(hass)
    await log.async_load()
    async_register_websocket(hass)
    await hass.http.async_register_static_paths(
        [StaticPathConfig(STATIC_URL, str(Path(__file__).parent / "frontend"), cache_headers=False)]
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    # local_only is off: away from home the phone comes through the external address. The address is the secret.
    webhook.async_register(
        hass,
        DOMAIN,
        "Strength Log",
        entry.data[CONF_WEBHOOK_ID],
        async_handle_report,
        local_only=False,
        allowed_methods=webhook.SUPPORTED_METHODS,  # see the comment in receiver.py
    )
    version = (await async_get_integration(hass, DOMAIN)).version
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL,
        webcomponent_name=PANEL_ELEMENT,
        sidebar_title="Сила",
        sidebar_icon="mdi:arm-flex",
        module_url=f"{STATIC_URL}/{PANEL_ELEMENT}.js?v={version}",
        require_admin=True,
    )
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """The stored workouts stay, also when the integration is removed: adding it again brings them back."""
    webhook.async_unregister(hass, entry.data[CONF_WEBHOOK_ID])
    frontend.async_remove_panel(hass, PANEL_URL)
    return True
