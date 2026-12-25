"""From the phone's report to what the page gets."""

from __future__ import annotations

import copy
import logging
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

import pytest
from homeassistant.components.frontend import DATA_PANELS
from homeassistant.config_entries import SOURCE_USER
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers.storage import Store

from custom_components.strength_log.const import DOMAIN, PANEL_URL
from custom_components.strength_log.log import TrainingLog

from .conftest import WEBHOOK_ID
from .fixtures.make_two_groups import report as make_two_groups

URL = f"/api/webhook/{WEBHOOK_ID}"


async def send(client, report, url=URL):
    return await client.post(url, json=report)


async def test_flow_creates_one_entry_with_a_secret_address(hass) -> None:
    flow = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_USER})
    assert flow["type"] is FlowResultType.FORM
    done = await hass.config_entries.flow.async_configure(flow["flow_id"], {})
    assert done["type"] is FlowResultType.CREATE_ENTRY
    assert len(done["data"]["webhook_id"]) == 64
    again = await hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_USER})
    assert again["type"] is FlowResultType.ABORT


async def test_report_is_stored_named_in_the_reply_and_survives_a_restart(
    hass, entry, hass_client_no_auth, month
) -> None:
    response = await send(await hass_client_no_auth(), month)
    ids = [w["id"] for w in month["workouts"]]
    assert response.status == 200
    assert await response.json() == {"version": 1, "stored": ids}

    fresh = TrainingLog(hass)
    await fresh.async_load()
    assert [w["id"] for w in fresh.view()["workouts"]] == ids
    assert fresh.view()["next"] == month["next"]
    assert fresh.view()["body"] == month["body"]


async def test_resend_corrects_and_only_named_workouts_are_deleted(hass, entry, hass_client_no_auth, month) -> None:
    client = await hass_client_no_auth()
    await send(client, month)
    changed = copy.deepcopy(month)
    changed["workouts"] = changed["workouts"][-1:]
    changed["workouts"][0]["exercises"][0]["sets"] = [9]
    gone = month["workouts"][0]["id"]
    changed["deleted"] = [gone]
    await send(client, changed)

    stored = hass.data[DOMAIN].view()["workouts"]
    assert len(stored) == len(month["workouts"]) - 1
    assert gone not in [w["id"] for w in stored]
    assert stored[-1]["exercises"][0]["sets"] == [9]


async def test_phone_that_lost_its_history_erases_nothing(hass, entry, hass_client_no_auth, month) -> None:
    client = await hass_client_no_auth()
    await send(client, month)
    empty = {"version": 1, "workouts": [], "deleted": [], "program": month["program"], "body": {}}
    assert (await send(client, empty)).status == 200
    view = hass.data[DOMAIN].view()
    assert len(view["workouts"]) == len(month["workouts"])
    assert view["next"] == month["next"]
    assert view["body"] == month["body"]


async def test_measurements_keep_what_is_older_than_the_sent_period(hass, entry, hass_client_no_auth) -> None:
    client = await hass_client_no_auth()
    base = {"version": 1, "workouts": []}
    await send(client, base | {"body": {"weight": {"2026-01-01": 83, "2026-02-01": 82, "2026-03-01": 81}}})
    # 1 March was removed on the phone, the phone no longer sends January
    await send(client, base | {"body": {"weight": {"2026-02-01": 82.5}}})
    assert hass.data[DOMAIN].view()["body"]["weight"] == {"2026-01-01": 83, "2026-02-01": 82.5}


async def test_unknown_fields_are_kept(hass, entry, hass_client_no_auth, month) -> None:
    month["workouts"][0]["grip"] = "wide"
    await send(await hass_client_no_auth(), month)
    assert hass.data[DOMAIN].view()["workouts"][0]["grip"] == "wide"


@pytest.mark.parametrize(
    "spoil",
    [
        lambda r: r.pop("version"),
        lambda r: r["workouts"][0].pop("id"),
        lambda r: r["workouts"][0].update(start="yesterday"),
        lambda r: r["workouts"][0].update(start="2026-01-01T10:00:00"),
        lambda r: r["workouts"][0].update(exercises=[]),
        lambda r: r["workouts"][0]["exercises"][0].update(sets=["<b>"]),
        lambda r: r["body"].update(weight={"soon": 80}),
    ],
)
async def test_bad_report_changes_nothing(hass, entry, hass_client_no_auth, month, spoil) -> None:
    spoil(month)
    response = await send(await hass_client_no_auth(), month)
    assert response.status == 400
    assert "stored" not in await response.json()
    assert hass.data[DOMAIN].view()["workouts"] == []


