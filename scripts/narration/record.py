"""Record the Aislework scripts through Google's Gemini speech API into a working directory."""

import argparse
import base64
import io
import json
import os
import sys
import urllib.error
import urllib.request
import wave
from pathlib import Path

MODEL = "gemini-3.8-flash-tts"
ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions"
GUIDES = json.loads(Path(__file__).with_name("guides.json").read_text())
STYLE = (
    "Natural American English. A warm, experienced bridal stylist giving an easy step-by-step tutorial to {audience}. "
    "Read the text exactly as written at a measured 148 words per minute. Pause between paragraphs for the viewer to act. "
    "Stress button names gently. Conversational, clear and confident. Pronounce Aislework as Isle-work, Faye as Fay, "
    "Maya as MY-uh and Linden as LIN-den."
)


def record(key, voice, style, transcript):
    payload = {
        "model": MODEL,
        "input": [
            {
                "type": "user_input",
                "content": [
                    {
                        "type": "text",
                        "text": transcript,
                        "annotations": [{"type": "speech_metadata", "style": style}],
                    }
                ],
            }
        ],
        "response_format": {
            "type": "audio",
            "mime_type": "audio/wav",
            "sample_rate": 24000,
        },
        "generation_config": {"speech_config": [{"voice": voice}]},
        "store": False,
    }
    request = urllib.request.Request(
        ENDPOINT,
        data=json.dumps(payload).encode(),
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": key,
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            data = json.load(response)
    except urllib.error.HTTPError as error:
        raise SystemExit(
            f"Google declined the speech request (HTTP {error.code})."
        ) from None
    parts = [
        part
        for step in data.get("steps", [])
        if step.get("type") == "model_output"
        for part in step.get("content", [])
        if part.get("type") == "audio"
    ]
    if len(parts) != 1:
        raise ValueError("Expected a single complete audio recording from Google.")
    wav = base64.b64decode(parts[0]["data"], validate=True)
    with wave.open(io.BytesIO(wav)) as track:
        if (track.getnchannels(), track.getsampwidth(), track.getframerate()) != (
            1,
            2,
            24000,
        ):
            raise ValueError("Expected mono 24 kHz PCM from Google.")
        if (
            track.getnframes() < 24000
            or len(track.readframes(track.getnframes())) != track.getnframes() * 2
        ):
            raise ValueError("Google returned an incomplete WAV.")
    return wav


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("guide", choices=[*GUIDES, "audition"])
    parser.add_argument(
        "--voice",
        default="Sulafat",
        help="Google stock voice, e.g. Sulafat or Achernar",
    )
    parser.add_argument(
        "--output",
        type=Path,
        required=True,
        help="Working directory for the WAV files",
    )
    args = parser.parse_args()
    key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_AI_API_KEY")
    if not key:
        sys.exit(
            "A Google Gemini project credential must be supplied in the recording environment."
        )
    args.output.mkdir(exist_ok=True, parents=True)
    if args.guide == "audition":
        takes = [
            ("audition", "Aislework is a virtual try-on service for bridal shops.")
        ]
    else:
        takes = [
            (
                f"{args.guide}-{chapter['id']}",
                "\n\n".join(step["text"] for step in chapter["steps"]),
            )
            for chapter in GUIDES[args.guide]
        ]
    style = STYLE.format(
        audience=(
            "one bride"
            if args.guide in ("first-try-on", "next-dress")
            else "a new shop owner"
        )
    )
    for name, text in takes:
        target = args.output / f"{name}.wav"
        if target.exists():
            print(f"Keeping existing take {target}")
            continue
        audio = record(key, args.voice, style, text)
        with target.open("xb") as output:
            output.write(audio)
        print(f"Recorded {target} with {MODEL}, voice {args.voice}")


if __name__ == "__main__":
    main()
