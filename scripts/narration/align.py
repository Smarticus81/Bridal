"""Time the guides from their spoken words and produce the soundtracks, chapters, scripts and captions."""

import argparse
import difflib
import itertools
import json
import re
import subprocess
import math
import wave
from pathlib import Path

import numpy as np
from vosk import KaldiRecognizer, Model, SetLogLevel

GUIDES = json.loads(Path(__file__).with_name("guides.json").read_text())
RATE = 24000
SPEED = 0.94
TITLES = {
    "shop-walkthrough": "Aislework for bridal shops",
    "first-try-on": "Your first try-on",
    "next-dress": "Compare gowns and request a fitting",
}


def words(line):
    return re.findall(r"[a-z0-9]+", line.lower().replace("’", "").replace("'", ""))


def clock(seconds):
    milliseconds = round(seconds * 1000)
    return f"{milliseconds // 3600000:02}:{milliseconds // 60000 % 60:02}:{milliseconds // 1000 % 60:02}.{milliseconds % 1000:03}"


def transcribe(path, model):
    SetLogLevel(-1)
    engine = KaldiRecognizer(Model(str(model)), 16000)
    engine.SetWords(True)
    pcm = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(path),
            "-f",
            "s16le",
            "-ac",
            "1",
            "-ar",
            "16000",
            "pipe:1",
        ]
    )
    results = []
    for pos in range(0, len(pcm), 8000):
        if engine.AcceptWaveform(pcm[pos : pos + 8000]):
            results.extend(json.loads(engine.Result()).get("result", []))
    results.extend(json.loads(engine.FinalResult()).get("result", []))
    return len(pcm) / 32000, results


def align(transcript, recognized):
    heard = [(part, token) for token in recognized for part in words(token["word"])]
    matcher = difflib.SequenceMatcher(
        None, transcript, [word for word, _ in heard], autojunk=False
    )
    anchors = {
        a + i: heard[b + i][1]
        for a, b, length in matcher.get_matching_blocks()
        for i in range(length)
    }
    coverage = len(anchors) / len(transcript)
    positions = [-1, *sorted(anchors), len(transcript)]
    if coverage < 0.82 or max(b - a - 1 for a, b in itertools.pairwise(positions)) > 6:
        raise ValueError(
            f"Speech diverges from the guide ({coverage:.0%} aligned). Review the recording."
        )
    return anchors, coverage


def edge(anchors, begin, end, field):
    indices = range(begin, end) if field == "start" else range(end - 1, begin - 1, -1)
    for i in indices:
        if i in anchors:
            return anchors[i][field]
    raise ValueError("A complete caption has no matching speech. Review the recording.")


def captions(text):
    # Prefer whole sentences. Balance both lines when the sentence needs more space.
    for sentence in re.split(r"(?<=[.?!]) +", text):
        chunks = math.ceil(len(sentence) / 62)
        for remaining in range(chunks, 0, -1):
            cut = (
                min(
                    [idx for idx, ch in enumerate(sentence) if ch == " "],
                    key=lambda idx: abs(idx - len(sentence) / remaining),
                )
                if remaining > 1
                else len(sentence)
            )
            part, sentence = sentence[:cut], sentence[cut + 1 :]
            if len(part) <= 35:
                yield part
                continue
            halves = [idx for idx, ch in enumerate(part) if ch == " "]
            i = min(halves, key=lambda i: abs(i - len(part) / 2))
            yield part[:i] + "\n" + part[i + 1 :]


def breath(pcm, start, end):
    # Only insert extra reading time at a pause, never in the middle of speech.
    midpoint = (start + end) / 2
    points = np.arange(
        round(max(0, midpoint - 0.25) * RATE), round((midpoint + 0.25) * RATE), 120
    )
    volume = [np.abs(pcm[pos - 300 : pos + 300].astype(float)).mean() for pos in points]
    best = np.argmin(volume + 40 * np.abs(points / RATE - midpoint))
    return points[best] / RATE, volume[best] < 110


def written(text):
    # The spoken spelling should match the inventory label in the transcript.
    return text.replace("S K U", "SKU").replace("J B, zero one four", "JB-014")