async def test_wrong_address_and_not_json(hass, entry, hass_client_no_auth, month) -> None:
    client = await hass_client_no_auth()
    wrong = await send(client, month, "/api/webhook/" + "0" * 64)
    assert (wrong.status, await wrong.text()) == (200, "")  # why the reply names what was stored
    assert (await client.post(URL, data="hello")).status == 400
    assert (await client.get(URL)).status == 405
    assert hass.data[DOMAIN].view()["workouts"] == []


async def test_page_gets_the_log_now_and_after_each_report(
    hass, entry, hass_ws_client, hass_client_no_auth, month
) -> None:
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": "strength_log/subscribe"})
    assert (await ws.receive_json())["success"]
    assert (await ws.receive_json())["event"]["workouts"] == []
    await send(await hass_client_no_auth(), month)
    assert len((await ws.receive_json())["event"]["workouts"]) == len(month["workouts"])


async def test_pairing_link_holds_the_external_address(hass, entry, hass_ws_client) -> None:
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": "strength_log/pair"})
    result = (await ws.receive_json())["result"]
    link = urlparse(result["link"])
    assert (link.scheme, link.netloc) == ("strengthlog", "connect")
    assert parse_qs(link.query)["url"] == [f"https://ha.example.com{URL}"]
    assert result["qr"].startswith("<svg")


async def test_no_pairing_without_https(hass, entry, hass_ws_client) -> None:
    hass.config.external_url = None
    hass.config.internal_url = "http://homeassistant.local:8123"
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": "strength_log/pair"})
    assert (await ws.receive_json())["error"]["code"] == "no_https_url"


async def test_settings_show_the_same_code_until_the_phone_reports(
    hass, entry, hass_ws_client, hass_client_no_auth, month
) -> None:
    client = await hass_client_no_auth()
    await send(client, month)  # an earlier report does not count
    ws = await hass_ws_client(hass)
    await ws.send_json_auto_id({"type": "strength_log/pair"})
    link = (await ws.receive_json())["result"]["link"]

    form = await hass.config_entries.options.async_init(entry.entry_id)
    assert (form["type"], form["step_id"]) == (FlowResultType.FORM, "init")
    [(field, code)] = form["data_schema"].schema.items()
    assert field == "qr"
    assert code.config["data"] == link

    again = await hass.config_entries.options.async_configure(form["flow_id"], {})
    assert (again["type"], again["errors"]) == (FlowResultType.FORM, {"base": "no_report"})

    await send(client, month)  # the app sends everything as soon as it is connected
    # The field gives its value, the secret link, back to the flow
    done = await hass.config_entries.options.async_configure(form["flow_id"], {"qr": None})
    assert done["type"] is FlowResultType.CREATE_ENTRY
    assert entry.options == {}
    assert entry.data == {"webhook_id": WEBHOOK_ID}


async def test_settings_explain_that_the_phone_needs_https(hass, entry) -> None:
    hass.config.external_url = None
    hass.config.internal_url = "http://homeassistant.local:8123"
    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert (result["type"], result["reason"]) == (FlowResultType.ABORT, "no_https_url")


@pytest.mark.parametrize("command", ["subscribe", "pair"])
async def test_only_admins(hass, entry, hass_ws_client, hass_read_only_access_token, command) -> None:
    ws = await hass_ws_client(hass, hass_read_only_access_token)
    await ws.send_json_auto_id({"type": f"strength_log/{command}"})
    assert (await ws.receive_json())["error"]["code"] == "unauthorized"


