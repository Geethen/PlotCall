"""Regression tests for inter-reader agreement.

A denominator error can silently produce a plausible percentage, so these tests
cover interpretability, duplicate readings and identifiers reused across batches.
"""
from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import label_rounds  # noqa: E402
from label_rounds import agreement  # noqa: E402


def frame(rows: list[dict]) -> pd.DataFrame:
    return pd.DataFrame(rows)


def row(point, expert, transition):
    return dict(batch_id="b", point_id=point, expert_id=expert,
                transition=transition)


def test_a_cannot_interpret_against_a_call_is_a_disagreement():
    """THE REGRESSION THIS FILE EXISTS FOR.

    `agreement` ran on `usable()`, which drops rows with no transition. So a
    point where one expert read `Nature -> Cropland` and the other said the
    imagery would not support a call was not a disagreement, not an agreement,
    and not a doubled point -- it left the denominator entirely.

    That is the most informative pair in the set: it is the one that says the
    two of them are not looking at the same evidence. And dropping it does not
    merely lose information, it biases the headline *upwards* -- on this fixture
    the old code reported 2 doubled points at 50%, against the true 3 at 33%.
    """
    df = frame([
        row("p1", "e1", "Nature -> Nature"),
        row("p1", "e2", "Nature -> Nature"),      # agree
        row("p2", "e1", "Nature -> Cropland"),
        row("p2", "e2", "Nature -> Nature"),      # disagree on the legend
        row("p3", "e1", "Nature -> Cropland"),
        row("p3", "e2", ""),                      # disagree on interpretability
    ])
    n, rate, dis = agreement(df)
    assert n == 3, "the cannot-interpret pair must be a doubled point"
    assert rate == pytest.approx(1 / 3)
    assert set(dis["point_id"]) == {"p2", "p3"}
    calls = dict(zip(dis["point_id"], dis["calls"]))
    assert "not interpretable" in calls["p3"], calls["p3"]


def test_both_saying_cannot_interpret_is_an_agreement():
    """The other side of it. Two people independently deciding the imagery will
    not support a call agree with each other, and that is worth knowing -- it
    points at the evidence rather than at the legend."""
    df = frame([
        row("p1", "e1", ""),
        row("p1", "e2", ""),
    ])
    n, rate, dis = agreement(df)
    assert n == 1
    assert rate == pytest.approx(1.0)
    assert dis.empty


def test_missing_transitions_read_the_same_as_empty_ones():
    """A sheet export gives `''` and a parquet round-trip gives NaN. They mean
    the same thing and must not split one point into two calls."""
    df = frame([
        row("p1", "e1", ""),
        row("p1", "e2", None),
    ])
    n, rate, _ = agreement(df)
    assert n == 1
    assert rate == pytest.approx(1.0)


def test_one_expert_reading_a_point_twice_is_not_agreement():
    """Counted on distinct EXPERTS, not on rows. A person who re-saves a point
    is one reading; treating it as two would let a single labeller manufacture a
    perfect agreement score over nothing."""
    df = frame([
        row("p1", "e1", "Nature -> Nature"),
        row("p1", "e1", "Nature -> Nature"),
    ])
    n, rate, _ = agreement(df)
    assert n == 0
    assert rate != rate          # NaN: there is nothing to report


def test_the_same_point_id_in_two_batches_is_two_points():
    """`build_label_batches.py` numbers points from `range(len(frame))`, so
    `p0000` exists in every batch. Grouping on point_id alone would collide two
    unrelated places into one agreement measurement."""
    df = frame([
        dict(batch_id="b1", point_id="p0", expert_id="e1",
             transition="Nature -> Nature"),
        dict(batch_id="b1", point_id="p0", expert_id="e2",
             transition="Nature -> Nature"),
        dict(batch_id="b2", point_id="p0", expert_id="e1",
             transition="Nature -> Cropland"),
        dict(batch_id="b2", point_id="p0", expert_id="e2",
             transition="Artificial -> Artificial"),
    ])
    n, rate, dis = agreement(df)
    assert n == 2
    assert rate == pytest.approx(0.5)
    assert set(dis["batch_id"]) == {"b2"}


def test_a_point_only_one_person_read_is_not_counted():
    df = frame([
        row("p1", "e1", "Nature -> Nature"),
        row("p2", "e2", "Nature -> Cropland"),
    ])
    n, rate, dis = agreement(df)
    assert n == 0
    assert rate != rate
    assert dis.empty


