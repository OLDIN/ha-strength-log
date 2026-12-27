"""Config flow: nothing to fill in. The settings show the QR code that connects a phone."""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components import webhook
from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.const import CONF_WEBHOOK_ID
from homeassistant.core import callback
from homeassistant.helpers.selector import QrCodeSelector, QrCodeSelectorConfig, QrErrorCorrectionLevel

from .const import DOMAIN
from .feed import pair_link


class StrengthLogConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> StrengthLogOptionsFlow:
        return StrengthLogOptionsFlow()

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is None:
            return self.async_show_form(step_id="user")
        return self.async_create_entry(title="Сила", data={CONF_WEBHOOK_ID: webhook.async_generate_id()})


class StrengthLogOptionsFlow(OptionsFlow):
    """Shows the code, and for a short time lets the phone have its records back.

    The page shows the code too, but only while there are no workouts, and it asks for it by itself.
    """

    _seen: str | None = None  # when the last report before this dialog came
    _key: str | None = None

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors = {}
        last = self.hass.data[DOMAIN].data.get("updated_at")
        if user_input is None:
            self._seen = last
        elif last != self._seen:  # the app sends everything as soon as it is connected
            # Not user_input: the field returns the secret link
            return self.async_create_entry(data=dict(self.config_entry.options))
        else:
            errors["base"] = "no_report"
        link = pair_link(self.hass, self.config_entry)
        if link is None:
            return self.async_abort(reason="no_https_url")
        # Whoever scans the code now may be holding a new phone
        self._key = self._key or self.hass.data[DOMAIN].records.allow_return()
        code = QrCodeSelector(
            QrCodeSelectorConfig(
                data=f"{link}&key={self._key}", scale=5, error_correction_level=QrErrorCorrectionLevel.MEDIUM
            )
        )
        return self.async_show_form(step_id="init", data_schema=vol.Schema({vol.Optional("qr"): code}), errors=errors)
