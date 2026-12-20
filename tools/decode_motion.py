#!/usr/bin/env python3
"""Read opt-in v1 studio motion from private JSONL logs, with no dependencies.

Run python3 tools/decode_motion.py LOG... to audit coverage. For offline
training use records() to stream (mark, trace) pairs. Preserve the session
and transition for grouping. A note needs interpretation before training.
Only use inputs up to the decision time when predicting a future outcome.
"""
import base64
import binascii
import collections
import json
import math
import struct
import sys

FIELDS = """sensorGain sensorAngle sensorDistance globalForceMult drag strafePower
axialForce lateralForce sensorAngleJitter sensorDistanceJitter trailPersistence
trailDiffusion mutationScale mutationSeed cohorts colorSensitivity colorOffset
hazardRate trailWeight boundaryConditions""".split()


def packet(encoded, length):
    if not isinstance(encoded, str) or len(encoded) != (length + 2) // 3 * 4:
        raise ValueError("wrong packet size")
    raw = base64.b64decode(encoded, validate=True)
    if len(raw) != length:
        raise ValueError("wrong decoded size")
    return raw


def controller(encoded):
    values = struct.unpack("<100f", packet(encoded, 400))
    if not all(map(math.isfinite, values)):
        raise ValueError("nonfinite controller")
    return dict(zip(FIELDS, values[80:]), rule=values[:80])


def particles(encoded, width, height):
    """64 fixed slots. Values are x/y from the canvas origin in pixels,
    stored velocity in pixels per step, and the local trail vector in
    physical units. Velocity omits direct strafe. Compare positions too.
    None masks dead or invalid slots. A slot can respawn between samples.
    """
    rows = struct.iter_unpack("<hheeee", packet(encoded, 64 * 12))
    return [
        None if min(x, y) == -32768 or not all(map(math.isfinite, (vx, vy, tx, ty)))
        else ((1 + x / 32767) * width / 2, (1 + y / 32767) * height / 2,
              vx, vy, tx / 512, ty / 512)
        for x, y, vx, vy, tx, ty in rows
    ]


def decode(motion):
    """Decode a single sampled mark. Times are milliseconds before the tap."""
    if motion["version"] != 1 or motion["state"] != "sampled":
        raise ValueError("not a v1 sample")
    width, height = motion["canvas"]
    count = motion["count"]
    if not all(type(i) is int and i > 0 for i in (width, height, count)):
        raise ValueError("invalid shape")
    if not 1 <= len(motion["goals"]) <= len(motion["frames"]) <= 30:
        raise ValueError("invalid number of frames or targets")
    goals = [controller(g) for g in motion["goals"]]
    frames = []
    last_tick, last_ago = -1, 6001
    for f in motion["frames"]:
        tick, ago, goal = f["tick"], f["ago"], f["goal"]
        if not (type(tick) is int and type(ago) is int and type(goal) is int
                and tick > last_tick and 0 <= ago < last_ago and 0 <= goal < len(goals)):
            raise ValueError("invalid sample order, age or goal")
        frames.append(dict(f, current=controller(f["current"]), goal=goals[goal],
                           bodies=particles(f["bodies"], width, height)))
        last_tick, last_ago = tick, ago
    return dict(canvas=(width, height), count=count, tappedAt=motion["tappedAt"],
                slots=[(2 * k + 1) * count // 128 for k in range(64)], frames=frames)


def records(paths, stats=None):
    """Skip retries, legacy marks and malformed rows. Do not treat a
    single frame as evidence of a transition or unmarked times as likes.
    """
    if stats is None:
        stats = collections.Counter()
    seen = set()
    for path in paths:
        with open(path, "rb") as stream:
            for line in stream:
                try:
                    mark = json.loads(line)
                    if mark["type"] != "mark" or "motion" not in mark:
                        continue
                    key = mark["sid"], mark["seq"]
                    if key in seen:
                        stats["retries"] += 1
                        continue
                    motion = mark["motion"]
                    if motion["state"] in ("warming", "unavailable"):
                        stats[motion["state"]] += 1
                        continue
                    trace = decode(motion)
                except (KeyError, TypeError, ValueError, OverflowError, binascii.Error, struct.error):
                    stats["invalid"] += 1
                    continue
                seen.add(key)
                frames = trace["frames"]
                stats["sampled"] += 1
                if len(frames) == 1:
                    stats["single_frame"] += 1
                if frames[0]["ago"] - frames[-1]["ago"] >= 5000:
                    stats["five_seconds_or_more"] += 1
                if frames[-1]["ago"] > 500:
                    stats["last_frame_over_500ms_old"] += 1
                yield mark, trace


if __name__ == "__main__":
    if not sys.argv[1:]:
        sys.exit("usage: python3 tools/decode_motion.py LOG...")
    counts = collections.Counter()
    for _, _trace in records(sys.argv[1:], counts):
        pass
    print(json.dumps(dict(counts), sort_keys=True))