async def test_page_is_in_the_sidebar_and_a_reload_works(hass, entry, hass_client_no_auth, month) -> None:
    panel = hass.data[DATA_PANELS][PANEL_URL]
    assert panel.require_admin and panel.sidebar_title == "Сила"
    module = panel.config["_panel_custom"]["module_url"]
    client = await hass_client_no_auth()
    script = await client.get(module)
    assert script.status == 200 and "strength-log-panel" in await script.text()

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert PANEL_URL not in hass.data[DATA_PANELS]
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert PANEL_URL in hass.data[DATA_PANELS]
    assert (await (await send(client, month)).json())["stored"]


@pytest.mark.parametrize(
    ("where", "value"),
    [("maxPulse", "<img src=x>"), ("pulseDrop", "<b>"), ("pain", "yes")],
)
async def test_workout_fields_the_page_shows_are_typed(hass, entry, hass_client_no_auth, month, where, value) -> None:
    month["workouts"][0][where] = value
    response = await send(await hass_client_no_auth(), month)
    assert response.status == 400
    assert hass.data[DOMAIN].view()["workouts"] == []


@pytest.mark.parametrize(("where", "value"), [("sets", ["<img>"]), ("rest", "3"), ("validUntil", "later"), ("text", 5)])
async def test_next_workout_is_typed(hass, entry, hass_client_no_auth, month, where, value) -> None:
    month["next"][where] = value
    assert (await send(await hass_client_no_auth(), month)).status == 400


async def test_unknown_pulse_is_fine(hass, entry, hass_client_no_auth, month) -> None:
    month["workouts"][0] |= {"maxPulse": None, "pulseDrop": None}
    assert (await send(await hass_client_no_auth(), month)).status == 200


async def test_failed_write_is_not_reported_as_stored(hass, entry, hass_client_no_auth, month) -> None:
    client = await hass_client_no_auth()
    first = copy.deepcopy(month)
    first["workouts"] = first["workouts"][:1]
    await send(client, first)
    with patch.object(Store, "async_save"):
        response = await send(client, month)
    assert response.status == 500
    assert "stored" not in await response.json()
    assert len(hass.data[DOMAIN].view()["workouts"]) == 1
    assert (await send(client, month)).status == 200


async def test_address_never_reaches_the_log(hass, entry, hass_client_no_auth, month, caplog) -> None:
    client = await hass_client_no_auth()
    assert (await client.get(URL)).status == 405
    assert (await client.put(URL, json=month)).status == 405
    await client.post(URL, data=b"\xff")
    await client.post(URL, data=b"{}", headers={"Content-Type": "application/json; charset=nonsense"})
    assert (await client.post(URL, data=b"[" * 200_000)).status == 400
    with patch.object(TrainingLog, "async_merge", side_effect=RuntimeError):
        assert (await send(client, month)).status == 500
    # Home Assistant logs warnings and errors by default; its own debug lines do name the address
    seen = [r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING]
    assert seen
    assert not [m for m in seen if WEBHOOK_ID in m]


async def test_size_limit_holds_without_a_declared_size(hass, entry, hass_client_no_auth) -> None:
    async def chunks():
        for _ in range(5):
            yield b" " * 1024 * 1024

    assert (await (await hass_client_no_auth()).post(URL, data=chunks())).status == 413


async def test_workouts_are_ordered_by_time_not_by_text(hass, entry, hass_client_no_auth, month) -> None:
    early, late = month["workouts"][:2]
    early |= {"id": "early", "start": "2026-01-10T23:00:00+03:00", "end": "2026-01-10T23:30:00+03:00"}
    late |= {"id": "late", "start": "2026-01-10T21:00:00Z", "end": "2026-01-10T21:30:00Z"}
    month["workouts"] = [late, early]
    await send(await hass_client_no_auth(), month)
    assert [w["id"] for w in hass.data[DOMAIN].view()["workouts"]] == ["early", "late"]


async def test_every_accepted_time_can_be_read_back(hass, entry, hass_client_no_auth, month) -> None:
    client = await hass_client_no_auth()
    for start in ("2026-01-10 21:00Z", "2026-01-10T21:00:00.5+0200", "2026-01-10T21:00:00+02"):
        month["workouts"][0]["start"] = start
        assert (await send(client, month)).status in (200, 400)
        assert hass.data[DOMAIN].view() is not None


