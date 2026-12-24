"""The sound checkpoint.

    python scripts/sound-checkpoint/check.py            measure, fix copies, write the list
    python scripts/sound-checkpoint/check.py --dry      measure and report only

Originals are only ever read. Fixed copies go to server/Assets/approved/, and
the one list the app plays from is server/data/approved-sounds.json. Only files
that ship with the app can be on it, so the live site has every sound this
computer has.
"""
import collections
import hashlib
import json
import os
import shutil
import sys
import time
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
sys.dont_write_bytecode = True
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt

import judge
import measure
import sources

COPIES = "server/Assets/approved"
LIST = "server/data/approved-sounds.json"
REPORT = "server/data/sound-checkpoint-report.json"
WORKERS = max(2, (os.cpu_count() or 4) // 2)


def look(s):
    try:
        return dict(s, **examine(s["path"], s.get("midi")))
    except Exception as e:  # noqa: BLE001 - any failure to read is the finding
        return dict(s, error=repr(e)[:160])


def examine(path, midi=None):
    m = measure.measure(path, midi)
    if midi is not None and not m.get("silent"):
        y, sr = measure.load(path)
        x, r = measure.tone(y.mean(1), sr, m["cut"] / 1000)
        tries = {0, 12, 24, -12, m["ladder"]} | ({round(m["period"])} if m["period"] is not None else set())
        m["cents"] = {str(d): measure.cents_off(x, r, midi + d) for d in tries}
        m["grounded"] = {str(d): measure.has_ground_tone(x, r, midi + d) for d in tries}
    return m


def resample(y, ratio):
    """Play `ratio` times faster, by cubic interpolation, below the audible fold."""
    p = np.arange(int(len(y) / ratio)) * ratio
    k = p.astype(int)
    t = (p - k)[:, None]
    at = lambda i: y[np.clip(i, 0, len(y) - 1)]
    a, b, c, d = at(k - 1), at(k), at(k + 1), at(k + 2)
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))


def render(y, sr, e):
    y = y.astype("f8")
    if e.get("dc"):
        y = y - y.mean(0)
    if e.get("highpass"):
        y = sosfiltfilt(butter(4, e["highpass"], "high", fs=sr, output="sos"), y, axis=0)
    if e.get("cut"):
        y = y[round(e["cut"] * sr / 1000):].copy()
        n = min(len(y), round(0.003 * sr))
        y[:n] *= np.linspace(0, 1, n)[:, None]
    if e.get("keep"):
        y = y[: round((e["keep"]) * sr / 1000)].copy()
        n = min(len(y), round(0.012 * sr))
        y[-n:] *= np.linspace(1, 0, n)[:, None]
    if e.get("shift") or e.get("cents"):
        y = resample(y, 2 ** ((e.get("shift", 0) * 100 - e.get("cents", 0)) / 1200))
    if e.get("length"):
        n = round(e["length"] * sr)
        cut = len(y) > n
        y = np.vstack([y[:n], np.zeros((max(0, n - len(y)), y.shape[1]))])
        if cut:
            f = round(0.006 * sr)
            y[-f:] *= np.linspace(1, 0, f)[:, None]
    gain = 10 ** (e.get("gain", 0) / 20)
    peak = np.abs(y).max(initial=0)
    if gain > 1 and peak * gain > 0.944:
        gain = max(1.0, 0.944 / peak)
    y = y * gain
    peak = np.abs(y).max(initial=0)
    return y / peak * 0.98 if peak > 0.98 else y


def copy_path(path):
    return f"{COPIES}/{os.path.splitext(path)[0]}.flac"


def save(y, sr, out):
    os.makedirs(os.path.dirname(out), exist_ok=True)
    sf.write(out, y, sr, subtype="PCM_16")


def shortfalls(r, m):
    """What the copy still gets wrong, and the edit that would finish the job."""
    e, left, more = r["edit"], [], {}
    if r["kind"] in ("note", "hit") and e.get("cut", 0) and e["cut"] < 60 and m["cut"] > judge.MAX_LATE_MS:
        left.append("still starts late")
        more["cut"] = min(60, e["cut"] + m["cut"])
    if "cents" in e:
        c = m["cents"].get("0")
        if c is None or abs(c) > judge.MAX_CENTS:
            left.append("still out of tune")
            more["cents"] = e["cents"] + (c or 0)
    if "keep" in e and m["extra"]:
        left.append("still more than one hit")
    if "length" in e and abs(m["dur"] - e["length"]) > 0.002:
        left.append("still not on the bar")
    return left, more


def make_copy(r):
    """Fix a copy, put the copy through the same checks, and try once more if it fails."""
    out, edit = copy_path(r["path"]), dict(r["edit"])
    try:
        y, sr = measure.load(r["path"])
        for attempt in range(3):
            save(render(y, sr, edit), sr, out)
            left, more = shortfalls(dict(r, edit=edit), examine(out, r.get("true")))
            if not left or not more:
                break
            edit.update(more)
        if left:
            os.remove(out)
        return left, edit
    except Exception as e:  # noqa: BLE001
        return [f"could not be fixed: {e!r}"[:120]], edit


