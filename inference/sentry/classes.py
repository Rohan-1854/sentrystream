"""One set of label rules for VisDrone, UVH-26 and our own frames.

The ids stay those of VisDrone, so a trained model can keep learning, but fewer are used:
- 0 is any person on foot (VisDrone's "people" joins "pedestrian")
- 7 is an auto-rickshaw or other three-wheeler (VisDrone's two tricycle classes)
- 9 is a two-wheeler together with its rider, one box
"""

from .tracker import Detection, overlaps

NAMES = {0: "person", 1: "unused-1", 2: "bicycle", 3: "car", 4: "van", 5: "truck", 6: "unused-6", 7: "auto",
         8: "bus", 9: "motor"}
SAME = {1: 0, 6: 7}
RIDDEN = {2, 9}


def join_riders(found: list[Detection]) -> list[Detection]:
    """Apply the rules above: rename classes and merge each rider into the bike they sit on."""
    found = [Detection(d.box, SAME.get(d.cls, d.cls), d.confidence) for d in found]
    bikes = [d for d in found if d.cls in RIDDEN]
    people = [d for d in found if d.cls == 0]
    others = [d for d in found if d.cls not in RIDDEN and d.cls != 0]
    if not bikes or not people:
        return found
    boxes = [list(b.box) for b in bikes]
    on_foot = []
    shared = overlaps([p.box for p in people], [b.box for b in bikes])
    for person, row in zip(people, shared, strict=True):
        best = int(row.argmax())
        middle = (person.box[0] + person.box[2]) / 2
        bike = bikes[best].box
        # Riders overlap the bike clearly and sit above its middle; people walking past do not.
        if row[best] >= 0.15 and bike[0] <= middle <= bike[2] and person.box[1] <= bike[1] + 0.3 * (bike[3] - bike[1]):
            box = boxes[best]
            boxes[best] = [min(box[0], person.box[0]), min(box[1], person.box[1]),
                           max(box[2], person.box[2]), max(box[3], person.box[3])]
        else:
            on_foot.append(person)
    joined = [Detection(tuple(box), b.cls, b.confidence) for box, b in zip(boxes, bikes, strict=True)]
    return others + on_foot + joined
