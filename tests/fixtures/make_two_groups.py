"""Makes `two_groups.json`: a month of made-up workouts in two muscle groups, the way the phone reports them.

    python3 tests/fixtures/make_two_groups.py > tests/fixtures/two_groups.json
    python3 tests/fixtures/make_two_groups.py --today "$(date +%F)" > report.json  # to look at in scripts/dev_ha.sh

A rolling cycle: back and abs, chest and legs, a day of rest. Every number comes from the formulas below.
"""

from __future__ import annotations

import argparse
import json
from datetime import date, timedelta
from typing import Any

TODAY = date(2026, 3, 31)
CYCLES = 10
PROGRAM = [[3 + n // 5 + (5 - i if n % 5 >= i else 4 - i) for i in range(5)] for n in range(30)]


def spread(total: int, sets: int) -> list[int]:
    """Reps of a workout over its sets, the bigger sets first."""
    return [(total + sets - 1 - i) // sets for i in range(sets)]


def exercise(name: str, plan: list[int], variant: str | None = None, missed: int = 0) -> dict[str, Any]:
    done = [*plan[:-1], plan[-1] - missed]
    return {"name": name, "test": False, "plan": plan, "sets": done} | ({"variant": variant} if variant else {})


def report(today: date = TODAY) -> dict[str, Any]:
    first = today - timedelta(days=3 * CYCLES + 1)
    workouts: list[dict[str, Any]] = []

    def add(day: date, *exercises: dict[str, Any], **more: Any) -> None:
        n = len(workouts) + 1
        workouts.append(
            {
                # Zeros in front: tools/hygiene_check.py takes such ids for examples
                "id": f"00000000-0000-0000-0000-{n:012d}",
                "start": f"{day}T16:00:00Z",
                "end": f"{day}T16:40:00Z",
                "exercises": list(exercises),
                "maxPulse": 141 + n * 7 % 19,
                "pulseDrop": 21 + n * 5 % 9,
                "pain": False,
            }
            | more
        )

    add(first, {"name": "pullUp", "test": True, "plan": [], "sets": [7, 5, 4, 2]})
    for n in range(CYCLES):
        # In the middle of the month both get harder, and the reps start lower again
        knees, easy = n < 4, n < 5
        push = spread(34 + 3 * n if easy else 30 + 3 * (n - 5), 4)
        squat = spread(52 + 2 * n, 4)
        add(
            first + timedelta(days=3 * n + 1),
            exercise("pushUp", push, "knees" if easy else "regular", missed=n == 8),
            exercise("squat", squat, "regular"),
            **({"pain": True, "painAt": ["knee"]} if n == 6 else {}),
        )
        add(
            first + timedelta(days=3 * n + 3),
            exercise("pullUp", PROGRAM[n], missed=n in (4, 9)),
            exercise("kneeRaise", spread(24 + 2 * n if knees else 20 + n, 3), "knees" if knees else "chest"),
        )

    last = first + timedelta(days=3 * CYCLES)
    pull = {"sets": PROGRAM[CYCLES - 1], "rest": 210, "text": "Повторюємо: минулого разу забракло одного"}
    chest = {"name": "pushUp", "variant": "regular"}, {"name": "squat", "variant": "regular"}
    back = {"name": "pullUp"}, {"name": "kneeRaise", "variant": "chest"}
    return {
        "version": 1,
        "workouts": workouts,
        "deleted": [],
        "coming": [
            {
                "date": f"{last + timedelta(days=1)}",
                "exercises": [
                    chest[0] | {"sets": [12, 11, 11, 11], "rest": 120, "text": "На один повтор більше"},
                    chest[1] | {"sets": [18, 18, 18, 18], "rest": 120},
                ],
            },
            {
                "date": f"{last + timedelta(days=3)}",
                "exercises": [back[0] | pull, back[1] | {"sets": [10, 10, 10], "rest": 120}],
            },
            {"date": f"{last + timedelta(days=4)}", "exercises": list(chest)},
            {"date": f"{last + timedelta(days=6)}", "exercises": list(back)},
            {"date": f"{last + timedelta(days=7)}", "exercises": list(chest)},
        ],
        "next": {
            "date": f"{last + timedelta(days=3)}",
            "validUntil": f"{last + timedelta(days=14)}",
            "exercise": "pullUp",
        }
        | pull,
        "program": {"rows": PROGRAM, "next": CYCLES - 1},
        "body": {
            "weight": {f"{first + timedelta(days=4 * i)}": 80.4 - 0.2 * i + 0.3 * (i % 3) for i in range(8)},
            "waist": {f"{first + timedelta(days=7 * i)}": 88 - 0.5 * (i // 2) for i in range(5)},
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--today", type=date.fromisoformat, default=TODAY)
    print(json.dumps(report(parser.parse_args().today), ensure_ascii=False, separators=(",", ":")))