def stand_in(job):
    """A rejected note is replaced by its nearest approved neighbour, moved to pitch."""
    target, source, edit, semis = job
    y, sr = measure.load(source)
    save(render(y, sr, {"shift": semis, **edit}), sr, copy_path(target))
    return target, copy_path(target)


def digest(path):
    with open(path, "rb") as fh:
        return hashlib.sha1(fh.read()).hexdigest()[:12]


def main():
    began, dry = time.time(), "--dry" in sys.argv
    found = sources.all_sources()
    with ProcessPoolExecutor(WORKERS) as pool:
        rows = judge.judge(list(pool.map(look, found, chunksize=12)))
        todo = [r for r in rows if r["verdict"] == "fixed" and r.get("edit") and r["live"]]
        if not dry:
            shutil.rmtree(COPIES, ignore_errors=True)
            for r, (left, _) in zip(todo, pool.map(make_copy, todo, chunksize=6)):
                if left:
                    judge.reject(r, left[0])
                else:
                    r["file"] = copy_path(r["path"])
            jobs = []
            for r in rows:
                if r["verdict"] != "rejected" or r["kind"] != "note" or not r["live"]:
                    continue
                near = [x for x in rows if x.get("instrument") == r["instrument"] and x["live"] and x["verdict"] != "rejected"]
                if near:
                    n = min(near, key=lambda x: abs(x["true"] - r["midi"]))
                    jobs.append((r["path"], n.get("file", n["path"]), {}, r["midi"] - n["true"]))
            made = dict(pool.map(stand_in, jobs))
            for r in rows:
                if r["path"] in made:
                    r["standIn"] = made[r["path"]]
    report(rows, time.time() - began)
    if dry:
        return rows
    entries = {}
    for r in sorted(rows, key=lambda r: r["path"]):
        if not r["live"]:
            continue
        e = {"verdict": r["verdict"], "kind": r["kind"]}
        if r.get("why"):
            e["why"] = r["why"]
        if r["verdict"] == "rejected":
            if "standIn" in r:
                e["standIn"] = r["standIn"]
        else:
            e["file"] = r.get("file", r["path"])
            e["sha"] = digest(e["file"])
            e["bytes"] = os.path.getsize(e["file"])
        if r["kind"] == "note":
            e["instrument"], e["midi"] = r["instrument"], r.get("true", r["midi"])
        if r["kind"] == "hit":
            e["role"] = r["role"]
        entries[r["path"]] = e
    with open(LIST, "w", encoding="utf8", newline="\n") as fh:
        json.dump({"sounds": entries}, fh, indent=0, sort_keys=True)
        fh.write("\n")
    size = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(COPIES) for f in fs)
    print(f"fixed copies: {size / 1e6:.0f} MB")
    return rows


def family(path):
    for start, label in (("client/public/soundfonts", "Backup instruments"), ("audio/loops/S", "Real instruments"), ("audio/loops/V", "Real instruments"),
                         ("server/Assets/neumann-bass", "Recorded bass"), ("server/Assets/organism-kits", "Band drum kit"), ("server/Assets/drums", "Band drum kit"),
                         ("server/Assets/loop", "Loops"), ("audio/samples", "Sample library"), ("private", "Private kits"), ("audio/loops", "Loops")):
        if path.startswith(start):
            return label
    return "808 and keys"


def report(rows, seconds):
    out = {}
    for live in (True, False):
        table = collections.defaultdict(collections.Counter)
        why = {"fixed": collections.Counter(), "rejected": collections.Counter()}
        for r in rows:
            if r["live"] != live:
                continue
            table[family(r["path"])][r["verdict"]] += 1
            if r["verdict"] in why:
                for w in ([r["why"][-1]] if r["verdict"] == "rejected" else r["why"]):
                    why[r["verdict"]]["plays another note than its name" if w.startswith("plays ") else w] += 1
        total = sum(table.values(), collections.Counter())
        print(f"\n{'ON THE LIST' if live else 'ONLY ON THIS COMPUTER (checked, not on the list)'}: {sum(total.values())} files, {dict(total)}")
        for k, v in sorted(table.items()):
            print(f"  {k:20} passed {v['passed']:5} fixed {v['fixed']:5} rejected {v['rejected']:4}")
        print("  fixed for:", dict(why["fixed"].most_common()))
        print("  rejected for:", dict(why["rejected"].most_common()))
        out["shipped" if live else "localOnly"] = {"totals": dict(total), "groups": {k: dict(v) for k, v in table.items()}, "why": {k: dict(v) for k, v in why.items()}}
    print(f"\n{seconds:.0f} s")
    if "--dry" not in sys.argv:
        with open(REPORT, "w", encoding="utf8", newline="\n") as fh:
            json.dump(out, fh, indent=1)


if __name__ == "__main__":
    main()