def test_a_one_date_campaign_is_reported_by_class(tmp_path, capsys):
    path = tmp_path / "one.csv"
    # class_2018 is another campaign's column in the same Sheet.
    path.write_text("campaign,batch_id,point_id,expert_id,class_2018,class_2024,channel\n"
                    "c,b,0012,e1,,1,\nc,b,0012,e2,,1,\nc,b,0013,e1,,,\n")
    frame = label_rounds.dedupe(label_rounds.read_files([path]))
    calls = label_rounds.fill_calls(frame)
    assert sorted(calls["transition"]) == ["", "1", "1"]
    assert "0012" in set(calls["point_id"])
    assert label_rounds.agreement(calls)[:2] == (1, 1.0)
    label_rounds.report(frame)
    out = capsys.readouterr().out
    assert "classes:" in out and "transition" not in out


def test_a_half_filled_two_date_row_is_not_a_call():
    frame = pd.DataFrame({"campaign": ["c", "c"], "class_2018": ["A", "A"],
                          "class_2024": ["", "B"], "transition": ["", "A -> B"]})
    assert list(label_rounds.fill_calls(frame)["transition"]) == ["", "A -> B"]


def test_audit_rows_are_reported_apart_from_the_round(capsys):
    def audit(point, blind, final, reason=""):
        return dict(row(point, "e1", final), is_change=0, assigned="A -> A|B -> B",
                    blind_transition=blind, mismatch_reason=reason)
    rows = frame([audit("p1", "A -> A", "A -> A"), audit("p2", "A -> B", "A -> A", "revised"),
                  audit("p3", "A -> B", "A -> B"),
                  dict(row("p4", "e1", "A -> A"), is_change=0)])
    kept, audited = label_rounds.split_audit(rows)
    assert list(kept.point_id) == ["p4"] and len(audited) == 3
    label_rounds.audit_report(audited)
    out = capsys.readouterr().out
    assert "1 blind calls (33.3%)" in out
    assert "revised" in out and "no reason given" in out


# ── one sample is (campaign, batch, point) ──────────────────────────────────
def test_the_same_ids_in_two_campaigns_are_not_a_second_reading():
    df = frame([dict(row("p1", "e1", "A"), campaign="one"),
                dict(row("p1", "e2", "B"), campaign="two")])
    assert agreement(df)[0] == 0


def test_a_missing_campaign_does_not_drop_the_row():
    df = frame([dict(row("p1", e, "A"), campaign=None) for e in ("e1", "e2")])
    assert agreement(df)[:2] == (1, 1.0)


def test_yield_counts_the_same_id_in_two_batches_as_two_samples():
    df = frame([dict(row("0", "e1", "A -> B"), channel="random", is_change=1),
                dict(row("0", "e1", "A -> C"), batch_id="b2", channel="random", is_change=1)])
    rate = label_rounds.yield_by_channel(df).loc["random"]
    assert rate["points_attempted"] == 2
    assert rate["A -> B"] == rate["A -> C"] == 0.5


def test_a_sample_its_readers_disagree_on_is_shared_between_their_calls():
    df = frame([dict(row("0", "e1", "A -> B"), channel="random", is_change=1),
                dict(row("0", "e2", "A -> C"), channel="random", is_change=1),
                dict(row("1", "e1", ""), channel="random", is_change="")])
    rate = label_rounds.yield_by_channel(df).loc["random"]
    assert rate["points_attempted"] == 2
    assert rate["A -> B"] == rate["A -> C"] == 0.25


def test_the_newest_call_wins_by_time_and_not_by_spelling():
    df = frame([dict(row("0", "e1", "new"), labelled_at="2026-02-02T10:00:00.500Z"),
                dict(row("0", "e1", "old"), labelled_at="2026-02-02T10:00:00Z"),
                dict(row("0", "e1", "undated"), labelled_at="")])
    assert list(label_rounds.dedupe(df)["transition"]) == ["new"]


def test_pooled_campaigns_are_said_to_be_pooled(capsys):
    df = frame([dict(row("0", "e1", "A"), campaign=c, is_change=0, channel="random")
                for c in ("one", "two")])
    label_rounds.report(df)
    out = capsys.readouterr().out
    assert "2 distinct points" in out and "one / b" in out and "--campaign" in out