async def test_keys_from_the_sender_do_not_reach_the_log(hass, entry, hass_client_no_auth, month, caplog) -> None:
    month["body"] = {"weight\nfake line": {"2026-01-10": "heavy"}}
    response = await send(await hass_client_no_auth(), month)
    assert response.status == 400
    assert (await response.json())["at"].startswith("body/<key>")
    assert not [r for r in caplog.records if "fake line" in r.getMessage()]


def test_fixture_of_two_groups_is_what_its_script_makes(two_groups) -> None:
    assert two_groups == make_two_groups()


async def test_several_exercises_and_the_coming_workouts_are_stored(
    hass, entry, hass_client_no_auth, two_groups
) -> None:
    assert (await send(await hass_client_no_auth(), two_groups)).status == 200
    fresh = TrainingLog(hass)
    await fresh.async_load()
    view = fresh.view()
    assert view["coming"] == two_groups["coming"]
    assert [w["exercises"] for w in view["workouts"]] == [w["exercises"] for w in two_groups["workouts"]]
    assert [w["painAt"] for w in view["workouts"] if w["pain"]] == [["knee"]]


async def test_not_known_yet_and_as_many_as_possible_stay_different(hass, entry, hass_client_no_auth) -> None:
    coming = [{"date": "2026-01-12", "grip": "wide", "exercises": [{"name": "squat"}, {"name": "pushUp", "sets": []}]}]
    await send(await hass_client_no_auth(), {"version": 1, "workouts": [], "coming": coming})
    assert hass.data[DOMAIN].view()["coming"] == coming


async def test_each_report_replaces_the_coming_workouts(hass, entry, hass_client_no_auth, month, two_groups) -> None:
    client = await hass_client_no_auth()
    await send(client, two_groups)
    await send(client, two_groups | {"coming": two_groups["coming"][1:]})
    assert hass.data[DOMAIN].view()["coming"] == two_groups["coming"][1:]
    # An older app knows nothing about them, and its own plan must not be hidden by a stale one
    await send(client, month)
    assert "coming" not in hass.data[DOMAIN].view()
    assert hass.data[DOMAIN].view()["next"] == month["next"]


@pytest.mark.parametrize(
    "spoil",
    [
        lambda c: c.extend(c[:1]),  # six
        lambda c: c[0].pop("date"),
        lambda c: c[0].update(date="soon"),
        lambda c: c[0].pop("exercises"),
        lambda c: c[0].update(exercises=[]),
        lambda c: c[0]["exercises"][0].pop("name"),
        lambda c: c[0]["exercises"][0].update(name="x" * 65),
        lambda c: c[0]["exercises"][0].update(variant=5),
        lambda c: c[0]["exercises"][0].update(sets=["<b>"]),
        lambda c: c[0]["exercises"][0].update(sets=None),
        lambda c: c[0]["exercises"][0].update(rest=3601),
        lambda c: c[0]["exercises"][0].update(text="x" * 501),
    ],
)
async def test_coming_workouts_are_typed(hass, entry, hass_client_no_auth, two_groups, spoil) -> None:
    spoil(two_groups["coming"])
    response = await send(await hass_client_no_auth(), two_groups)
    assert response.status == 400
    assert (await response.json())["at"].startswith("coming")
    assert hass.data[DOMAIN].view()["workouts"] == []


@pytest.mark.parametrize("spoil", [{"painAt": "knee"}, {"painAt": [5]}, {"painAt": ["x" * 65]}])
async def test_place_of_pain_is_typed(hass, entry, hass_client_no_auth, month, spoil) -> None:
    month["workouts"][0] |= spoil
    assert (await send(await hass_client_no_auth(), month)).status == 400


async def test_log_written_by_0_1_1_loads_unchanged(hass, hass_storage, month) -> None:
    data = {
        "workouts": {w["id"]: w for w in month["workouts"]},
        "body": month["body"],
        "updated_at": "2026-12-24T18:00:00+00:00",
        "next": month["next"],
        "program": month["program"],
    }
    hass_storage[DOMAIN] = {"version": 1, "minor_version": 1, "key": DOMAIN, "data": copy.deepcopy(data)}
    log = TrainingLog(hass)
    await log.async_load()
    assert log.data == data
    assert log.view() == data | {"workouts": month["workouts"]}
