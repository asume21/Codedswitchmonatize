"""Measure one sound file. Facts only: judge.py decides what they mean."""
import numpy as np
import soundfile as sf
from scipy.signal import butter, resample_poly, sosfiltfilt

HOP = 0.001


def load(path):
    y, sr = sf.read(path, dtype="float32", always_2d=True)
    return y, sr


def levels(mono, sr, window=0.004):
    hop, size = max(1, round(sr * HOP)), max(1, round(sr * window))
    if len(mono) < size:
        return np.zeros(0)
    power = np.concatenate([[0.0], np.cumsum(mono.astype("f8") ** 2)])
    i = np.arange(0, len(mono) - size + 1, hop)
    return np.sqrt(np.maximum(0, power[i + size] - power[i]) / size)


def db(x):
    return float(20 * np.log10(max(float(x), 1e-7)))


def onset_ms(lv, air=0.03, heard=0.35, rise=15):
    """Dead air before the sound: up to where it starts, or `rise` ms before it is plainly there."""
    head = lv[:400]
    if not len(head) or head.max() <= 0:
        return 0, 0
    first = int(np.argmax(head > head.max() * air))
    plain = int(np.argmax(head > head.max() * heard))
    return max(first, plain - rise), plain


def _crests(lv, share, apart, look):
    peak = lv.max()
    first = int(np.argmax(lv > peak * 0.35))
    found, last = [], first
    for i in range(first + 45, min(len(lv), 6000)):
        if lv[i] < peak * share or i - last < apart:
            continue
        if lv[i] >= lv[max(0, i - 25): i + 26].max() and lv[i] > 2.5 * lv[max(0, i - look): max(1, i - 4)].min():
            found.append(i - first)
            last = i
    return found


def extra_hits(mono, sr):
    """Milliseconds after the first hit at which it is struck again.

    A second strike shows twice: the whole sound swells AND there is a new
    attack up high. The slow wave of a low kick only does the first, and a
    short window mistakes that wave for hits, so the swell uses 25 ms.
    """
    if len(mono) < sr * 0.06:
        return []
    swell = _crests(levels(mono, sr, 0.025), 0.25, 60, 45)
    high = sosfiltfilt(butter(4, 1200, "high", fs=sr, output="sos"), mono)
    attack = _crests(levels(high, sr, 0.006), 0.25, 45, 45)
    return [t for t in swell if any(-20 <= t - u <= 45 for u in attack)]


