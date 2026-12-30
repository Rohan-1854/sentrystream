"""The browser version is tested against this file, so it must match the current Python tracker."""

import json

from browser_reference import OUT, reference


def test_reference_is_up_to_date():
    assert json.loads(OUT.read_text(encoding="utf-8")) == json.loads(json.dumps(reference()))
