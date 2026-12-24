"""The hygiene check: no webhook address, no real host and no real workouts in git. All values here are made up."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from tools.hygiene_check import check_files, main

FIXTURE = Path(__file__).parents[1] / "fixtures/month.json"
HOST = "home.example.net"
WEBHOOK_ID = "0123456789abcdef" * 4  # put together here, so that this file passes the check itself


def kinds(path: Path, text: str, deny: set[str] | None = None) -> list[tuple[int, str]]:
    path.write_text(text)
    return [(line, kind) for _, line, kind in check_files([path], deny or set())]


def test_flags_a_webhook_id(tmp_path: Path) -> None:
    assert kinds(tmp_path / "a", f'x\n"webhook_id": "{WEBHOOK_ID}"\n') == [(2, "a webhook id")]


@pytest.mark.parametrize("slash", ["/", "%2F"])
def test_flags_a_webhook_address_plain_and_from_the_qr_link(tmp_path: Path, slash: str) -> None:
    address = slash.join(["", "api", "webhook", "my-own-name"])
    assert kinds(tmp_path / "a", f"https:{address}") == [(1, "a webhook address")]


def test_placeholders_and_other_hashes_pass(tmp_path: Path) -> None:
    text = f"/api/webhook/<secret> /api/webhook/{{WEBHOOK_ID}} /api/webhook/{'0' * 64} sha512 {'ab' * 64} {'f' * 64}"
    assert kinds(tmp_path / "a", text) == []


def test_flags_remote_access_hosts(tmp_path: Path) -> None:
    assert kinds(tmp_path / "a", "https://abc" + ".ui.nabu.casa") == [(1, "a remote access host")]


def test_flags_denied_values_in_any_case_and_despite_the_marker(tmp_path: Path) -> None:
    found = kinds(tmp_path / "a", "https://Home.Example.NET/  # hygiene: allow", {HOST})
    assert found == [(1, "a value from .hygiene-deny")]


def test_the_marker_allows_what_only_looks_like_an_id(tmp_path: Path) -> None:
    assert kinds(tmp_path / "a", f"digest {WEBHOOK_ID}  # hygiene: allow") == []


def test_the_made_up_fixture_passes_only_unchanged(tmp_path: Path) -> None:
    assert check_files([FIXTURE], set()) == []
    report = json.loads(FIXTURE.read_text())
    report["workouts"][0]["exercises"][0]["sets"] = [9]
    assert kinds(tmp_path / "export.json", json.dumps(report)) == [(1, "workouts from a phone")]
    assert kinds(tmp_path / "in-a-string.json", json.dumps(json.dumps(report))) == [(1, "workouts from a phone")]


def test_main_names_the_place_but_not_the_value(tmp_path: Path, monkeypatch, capsys) -> None:
    (tmp_path / ".hygiene-deny").write_text(f"# my server\n{HOST}\n\n")
    bad = tmp_path / "d.txt"
    bad.write_text(f"open https://{HOST}\n")
    good = tmp_path / "e.txt"
    good.write_text("nothing here\n")
    monkeypatch.chdir(tmp_path)
    assert main([str(good)]) == 0
    assert main([str(good), str(bad)]) == 1
    out = capsys.readouterr().out
    assert "d.txt:1" in out and HOST not in out


def test_main_needs_the_deny_file_except_in_ci(tmp_path: Path, monkeypatch, capsys) -> None:
    (tmp_path / ".hygiene-deny").write_text("# nothing yet\n")
    monkeypatch.chdir(tmp_path)
    monkeypatch.delenv("CI", raising=False)
    assert main([]) == 1
    assert ".hygiene-deny has no values" in capsys.readouterr().out
    monkeypatch.setenv("CI", "true")
    assert main([]) == 0
