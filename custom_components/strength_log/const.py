"""Constants for the Strength Log integration."""

from __future__ import annotations

DOMAIN = "strength_log"
MAX_BODY = 4 * 1024 * 1024  # bytes; years of workouts take well under one megabyte
RECORDS_DIR = f"{DOMAIN}_records"  # in .storage, so Home Assistant's own backup has them
MAX_RECORD = 2 * 1024 * 1024  # characters; an hour of training takes about sixty thousand
MAX_RETURNED = 50  # records in one reply
RETURN_WINDOW = 10 * 60  # seconds
PANEL_ELEMENT = "strength-log-panel"
PANEL_URL = "strength-log"
STATIC_URL = f"/{DOMAIN}_static"
# Opened by the phone's camera from the QR code
APP_LINK = "strengthlog://connect?url={url}"
