"""Constants for the Strength Log integration."""

from __future__ import annotations

DOMAIN = "strength_log"
MAX_BODY = 4 * 1024 * 1024  # bytes; years of workouts take well under one megabyte
PANEL_ELEMENT = "strength-log-panel"
PANEL_URL = "strength-log"
STATIC_URL = f"/{DOMAIN}_static"
# Opened by the phone's camera from the QR code
APP_LINK = "strengthlog://connect?url={url}"
