"""A small IoU tracker: matches each detection to the track it overlaps most."""

from dataclasses import dataclass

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

    def predicted(self) -> Box:
        """Where the box should be now, assuming it kept moving the same way."""
        step = self.missed + 1
        dx, dy = self.velocity[0] * step, self.velocity[1] * step
        x1, y1, x2, y2 = self.box
        return (x1 + dx, y1 + dy, x2 + dx, y2 + dy)


def _area(r: Box) -> float:
    return (r[2] - r[0]) * (r[3] - r[1])


def iou(a: Box, b: Box) -> float:
    width = min(a[2], b[2]) - max(a[0], b[0])
    height = min(a[3], b[3]) - max(a[1], b[1])
    if width <= 0 or height <= 0:
        return 0.0
    overlap = width * height
    return overlap / (_area(a) + _area(b) - overlap)


def center(box: Box) -> tuple[float, float]:
    return ((box[0] + box[2]) / 2, (box[1] + box[3]) / 2)


class IouTracker:
    """Greedy matching, best overlap first. O(T*D log(T*D)) per frame."""

    def __init__(self, min_iou: float = 0.2, max_missed: int = 15, min_hits: int = 3):
        self.min_iou = min_iou
        self.max_missed = max_missed
        self.min_hits = min_hits
        self.tracks: dict[int, Track] = {}
        self._next_id = 1

    def update(self, detections: list[Detection]) -> list[Track]:
        """Advance one frame and return confirmed tracks seen in it."""
        pairs = []
        for track in self.tracks.values():
            expected = track.predicted()
            for index, detection in enumerate(detections):
                if detection.cls == track.cls:
                    overlap = iou(expected, detection.box)
                    if overlap >= self.min_iou:
                        pairs.append((overlap, track.id, index))
        # Ties break on ids, so replaying the same frames gives the same tracks.
        pairs.sort(key=lambda p: (-p[0], p[1], p[2]))

        used_tracks: set[int] = set()
        used_detections: set[int] = set()
        for _, track_id, index in pairs:
            if track_id in used_tracks or index in used_detections:
                continue
            used_tracks.add(track_id)
            used_detections.add(index)
            self._match(self.tracks[track_id], detections[index])

        for track in list(self.tracks.values()):
            if track.id not in used_tracks:
                track.missed += 1
                if track.missed > self.max_missed:
                    del self.tracks[track.id]

        for index, detection in enumerate(detections):
            if index not in used_detections:
                self.tracks[self._next_id] = Track(self._next_id, detection.box, detection.cls, detection.confidence)
                self._next_id += 1

        return [t for t in self.tracks.values() if t.missed == 0 and t.hits >= self.min_hits]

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
        track.hits += 1
        track.missed = 0
