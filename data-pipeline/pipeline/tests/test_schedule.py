"""Daily order: scenarios.daily_schedule, plus the committed export staying in step with it."""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from pipeline import build, config, scenarios

START = date(2026, 12, 22)


def scen(n: int, pp: str = "", pk: str = "", season: int = 0, period: int = 3, score: tuple[int, int] = (1, 1),
         sid: str = "", clock: int = 100) -> dict:
    """Synthetic scenario; by default every n has its own teams, and seasons cycle."""
    return {"id": sid or f"s{n:03d}", "game": {"nhl_game_id": (season or 2010 + n % 16) * 1_000_000 + 30_000 + n},
            "pp": {"abbrev": pp or f"A{n}"}, "pk": {"abbrev": pk or f"B{n}"},
            "state": {"period": period, "clock_elapsed_s": clock, "score": {"pp": score[0], "pk": score[1]}}}


def order(scens: list[dict], curated: list[str]) -> list[str]:
    return [r["scenario_id"] for r in scenarios.daily_schedule(scens, curated, START)]


class TestDailySchedule(unittest.TestCase):
    def test_consecutive_dates_every_scenario_once_curated_spaced(self):
        pool = [scen(n) for n in range(60)]
        rows = scenarios.daily_schedule(pool, ["s005", "s001", "s009"], START)
        self.assertEqual(sorted(r["scenario_id"] for r in rows), sorted(s["id"] for s in pool))
        self.assertEqual(rows[0], {"date": "2026-12-22", "scenario_id": "s005"})
        self.assertEqual(rows[-1]["date"], "2027-02-19")
        ids = [r["scenario_id"] for r in rows]
        self.assertEqual([ids.index(i) for i in ("s005", "s001", "s009")], [0, 10, 19])

    def test_deterministic_whatever_the_input_order(self):
        pool = [scen(n) for n in range(40)]
        self.assertEqual(order(pool, ["s003"]), order(pool[::-1], ["s003"]))

    def test_seed_changes_the_order(self):
        pool = [scen(n) for n in range(40)]
        before = order(pool, [])
        with patch.object(config, "SCHEDULE_SEED", config.SCHEDULE_SEED + 1):
            self.assertNotEqual(order(pool, []), before)

    def test_no_team_or_season_on_consecutive_days_either_side(self):
        teams = ["T0", "T1", "T2", "T3", "T4", "T5", "T6"]
        pool = [scen(n, pp=teams[n % 7], pk=teams[(n * 3 + 1) % 7] if n % 7 != (n * 3 + 1) % 7 else "X",
                     season=2010 + n % 5) for n in range(70)]
        by_id = {s["id"]: s for s in pool}
        ids = order(pool, ["s000", "s001"])
        self.assertFalse([(a, b) for a, b in zip(ids, ids[1:]) if scenarios.schedule_clash(by_id[a], by_id[b])])

    def test_impossible_constraint_is_relaxed_not_dropped(self):
        pool = [scen(n, pp="BOS", season=2012) for n in range(5)]
        self.assertEqual(sorted(order(pool, ["s002"])), [s["id"] for s in pool])

    def test_late_and_close_first(self):
        pool = [scen(n, period=3 if n % 2 else 1) for n in range(80)]
        by_id = {s["id"]: s for s in pool}
        head = order(pool, [])[:config.LATE_CLOSE_FIRST_DAYS]
        self.assertTrue(all(scenarios.late_and_close(by_id[i]) for i in head))

    def test_late_and_close_boundaries(self):
        self.assertTrue(scenarios.late_and_close(scen(1, period=4, score=(2, 3))))
        self.assertFalse(scenarios.late_and_close(scen(1, period=3, score=(3, 1))))
        self.assertFalse(scenarios.late_and_close(scen(1, period=2, score=(1, 1))))

    def test_one_scenario_per_real_power_play(self):
        pool = [scen(n) for n in range(30)]
        copy = {**pool[4], "id": "famous"}
        ids = order([*pool, copy], ["famous"])
        self.assertNotIn("s004", ids)
        self.assertEqual(len(ids), len(pool))
        later = {**pool[4], "id": "later", "state": {**pool[4]["state"], "clock_elapsed_s": pool[4]["state"]["clock_elapsed_s"] + 30},
                 "real_outcome": {"end_t": 900}}
        first = {**pool[4], "real_outcome": {"end_t": 900}}
        kept = order([*(s for s in pool if s["id"] != "s004"), later, first], [])
        self.assertIn("s004", kept)
        self.assertNotIn("later", kept)

    def test_small_and_empty_pools(self):
        self.assertEqual(order([], ["gone"]), [])
        self.assertEqual(order([scen(1)], ["gone"]), ["s001"])           # curated id without a scenario
        self.assertEqual(order([scen(1), scen(2)], ["s002", "s001", "s002"]), ["s002", "s001"])  # gaps close
        self.assertEqual(order([scen(1), scen(2), scen(3)], ["s002", "s001"]), ["s002", "s003", "s001"])


class TestCommittedExport(unittest.TestCase):
    """The committed schedule.json is what daily_schedule produces from the committed scenarios."""

    def test_schedule_file_is_in_step(self):
        committed = json.loads((config.EXPORT_DIR / "schedule.json").read_text(encoding="utf-8"))
        pool = [json.loads(f.read_text(encoding="utf-8")) for f in (config.EXPORT_DIR / "scenarios").glob("*.json")]
        start = date.fromisoformat(committed[0]["date"])
        self.assertEqual(committed, scenarios.daily_schedule(pool, build.curated_order(), start))
        by_id = {s["id"]: s for s in pool}
        ids = [r["scenario_id"] for r in committed]
        self.assertEqual(sorted(ids), sorted(by_id))
        self.assertFalse([(a, b) for a, b in zip(ids, ids[1:]) if scenarios.schedule_clash(by_id[a], by_id[b])])


class TestReschedule(unittest.TestCase):
    def test_rewrites_the_schedule_and_index(self):
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stdout(io.StringIO()):
            out = Path(d)
            (out / "scenarios").mkdir()
            for n in range(3):
                (out / "scenarios" / f"s{n:03d}.json").write_text(json.dumps(scen(n)), encoding="utf-8")
            self.assertEqual(build.cmd_reschedule(START, out), 0)
            self.assertEqual(len(json.loads((out / "schedule.json").read_text(encoding="utf-8"))), 3)
            self.assertEqual(sorted(p.name for p in out.iterdir()), ["endless_index.json", "scenarios", "schedule.json"])

    def test_empty_export_is_refused_and_nothing_written(self):
        with tempfile.TemporaryDirectory() as d, contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(build.cmd_reschedule(START, Path(d)), 1)
            self.assertIn("nothing written", err.getvalue())
            self.assertFalse((Path(d) / "schedule.json").exists())


if __name__ == "__main__":
    unittest.main()
