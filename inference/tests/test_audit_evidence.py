import hashlib
import json

import pytest

from audit_evidence import ROOT, SPLITS, WEIGHTS, audit, verify_weights


@pytest.fixture
def report():
    return json.loads((ROOT / "docs/model-comparison.json").read_text(encoding="utf-8-sig"))


def test_committed_evidence(report):
    summary = audit(report)
    assert summary["old"]["references"] == summary["new"]["references"] == 752
    assert summary["old"]["eligible_classes"] == 7


@pytest.mark.parametrize("value", [-1, 1.01, float("nan"), True, "0.8"])
def test_invalid_fraction(report, value):
    report["validation"][SPLITS[0]]["new"]["precision"] = value
    with pytest.raises(ValueError, match="precision"):
        audit(report)


def test_swapped_metrics(report):
    row = report["validation"][SPLITS[1]]["old"]
    row["map50"], row["map50_95"] = row["map50_95"], row["map50"]
    with pytest.raises(ValueError, match="metric ordering"):
        audit(report)


def test_wrong_mean(report):
    report["own_clips"]["new"]["map50_common_classes"] = 0.99
    with pytest.raises(ValueError, match="disagrees"):
        audit(report)


def test_same_total_different_labels(report):
    classes = report["own_clips"]["new"]["by_class"]
    classes["car"]["objects"] -= 1
    classes["bus"]["objects"] += 1
    with pytest.raises(ValueError, match="populations"):
        audit(report)


def test_impossible_counts(report):
    clip = next(iter(report["own_clips"]["old"]["clips"].values()))
    clip["found"] = clip["objects"] + 1
    with pytest.raises(ValueError, match="exceeds"):
        audit(report)


def test_checkpoint_identity(tmp_path):
    table = ""
    for name in WEIGHTS.values():
        data = name.encode()
        (tmp_path / name).write_bytes(data)
        table += f"| `{name}` | `{hashlib.sha256(data).hexdigest()}` |\n"
    assert set(verify_weights(tmp_path, table)) == set(WEIGHTS)
    with pytest.raises(ValueError, match="expected one"):
        verify_weights(tmp_path, table + table)
    (tmp_path / WEIGHTS["new"]).write_bytes(b"different")
    with pytest.raises(ValueError, match="mismatch"):
        verify_weights(tmp_path, table)


def test_altered_validation_mean(report):
    report["validation"][SPLITS[0]]["new"]["map50"] = 0.95
    with pytest.raises(ValueError, match="validation mAP50"):
        audit(report)
