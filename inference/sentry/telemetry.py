"""Simulated drone telemetry and flat-ground positioning.

The videos carry no GPS data. Positions made here are for demonstration only.
"""

import math
from dataclasses import dataclass

METRES_PER_DEGREE = 111_320.0


@dataclass(frozen=True)
class Telemetry:
    lat: float
    lon: float
    altitude: float  # metres above ground
    heading: float  # degrees clockwise from north
    simulated: bool = True


class SimulatedFlight:
    """A slow circle around a home point, fully determined by the video time."""

    def __init__(self, lat: float, lon: float, altitude: float = 60.0, radius: float = 40.0, period: float = 240.0):
        self.lat, self.lon, self.altitude = lat, lon, altitude
        self.radius, self.period = radius, period

    def at(self, seconds: float) -> Telemetry:
        angle = 2 * math.pi * seconds / self.period
        north, east = self.radius * math.cos(angle), self.radius * math.sin(angle)
        lat, lon = offset(self.lat, self.lon, north, east)
        return Telemetry(lat, lon, self.altitude, (math.degrees(angle) + 90) % 360)


def offset(lat: float, lon: float, north: float, east: float) -> tuple[float, float]:
    return lat + north / METRES_PER_DEGREE, lon + east / (METRES_PER_DEGREE * math.cos(math.radians(lat)))


def locate(x: float, y: float, width: int, height: int, t: Telemetry, fov: float = 78.0) -> tuple[float, float]:
    """Ground position of a pixel for a camera pointing straight down over flat ground."""
    metres_per_pixel = 2 * t.altitude * math.tan(math.radians(fov) / 2) / width
    right, forward = (x - width / 2) * metres_per_pixel, (height / 2 - y) * metres_per_pixel
    h = math.radians(t.heading)
    return offset(
        t.lat, t.lon, forward * math.cos(h) - right * math.sin(h), forward * math.sin(h) + right * math.cos(h)
    )