def tone(mono, sr, start):
    """The steady part of a note at about 11 kHz."""
    up, down = 11025, sr
    g = np.gcd(up, down)
    x = mono[int((start + 0.08) * sr): int((start + 2.1) * sr)]
    if len(x) < sr * 0.12:
        x = mono[int(start * sr): int((start + 2.1) * sr)]
    return resample_poly(x, up // g, down // g), 11025


def pitch_by_period(x, sr):
    """McLeod-style: the shortest period at which the wave repeats itself."""
    x = x[: int(sr * 0.8)]
    n = len(x)
    if n < 400 or not np.any(x):
        return None, 0.0
    x = x - x.mean()
    f = np.fft.rfft(x, 2 * n)
    ac = np.fft.irfft(np.abs(f) ** 2)[:n]
    sq = np.concatenate([[0], np.cumsum(x.astype("f8") ** 2)])
    lag = np.arange(n)
    nsdf = 2 * ac / np.maximum(1e-9, sq[n - lag] + sq[n] - sq[lag])
    lo, hi = int(sr / 4200), min(n // 2, int(sr / 22))
    neg = np.argmax(nsdf < 0)
    lo = max(lo, int(neg), 2)
    if hi - lo < 4:
        return None, 0.0
    seg = nsdf[lo:hi]
    peaks = np.flatnonzero((seg[1:-1] >= seg[:-2]) & (seg[1:-1] > seg[2:])) + 1
    if not len(peaks):
        return None, 0.0
    best = seg[peaks].max()
    k = peaks[np.argmax(seg[peaks] >= best * 0.9)] + lo
    a, b, c = nsdf[k - 1], nsdf[k], nsdf[k + 1]
    k2 = k + 0.5 * (a - c) / (a - 2 * b + c + 1e-12)
    return float(sr / k2), float(best)


def pitch_by_overtones(x, sr, label):
    """Semitones from the label whose overtone ladder fits best."""
    n = min(len(x), int(sr * 1.6))
    size = 2 ** 17
    X = np.abs(np.fft.rfft(x[:n] * np.hanning(n), size))
    hz = sr / size

    def at(f):
        if f > sr * 0.48 or f < 15:
            return 0.0
        return float(X[max(1, int(f * 0.986 / hz)): int(f * 1.014 / hz) + 1].max())
    best = (-1e9, 0)
    for d in range(-25, 26):
        f = 440 * 2 ** ((label + d - 69) / 12)
        if f < 20 or f > sr * 0.45:
            continue
        s = sum(at(f * h) / h ** 0.5 for h in range(1, 7)) - 0.8 * sum(at(f * (h + 0.5)) / h ** 0.5 for h in range(1, 5))
        if s > best[0]:
            best = (s, d)
    return best[1]


def has_ground_tone(x, sr, midi):
    """Is the note's own frequency there, not just its overtones?"""
    n = min(len(x), int(sr * 1.6))
    X = np.abs(np.fft.rfft(x[:n] * np.hanning(n), 2 ** 17))
    f, hz = 440 * 2 ** ((midi - 69) / 12), sr / 2 ** 17
    here = X[max(1, int(f * 0.986 / hz)): int(f * 1.014 / hz) + 1].max(initial=0)
    around = np.median(X[max(1, int(f * 0.8 / hz)): int(f * 1.25 / hz) + 1]) + 1e-12
    return bool(here > X.max() * 0.004 and here > around * 6)


def cents_off(x, sr, midi):
    """How sharp (+) or flat (-) of `midi`, from the strongest of the first overtones."""
    n = min(len(x), int(sr * 1.6))
    if n < sr * 0.15:
        return None
    size = 2 ** 19
    X = np.abs(np.fft.rfft(x[:n] * np.hanning(n), size))
    hz, base = sr / size, 440 * 2 ** ((midi - 69) / 12)
    found = []
    for h in (1, 2, 3, 4):
        f = base * h
        if f > sr * 0.47 or f * 0.058 * n / sr < 3:  # too low to resolve half a semitone
            continue
        lo, hi = int(f * 2 ** (-50 / 1200) / hz), int(f * 2 ** (50 / 1200) / hz) + 1
        k = lo + int(np.argmax(X[lo:hi]))
        c = 1200 * np.log2(k * hz / f)
        if abs(c) < 47:
            found.append((float(X[k]) * (1.0 if h <= 2 else 0.5), float(c)))
    return round(max(found)[1], 1) if found else None


def measure(path, label=None):
    y, sr = load(path)
    mono = y.mean(1)
    if np.abs(mono).max(initial=0) < 0.25 * np.abs(y).max(initial=0):  # channels cancel in mono
        mono = y[:, 0]
    peak = float(np.abs(y).max(initial=0))
    lv = levels(mono, sr)
    out = dict(sr=sr, ch=y.shape[1], dur=round(len(y) / sr, 4), peak=round(db(peak), 1), dc=round(float(np.abs(y.mean(0)).max(initial=0)), 4),
               clipped=int((np.abs(y) >= 0.999).sum()))
    if peak < 1e-4 or not len(lv):
        return dict(out, silent=True)
    cut, plain = onset_ms(lv)
    out.update(cut=cut, plain=plain, extra=extra_hits(mono, sr))
    lv30 = levels(mono, sr, 0.03)
    out["loud"] = round(db(lv30.max() if len(lv30) else np.sqrt((mono ** 2).mean())), 1)
    body = mono[int(plain * sr / 1000): int(plain * sr / 1000) + sr]
    out["body"] = round(db(np.sqrt((body.astype("f8") ** 2).mean())) if len(body) else -140, 1)
    top = int(np.argmax(lv))
    down = np.flatnonzero(lv[top:] < lv[top] * 0.1)
    out["ring"] = int(down[0]) if len(down) else len(lv) - top
    lasts = np.flatnonzero(lv > lv.max() * 0.03)
    out["sounding"] = int(lasts[-1] - lasts[0]) if len(lasts) else 0
    head = mono[int(cut * sr / 1000): int(cut * sr / 1000) + int(sr * 0.25)]
    P = np.abs(np.fft.rfft(head * np.hanning(len(head)), 2 ** 15)) ** 2
    F = np.fft.rfftfreq(2 ** 15, 1 / sr)
    total = P.sum() + 1e-12
    out["bands"] = [round(float(P[(F >= a) & (F < b)].sum() / total), 3) for a, b in ((0, 120), (120, 400), (400, 2000), (2000, 6000), (6000, 24000))]
    out["centroid"] = int((F * P).sum() / total)
    if label is not None:
        x, r = tone(mono, sr, cut / 1000)
        f0, clear = pitch_by_period(x, r)
        out["period"] = None if not f0 else round(69 + 12 * float(np.log2(f0 / 440)) - label, 2)
        out["clear"] = round(clear, 2)
        out["ladder"] = pitch_by_overtones(x, r, label)
    return out