def prepare(film, chapters, folder, model, dest):
    track = bytearray()
    subtitles = []
    script = [TITLES[film], "=" * len(TITLES[film]), ""]

    def pad(seconds):
        track.extend(bytes(round(seconds * RATE) * 2))

    def now():
        return len(track) / (2 * RATE)

    pad(0.55)
    for n, c in enumerate(chapters):
        path = folder / f"{film}-{c['id']}.wav"
        timings = path.with_suffix(".json")
        if not timings.exists() or timings.stat().st_mtime < path.stat().st_mtime:
            timings.write_text(json.dumps(transcribe(path, model)))
        duration, heard = json.loads(timings.read_text())
        steps = c["steps"]
        reference = [w for s in steps for w in words(s["text"])]
        anchors, quality = align(reference, heard)
        with wave.open(str(path)) as wav:
            assert (
                wav.getframerate() == RATE
                and wav.getnchannels() == 1
                and wav.getsampwidth() == 2
            )
            pcm = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
        start = now()
        c["at"] = round(start - 0.45, 3) if n else 0
        script.extend([f"{clock(c['at'])[3:8]}  {c['title']}", ""])
        cuts = [0.0]
        offsets = [0.0]
        pos = 0
        for s in steps[:-1]:
            pos += len(words(s["text"]))
            split, quiet = breath(
                pcm,
                edge(anchors, 0, pos, "end"),
                edge(anchors, pos, len(reference), "start"),
            )
            cuts.append(split)
            offsets.append(offsets[-1] + (0.62 if quiet else 0))
        cuts.append(duration)
        pos = 0
        audio = bytearray()
        for i, s in enumerate(steps):
            if i:
                audio.extend(bytes(2 * round(RATE * (offsets[i] - offsets[i - 1]))))
            audio.extend(
                pcm[round(cuts[i] * RATE) : round(cuts[i + 1] * RATE)].tobytes()
            )
            base = start + offsets[i] / SPEED
            s["at"] = (
                round(
                    base
                    + cuts[i] / SPEED
                    - (0.32 if i and offsets[i] > offsets[i - 1] else 0),
                    3,
                )
                if i
                else c["at"]
            )
            spoken = s["text"]
            s["text"] = written(spoken)
            script.extend([f"{clock(s['at'])[3:8]}  {s['action']}", s["text"], ""])
            for caption in captions(spoken):
                end = pos + len(words(caption))
                t1 = edge(anchors, pos, end, "start")
                t2 = edge(anchors, pos, end, "end")
                if pos not in anchors:
                    t1 = max(cuts[i], edge(anchors, 0, pos, "end") if pos else 0)
                if end - 1 not in anchors:
                    t2 = min(
                        cuts[i + 1],
                        (
                            edge(anchors, end, len(reference), "start")
                            if end < len(reference)
                            else duration
                        ),
                    )
                subtitles.append((base + t1 / SPEED, base + t2 / SPEED, caption))
                pos = end
        assert pos == len(reference)
        processed = subprocess.check_output(
            [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "s16le",
                "-ar",
                str(RATE),
                "-ac",
                "1",
                "-i",
                "pipe:0",
                "-af",
                f"atempo={SPEED},loudnorm=I=-16:LRA=9:TP=-1.8",
                "-f",
                "s16le",
                "-ar",
                str(RATE),
                "pipe:1",
            ],
            input=audio,
        )
        track.extend(processed)
        pad(1.45 if c is chapters[-1] else 1.12)
        print(f"{film} {c['id']} {quality:.0%} aligned, {now():.2f}s")
    vtt = ["WEBVTT", ""]
    for i, (begin, finish, line) in enumerate(subtitles):
        next_cue = subtitles[i + 1][0] if i + 1 < len(subtitles) else now()
        stop = min(next_cue, finish + 0.28)
        assert stop > begin, (begin, stop, line)
        vtt.extend(
            [
                f"{clock(begin)} --> {clock(stop)}",
                written(line.replace("J B,\nzero", "J B, zero")),
                "",
            ]
        )
    (dest / f"{film}.en.vtt").write_text("\n".join(vtt))
    with wave.open(str(dest / f"{film}.wav"), "wb") as output:
        output.setparams((1, 2, RATE, 0, "NONE", "NONE"))
        output.writeframes(track)
    (dest / f"{film}.txt").write_text("\n".join(script))
    return dict(duration=round(now(), 3), title=TITLES[film], chapters=chapters)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path)
    parser.add_argument("--vosk-model", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    guides = {
        film: prepare(film, chapters, args.audio, args.vosk_model, args.output)
        for film, chapters in GUIDES.items()
    }
    (args.output / "lessons.json").write_text(
        json.dumps(guides, ensure_ascii=False, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
