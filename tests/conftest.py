"""Shared fixtures. `month.json` is made up: pullup-report --month (the phone app's own encoder)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.strength_log.const import DOMAIN

WEBHOOK_ID = "f" * 64


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    yield


@pytest.fixture
def month() -> dict:
    return json.loads((Path(__file__).parent / "fixtures/month.json").read_text())


@pytest.fixture
async def entry(hass) -> MockConfigEntry:
    hass.config.external_url = "https://ha.example.com"
    assert await async_setup_component(hass, "http", {})
    entry = MockConfigEntry(domain=DOMAIN, title="Сила", data={"webhook_id": WEBHOOK_ID})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry
