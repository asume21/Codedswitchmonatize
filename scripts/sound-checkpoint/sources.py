"""Every sound the app can play, and what its name says it is."""
import json
import os
import re
import subprocess
from urllib.parse import unquote

AUDIO = (".wav", ".mp3", ".ogg", ".flac")
STEPS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
NOTE = re.compile(r"^([A-G])(#|b)?(-?\d)$")


def note_midi(text):
    m = NOTE.match(text)
    if not m:
        return None
    return STEPS[m[1]] + {"#": 1, "b": -1, None: 0}[m[2]] + 12 * (int(m[3].replace("-", "")) + 1)


def word(alternatives):
    return re.compile(rf"(?<![A-Za-z0-9])(?:{alternatives})(?![A-Za-z])", re.I)


# First match wins, and words beat drum-machine codes: "Snare - Nine Oh Nine!"
# is a snare, and "Open Hat - Closed Party" is an open hat.
ROLES = [
    ("loop", word(r"loops?|drumloop|toploop|grooves?")),
    ("open-hat", re.compile(r"^open hat|hats?[-_ ].*(?<![A-Za-z])(?:op|open)|khats_op|kopen", re.I)),
    ("closed-hat", re.compile(r"^hi hat|hats?[-_ ].*(?<![A-Za-z])(?:cl|clsd|close|closed)(?![A-Za-z])|khats_cl", re.I)),
    ("hat", re.compile(r"^hats?(?![A-Za-z])|hihat|hi-hat|khats", re.I)),
    ("kick", word(r"kicks?|bd")),
    ("snare", word(r"snares?|sd|snr")),
    ("clap", word(r"claps?|cp")),
    ("open-hat", re.compile(r"(?<![A-Za-z0-9])OH(?= |[-_]?\d|$)", re.I)),
    ("closed-hat", re.compile(r"(?<![A-Za-z0-9])CH(?= |[-_]?\d|$)", re.I)),
    ("hat", word(r"hats?|hh")),
    ("808", re.compile(r"^808|(?<![A-Za-z0-9])(?:808-bass|sub|bass)(?![A-Za-z])", re.I)),
]


def drum_role(name):
    stem = os.path.splitext(name)[0]
    # A kit prefix is a brand, not a claim about the sound.
    stem = re.sub(r"^(E808|TR ?808|TR-808)(?=[ _-])", "", stem, flags=re.I).replace("e808_", "")
    for role, pattern in ROLES:
        if pattern.search(stem):
            return role
    return "perc"


def pack_bpms(root="server/data/loop-packs"):
    out = {}
    for f in os.listdir(root):
        if f.endswith(".json"):
            with open(os.path.join(root, f), encoding="utf8") as fh:
                pack = json.load(fh)
            for loops in pack["loops"].values():
                for loop in loops:
                    if "p=" in loop["url"]:
                        out["server/Assets/loop-packs/" + unquote(loop["url"].split("p=")[1])] = pack["bpm"]
    return out


PACK_BPM = pack_bpms()


def loop_bpm(path):
    if path in PACK_BPM:
        return PACK_BPM[path]
    m = re.search(r"/(\d{2,3}) ?bpm/|Loops (\d{2,3})bpm", path) or re.match(r"^(\d{2,3})_[A-G]", os.path.basename(path))
    m = m or re.search(r"_(\d{2,3})-\d+\.wav$", path)
    return int(next(g for g in m.groups() if g)) if m else None


def claim(path):
    parts, name = path.split("/"), os.path.basename(path)
    stem = os.path.splitext(name)[0]
    if path.startswith("client/public/soundfonts/"):
        return dict(kind="note", instrument="soundfont:" + parts[3].replace("-mp3", ""), midi=note_midi(stem))
    if path.startswith("server/Assets/neumann-bass/"):
        # Two chromatic runs up from a bass guitar's low E; the rest are slides and noises.
        n = int(stem)
        return dict(kind="note", instrument="neumann-bass" + ("" if n < 40 else "-2"), midi=28 + n % 40) if n < 80 else dict(kind="effect")
    if path.startswith("audio/loops/"):
        tokens = stem.split("_")
        for i in range(len(tokens) - 1, 0, -1):
            midi = note_midi(tokens[i])
            if midi is not None and (re.match(r"(SK|SSO|VCSL|VSCO2)_", parts[2]) or "Multisamples" in path):
                return dict(kind="note", instrument="_".join(tokens[:i]) + ("" if len(parts) == 4 else " (wav)"), midi=midi)
        return dict(kind="loop", bpm=loop_bpm(path))
    if path.startswith(("server/Assets/loops/", "server/Assets/loop-packs/")):
        return dict(kind="loop", bpm=loop_bpm(path))
    if path.startswith("server/Assets/keys/"):
        return dict(kind="note", instrument="cymatics-keys", midi=68)
    if path.startswith("server/Assets/bass/"):
        return dict(kind="note", instrument="808-classic", midi=24)
    role = drum_role(name)
    return dict(kind="loop", bpm=loop_bpm(path)) if role == "loop" else dict(kind="hit", role=role)


ROOTS = ("client/public/soundfonts", "audio/loops", "audio/samples", "server/Assets", "private/organism-kits")


def all_sources(root="."):
    tracked = set(subprocess.run(["git", "ls-files", "-z"], capture_output=True, cwd=root).stdout.decode("utf8").split("\0"))
    out = []
    for top in ROOTS:
        for d, dirs, files in os.walk(os.path.join(root, top)):
            dirs[:] = sorted(x for x in dirs if x not in ("__MACOSX", "approved"))
            for f in sorted(files):
                if f.lower().endswith(AUDIO) and not f.startswith("._"):
                    p = os.path.relpath(os.path.join(d, f), root).replace("\\", "/")
                    out.append(dict(path=p, live=p in tracked, **claim(p)))
    return out
