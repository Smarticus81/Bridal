"""Check shipped video, caption, script and chapter agreement with ffprobe."""

import json
import subprocess
from pathlib import Path

WEB = Path(__file__).resolve().parents[2] / "artifacts/wedding-app"
ASSETS = WEB / "public/aislework"
LESSONS = json.loads((WEB / "src/pages/lessons.json").read_text())
SOURCE = json.loads(Path(__file__).with_name("guides.json").read_text())


def seconds(stamp):
    h, m, s = stamp.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def verify(film, lesson):
    streams = json.loads(
        subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_streams",
                "-of",
                "json",
                str(ASSETS / f"{film}.mp4"),
            ]
        )
    )["streams"]
    assert [s["codec_name"] for s in streams] == ["h264", "aac"], film
    duration = lesson["duration"]
    assert all(abs(float(s["duration"]) - duration) < 0.1 for s in streams), film
    assert (ASSETS / f"{film}.webp").stat().st_size > 0
    transcript = (ASSETS / f"{film}.txt").read_text()
    captions = (ASSETS / f"{film}.en.vtt").read_text().strip().split("\n\n")
    assert captions.pop(0) == "WEBVTT"
    words = []
    times = []
    last = 0
    for cue in captions:
        timing, *lines = cue.splitlines()
        start, end = map(seconds, timing.split(" --> "))
        assert last <= start < end <= duration and 1 <= len(lines) <= 2, cue
        words.extend(" ".join(lines).split())
        times.append(start)
        last = end
    steps = []
    for chapter, source in zip(lesson["chapters"], SOURCE[film], strict=True):
        assert chapter["id"] == source["id"] and chapter["title"] == source["title"]
        assert chapter["at"] == chapter["steps"][0]["at"]
        for step, original in zip(chapter["steps"], source["steps"], strict=True):
            assert (
                step["action"] == original["action"]
                and step["scene"] == original["scene"]
            )
            assert step["text"] == original["text"].replace("S K U", "SKU").replace(
                "J B, zero one four", "JB-014"
            )
            assert step["text"] in transcript
            steps.append(step)
    assert words == " ".join(s["text"] for s in steps).split(), film
    for i, step in enumerate(steps):
        end = steps[i + 1]["at"] if i + 1 < len(steps) else duration
        assert step["at"] < end and any(
            step["at"] - 0.25 <= t < end for t in times
        ), step
    print(
        f"{film}  {duration:.2f}s  {len(lesson['chapters'])} chapters  {len(steps)} steps  {len(times)} captions"
    )


if __name__ == "__main__":
    for film, lesson in LESSONS.items():
        verify(film, lesson)
