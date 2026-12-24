"""Independent reference for test/geostationary.test.ts. Writes geostationary-reference.json next to this file.

Run (pinned environment: validation/requirements.txt; mpmath):
    python -I validation/reference/geostationary.py

Nothing here imports or calls rftk. The geometry uses other formulas than the code under test, at 40 digits: Earth-fixed
positions with the true longitudes, the elevation from the angle with the ellipsoid normal, the azimuth from the angle
between two vertical planes, the separation from the three sides of a triangle, and the skew from the normals of two planes.
"""
import json
import os

from mpmath import mp, mpf, sqrt, cos, sin, acos, pi, cbrt

mp.dps = 40
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "geostationary-reference.json")
RAD = pi / 180
F = 1 / mpf("298.257223563")  # WGS 84 flattening
A = mpf(6378137)
B = A * (1 - F)
RADIUS = mpf(42164170)
Z = (mpf(0), mpf(0), mpf(1))


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def norm(a):
    return sqrt(dot(a, a))


def angle(a, b):
    return acos(max(mpf(-1), min(mpf(1), dot(a, b) / norm(a) / norm(b)))) / RAD


def satellite(lon):
    return (RADIUS * cos(lon * RAD), RADIUS * sin(lon * RAD), mpf(0))


def site(lat, lon, h):
    """The point where the normal of the ellipsoid x^2/A^2 + y^2/A^2 + z^2/B^2 = 1 has this latitude, moved up by h."""
    up = (cos(lat * RAD) * cos(lon * RAD), cos(lat * RAD) * sin(lon * RAD), sin(lat * RAD))
    k = sqrt(A**2 * (up[0]**2 + up[1]**2) + B**2 * up[2]**2)
    return up, tuple(s**2 * u / k + h * u for s, u in zip((A, A, B), up))


def signed(value, reference):
    return value if reference >= 0 else -value


sites = [(mpf(a), mpf(b), mpf(c)) for a, b, c in
         [(0, 0, 0), ("44.5", "-72.5", 300), ("-33.9", "151.2", 50), ("65", "179", 0), ("5", "10", 4000), ("89", "0", 0)]]
offsets = [mpf(x) for x in ("-60", "-20", "-2", "0", "3", "35", "80")]
look, skew, separation = [], [], []
for lat, lon, h in sites:
    up, r = site(lat, lon, h)
    for off in offsets:
        s = satellite(lon + off)
        d = tuple(x - y for x, y in zip(s, r))
        case = {"lat": float(lat), "lon": float(lon), "h": float(h), "sat": float(lon + off)}
        if abs(lat) < 1 and off == 0:
            look.append({**case, "az": None, "el": 90.0, "range": float(norm(d))})
            continue
        vertical, meridian = cross(up, d), cross(up, Z)  # normals of the vertical planes through the satellite and north
        az = angle(vertical, meridian)
        look.append({**case, "az": float(az if off >= 0 else 360 - az), "el": float(90 - angle(up, d)), "range": float(norm(d))})
        skew.append({**case, "skew": float(signed(angle(vertical, cross(Z, d)), off))})
    for off, step in ((0, 2), (-20, 3), (35, mpf("0.1")), (-60, 90)):
        s1, s2 = satellite(lon + off), satellite(lon + off + step)
        d1, d2 = (norm(tuple(x - y for x, y in zip(s, r))) for s in (s1, s2))
        chord = 2 * RADIUS * sin(mpf(step) * RAD / 2)
        separation.append({"lat": float(lat), "lon": float(lon), "h": float(h), "sat1": float(lon + off), "sat2": float(lon + off + step),
                           "deg": float(acos((d1**2 + d2**2 - chord**2) / (2 * d1 * d2)) / RAD)})

with open(OUT, "w", newline="\n") as fh:
    json.dump({"radiusM": float(cbrt(mpf("3.986004418e14") / mpf("7.292115e-5") ** 2)), "look": look, "skew": skew,
               "separation": separation}, fh, indent=1)
    fh.write("\n")
print("wrote geostationary-reference.json", len(look), len(skew), len(separation))
