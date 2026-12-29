"""Follows objects from frame to frame.

Built on overlap matching, with four additions for drone video:
- boxes are enlarged before comparing, because tiny boxes stop overlapping after a small move
- uncertain detections may continue an existing track but never start one (the ByteTrack idea)
- similar classes can share a track, and the track takes the class seen with most confidence
- a new track starts with the typical motion of the others, which is mostly the camera moving
"""

from dataclasses import dataclass, field
from statistics import median

import numpy as np

Box = tuple[float, float, float, float]  # x1, y1, x2, y2


@dataclass(frozen=True)
class Detection:
    box: Box
    cls: int
    confidence: float


@dataclass
class Track:
    id: int
    box: Box
    cls: int
    confidence: float
    velocity: tuple[float, float] = (0.0, 0.0)
    hits: int = 1
    missed: int = 0
    votes: dict[int, float] = field(default_factory=dict)

    def predicted(self) -> Box:
        """Where the box should be now, assuming it kept moving the same way."""
        step = self.missed + 1
        dx, dy = self.velocity[0] * step, self.velocity[1] * step
        x1, y1, x2, y2 = self.box
        return (x1 + dx, y1 + dy, x2 + dx, y2 + dy)


def overlaps(a: list[Box], b: list[Box], grow: float = 0.0) -> np.ndarray:
    """IoU of every box in `a` with every box in `b`, after enlarging each side by `grow` of its size."""

    def prepare(boxes: list[Box]) -> np.ndarray:
        array = np.asarray(boxes, dtype=np.float64).reshape(-1, 4)
        extra = (array[:, 2:] - array[:, :2]) * grow
        return np.hstack([array[:, :2] - extra, array[:, 2:] + extra])

    one, two = prepare(a), prepare(b)
    low = np.maximum(one[:, None, :2], two[None, :, :2])
    high = np.minimum(one[:, None, 2:], two[None, :, 2:])
    shared = np.prod(np.clip(high - low, 0, None), axis=2)
    area_one, area_two = (np.prod(x[:, 2:] - x[:, :2], axis=1) for x in (one, two))
    total = area_one[:, None] + area_two[None, :] - shared
    return np.divide(shared, total, out=np.zeros_like(shared), where=total > 0)


def iou(a: Box, b: Box) -> float:
    return float(overlaps([a], [b])[0, 0])


def center(box: Box) -> tuple[float, float]:
    return ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)


# VisDrone classes that the model often confuses with each other.
VISDRONE_GROUPS = {0: 0, 1: 0, 2: 1, 9: 1, 6: 2, 7: 2, 3: 3, 4: 3, 5: 3, 8: 3}


class IouTracker:
    """Greedy matching, best overlap first."""

    def __init__(self, min_overlap: float = 0.15, grow: float = 0.15, max_missed: int = 24, min_hits: int = 3,
                 sure: float = 0.35, double: float = 0.6, groups: dict[int, int] | None = None):
        self.min_overlap = min_overlap
        self.grow = grow
        self.max_missed = max_missed
        self.min_hits = min_hits
        self.sure = sure
        self.double = double
        self.groups = groups or {}
        self.tracks: dict[int, Track] = {}
        self._next_id = 1

    def update(self, detections: list[Detection]) -> list[Track]:
        """Advance one frame and return confirmed tracks seen in it."""
        detections = self._without_doubles(detections)
        sure = [d for d in detections if d.confidence >= self.sure]
        unsure = [d for d in detections if d.confidence < self.sure]

        waiting = list(self.tracks.values())
        waiting, new = self._pair(waiting, sure)
        # Only established tracks may use uncertain boxes, or noise would keep noise alive.
        settled = [t for t in waiting if t.hits >= self.min_hits]
        missing, _ = self._pair(settled, unsure)
        for track in [t for t in waiting if t.hits < self.min_hits] + missing:
            track.missed += 1
            if track.missed > self.max_missed or (track.hits < self.min_hits and track.missed > 2):
                del self.tracks[track.id]

        moving = [t.velocity for t in self.tracks.values() if t.hits >= self.min_hits and t.missed == 0]
        drift = (median(v[0] for v in moving), median(v[1] for v in moving)) if len(moving) >= 5 else (0.0, 0.0)
        for d in new:
            self.tracks[self._next_id] = Track(
                self._next_id, d.box, d.cls, d.confidence, velocity=drift, votes={d.cls: d.confidence}
            )
            self._next_id += 1

        return [t for t in self.tracks.values() if t.missed == 0 and t.hits >= self.min_hits]

    def _without_doubles(self, detections: list[Detection]) -> list[Detection]:
        """Keep the surest box where the model reports one object twice, such as car and van."""
        if len(detections) < 2:
            return detections
        order = sorted(range(len(detections)), key=lambda i: (-detections[i].confidence, i))
        ranked = [detections[i] for i in order]
        same = overlaps([d.box for d in ranked], [d.box for d in ranked]) >= self.double
        groups = np.array([self._group(d.cls) for d in ranked])
        same &= groups[:, None] == groups[None, :]
        np.fill_diagonal(same, False)
        dropped = np.zeros(len(ranked), dtype=bool)
        for i in np.flatnonzero(same.any(axis=1)):  # most boxes have no double, so this is short
            if not dropped[i]:
                dropped[i + 1 :] |= same[i, i + 1 :]
        return [d for d, gone in zip(ranked, dropped.tolist(), strict=True) if not gone]

    def _group(self, cls: int) -> int:
        return self.groups.get(cls, 1000 + cls)

    def _pair(self, tracks: list[Track], detections: list[Detection]) -> tuple[list[Track], list[Detection]]:
        """Match and update. Returns the tracks and detections left over."""
        if not tracks or not detections:
            return tracks, detections
        scores = overlaps([t.predicted() for t in tracks], [d.box for d in detections], self.grow)
        same = np.equal.outer([self._group(t.cls) for t in tracks], [self._group(d.cls) for d in detections])
        rows, columns = np.nonzero((scores >= self.min_overlap) & same)
        # Ties break on position, so replaying the same frames gives the same tracks.
        order = np.lexsort((columns, rows, -scores[rows, columns]))
        used_tracks: set[int] = set()
        used_detections: set[int] = set()
        for row, column in zip(rows[order].tolist(), columns[order].tolist(), strict=True):
            if row not in used_tracks and column not in used_detections:
                used_tracks.add(row)
                used_detections.add(column)
                self._match(tracks[row], detections[column])
        return (
            [t for i, t in enumerate(tracks) if i not in used_tracks],
            [d for i, d in enumerate(detections) if i not in used_detections],
        )

    @staticmethod
    def _match(track: Track, detection: Detection) -> None:
        (old_x, old_y), (new_x, new_y) = center(track.box), center(detection.box)
        frames = track.missed + 1
        # Smooth the velocity so one jittery box does not throw the prediction off.
        track.velocity = (
            0.6 * track.velocity[0] + 0.4 * (new_x - old_x) / frames,
            0.6 * track.velocity[1] + 0.4 * (new_y - old_y) / frames,
        )
        track.box, track.confidence = detection.box, detection.confidence
        track.votes[detection.cls] = track.votes.get(detection.cls, 0.0) + detection.confidence
        track.cls = max(track.votes, key=lambda c: (track.votes[c], -c))
        track.hits += 1
        track.missed = 0
