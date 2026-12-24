"""Decide what each measured file is, and what (if anything) must be done to it.

A verdict is a list of `why` (in plain words), an `edit` to apply to a COPY, a
corrected label, or a rejection.
"""
import collections
import os
import re

import numpy as np

import measure

NOTE_NAMES = "C C# D D# E F F# G G# A A# B".split()
OVERTONE_SLIPS = {12, 19, 24, 28, 31}
MAX_CENTS = 5
MAX_LATE_MS = 3
MANY = re.compile(r"flam|roll|scratch|snare ?drag", re.I)
KIT = ("server/Assets/organism-kits/", "server/Assets/drums/")


def name(midi):
    return f"{NOTE_NAMES[midi % 12]}{midi // 12 - 1}"


def reject(r, why):
    r.update(verdict="rejected", why=r.get("why", []) + [why])


def fix(r, why, **edit):
    r.setdefault("why", []).append(why)
    r.setdefault("edit", {}).update(edit)


def guesses(r):
    out = [r["ladder"]]
    if r["period"] is not None and abs(r["period"] - round(r["period"])) < 0.35:
        out.append(round(r["period"]))
    return out


def judge_instrument(notes):
    """Notes of one instrument are judged together: the pack's habit shows what
    the names mean, and a neighbour shows how loud a note should be."""
    sure = collections.Counter(g[0] for g in map(guesses, notes) if len(set(g)) == 1)
    habit = sure.most_common(1)[0][0] if sure else 0
    if sure[0] >= 5:  # some files right: the wrong ones are wrong files, not a naming habit
        habit = 0
    for r in notes:
        g = guesses(r)
        if habit in g:
            r["true"] = r["midi"] + habit
        elif all(x - habit in OVERTONE_SLIPS for x in g) and r["grounded"].get(str(habit)):
            r["true"] = r["midi"] + habit  # a loud overtone fooled the ear; the note itself is there
        elif len(set(g)) == 1:
            reject(r, f"plays {name(r['midi'] + g[0])}, named {name(r['midi'])}")
        else:
            reject(r, "no clear pitch")
    good = sorted((r for r in notes if "verdict" not in r), key=lambda r: r["true"])
    for i, r in enumerate(good):
        if r["true"] != r["midi"]:
            fix(r, "wrong octave in the name" if (r["true"] - r["midi"]) % 12 == 0 else "wrong note in the name")
        c = r["cents"].get(str(r["true"] - r["midi"]))
        if c is not None and abs(c) > MAX_CENTS:
            fix(r, "out of tune", cents=c)
        near = [x["body"] for x in good[max(0, i - 3): i + 4] if x is not r]
        off = r["body"] - float(np.median(near)) if len(near) >= 3 else 0
        if abs(off) > 4:
            fix(r, "too loud" if off > 0 else "too quiet", gain=round(-off, 1))


def judge_hits(hits):
    groups = collections.defaultdict(list)
    for r in hits:
        b, role = r["bands"], r["role"]
        low, high = b[0] + b[1], b[3] + b[4]
        if role in ("hat", "closed-hat", "open-hat"):
            if high / max(1e-6, b[2] + high) < 0.4:
                reject(r, "named a hat, does not sound like one")
                continue
            if low > 0.3:
                fix(r, "rumble under it", highpass=400)
            heard = "open-hat" if r["ring"] > 160 else "closed-hat"
            if role == "hat":
                r["role"] = heard
            elif role == "closed-hat" and r["ring"] > 260 or role == "open-hat" and r["ring"] < 40:
                r["role"] = heard
                fix(r, f"named {role.replace('-', ' ')}, is {heard.replace('-', ' ')}")
        elif role == "kick" and low < 0.5 or role == "808" and b[0] < 0.35 and low < 0.8:
            reject(r, f"named a {role}, has no low end")
            continue
        elif role in ("snare", "clap") and b[0] > 0.5 and b[2] + high < 0.05:
            reject(r, f"named a {role}, sounds like a low drum")
            continue
        hitlist = r["extra"]
        natural = role == "clap" and hitlist and hitlist[-1] < 80
        if hitlist and not natural and not MANY.search(r["path"]):
            if len(hitlist) >= 4 or hitlist[0] < 120:
                reject(r, "more than one hit")
                continue
            fix(r, "more than one hit", keep=hitlist[0] - 12)
        groups[(r["role"], r["path"].startswith(KIT))].append(r)
    for (role, kit), rs in groups.items():
        want = float(np.median([r["loud"] for r in groups[(role, True)] or rs])) if kit else float(np.median([r["loud"] for r in rs]))
        for r in rs:
            off = r["loud"] - want
            if r["loud"] < -50:
                reject(r, "almost silent")
            elif abs(off) > (3 if kit else 8):
                room = -0.5 - r["peak"]
                gain = min(-off, room) if off < 0 else -off
                if abs(gain) > 1:
                    fix(r, "too loud" if off > 0 else "too quiet", gain=round(gain, 1))


def judge_loops(loops):
    groups = collections.defaultdict(list)
    for r in loops:
        if r.get("bpm"):
            bar = 240 / r["bpm"]
            bars = r["dur"] / bar
            whole = round(bars) if abs(bars - round(bars)) * bar < 0.12 * bar else int(bars)
            if whole < 1:
                if abs(bars - 0.5) > 0.02:
                    reject(r, "shorter than one bar")
                    continue
            elif abs(r["dur"] - whole * bar) > 0.004:
                fix(r, "does not end on the bar", length=round(whole * bar, 5))
        part = os.path.basename(r["path"]).split("-loop")[0] if "loop-packs" in r["path"] else os.path.dirname(r["path"])
        groups[part].append(r)
    for rs in groups.values():
        want = float(np.median([r["loud"] for r in rs]))
        for r in rs:
            off = r["loud"] - want
            if off < -30:
                reject(r, "almost silent")
            elif abs(off) > 8:
                gain = min(-off, -0.5 - r["peak"]) if off < 0 else -off
                if abs(gain) > 1:
                    fix(r, "too loud" if off > 0 else "too quiet", gain=round(gain, 1))


def judge(rows):
    for r in rows:
        if "error" in r:
            reject(r, "does not open")
        elif r.get("silent"):
            reject(r, "silent")
    alive = [r for r in rows if "verdict" not in r]
    by = collections.defaultdict(list)
    for r in alive:
        by[r["kind"]].append(r)
        late = r["cut"]
        if r["kind"] in ("note", "hit") and late > MAX_LATE_MS:
            if late > 60 and r["kind"] == "note":
                late = 60  # a long swell is the instrument, not a late start
            fix(r, "starts late", cut=late)
        if r["dc"] > 0.02:
            fix(r, "off centre", dc=True)
    instruments = collections.defaultdict(list)
    for r in by["note"]:
        instruments[r["instrument"]].append(r)
    for notes in instruments.values():
        judge_instrument(notes)
    judge_hits(by["hit"])
    judge_loops(by["loop"])
    for r in rows:
        r.setdefault("verdict", "fixed" if r.get("why") else "passed")
    return rows
