"""python -m unittest discover -s scripts/sound-checkpoint"""
import os
import sys
import tempfile
import unittest

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(__file__))
import check
import judge
import measure
import sources

SR = 44100


def note(midi, sec=1.5, late=0.0, level=0.4):
    t = np.arange(int(sec * SR)) / SR
    f = 440 * 2 ** ((midi - 69) / 12)
    y = sum(np.sin(2 * np.pi * f * h * t) / h ** 1.5 for h in range(1, 6)) * np.exp(-t * 2) * level / 2
    return np.concatenate([np.zeros(int(late * SR)), y])


def kick(sec=0.5, f=50):
    t = np.arange(int(sec * SR)) / SR
    click = np.random.default_rng(1).normal(size=len(t)) * np.exp(-t * 400) * 0.5
    return np.sin(2 * np.pi * f * t) * np.exp(-t * 9) * 0.8 + click


class Checkpoint(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.dir.cleanup()

    def rows(self, sounds, **claim):
        out = []
        for i, (y, midi) in enumerate(sounds):
            p = os.path.join(self.dir.name, f"{i}.wav")
            sf.write(p, y, SR)
            out.append(check.look(dict(path=p, live=True, midi=midi, **claim) if midi is not None else dict(path=p, live=True, **claim)))
        return judge.judge(out)

    def test_good_notes_pass(self):
        rows = self.rows([(note(m), m) for m in range(48, 72, 3)], kind="note", instrument="x")
        self.assertEqual({r["verdict"] for r in rows}, {"passed"})

    def test_a_pack_named_an_octave_low_is_relabelled_not_resampled(self):
        rows = self.rows([(note(m + 12), m) for m in range(48, 72, 3)], kind="note", instrument="x")
        self.assertTrue(all(r["true"] == r["midi"] + 12 and not r["edit"] for r in rows))

    def test_one_wrong_note_is_rejected(self):
        sounds = [(note(m), m) for m in range(48, 72, 3)] + [(note(60), 74)]
        self.assertEqual(self.rows(sounds, kind="note", instrument="x")[-1]["verdict"], "rejected")

    def test_late_and_sharp_is_fixed_in_a_copy_and_the_original_is_untouched(self):
        rows = self.rows([(note(m), m) for m in range(48, 69, 3)] + [(note(69.2, late=0.03), 69)], kind="note", instrument="x")
        r = rows[-1]
        self.assertEqual(r["verdict"], "fixed")
        self.assertAlmostEqual(r["edit"]["cents"], 20, delta=2)
        before = check.digest(r["path"])
        out = os.path.join(self.dir.name, "copy.flac")
        original, check.copy_path = check.copy_path, lambda _p: out
        try:
            left, _ = check.make_copy(r)
        finally:
            check.copy_path = original
        self.assertEqual(left, [])
        self.assertEqual(check.digest(r["path"]), before)
        self.assertLessEqual(check.examine(out, 69)["cut"], 3)

    def test_a_low_kick_is_one_hit_and_two_kicks_are_two(self):
        self.assertEqual(measure.extra_hits(kick(), SR), [])
        double = np.concatenate([kick()[: int(0.2 * SR)], kick()])
        self.assertEqual(len(measure.extra_hits(double, SR)), 1)

    def test_a_file_that_is_not_audio_is_rejected(self):
        p = os.path.join(self.dir.name, "bad.wav")
        with open(p, "wb") as fh:
            fh.write(os.urandom(4000))
        self.assertEqual(judge.judge([check.look(dict(path=p, live=True, kind="hit", role="kick"))])[0]["verdict"], "rejected")

    def test_a_kick_named_hat_is_rejected(self):
        self.assertEqual(self.rows([(kick(), None)], kind="hit", role="closed-hat")[0]["verdict"], "rejected")

    def test_names(self):
        for n, role in {"Snare - Nine Oh Nine!.wav": "snare", "Open Hat - Closed Party.wav": "open-hat", "Hi Hat - Baby.wav": "closed-hat",
                        "E808_CH-08.wav": "closed-hat", "TR808 BD Bass Drum Long 37.wav": "kick", "percussion_cowbell-808.wav": "perc", "808 - Glow.wav": "808"}.items():
            self.assertEqual(sources.drum_role(n), role, n)


if __name__ == "__main__":
    unittest.main()
