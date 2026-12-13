# Aislework training films

Edit the narration and step titles in `guides.json`. Each chapter is a separate voice take. The player, downloads, captions and chapter markers use the same script. The stock code is spelled out for speech and typeset as JB-014 in the player.

## Build a new edition

Work from the repository root. The offline capture uses the compiled app with local responses for a fictional shop, shortened wait times and synthetic try-on fixtures in `samples/tryon`. No customer records or production credentials are needed for capture.

Use Python 3.12, FFmpeg with ffprobe, Chromium, the English Vosk model and the packages below. Set `CHROMIUM_PATH` if using a system browser.

```sh
python -m pip install playwright vosk numpy av opencv-python-headless cairosvg pillow fonttools brotli
python -m playwright install chromium
export GUIDE_BUILD=qa-output/training
pnpm run build
python scripts/narration/capture.py
```

Only the recording step uses a paid Google API. Supply GEMINI_API_KEY or GOOGLE_AI_API_KEY in the recording environment. Existing WAVs are kept. Move a changed chapter’s old WAV and its matching recognition JSON out of the audio directory before recording a replacement.

```sh
for guide in shop-walkthrough first-try-on next-dress
do
  python scripts/narration/record.py "$guide" --output "$GUIDE_BUILD/audio"
done
python scripts/narration/align.py "$GUIDE_BUILD/audio" --vosk-model "$VOSK_MODEL" --output "$GUIDE_BUILD/renders"
python scripts/narration/render.py --sample
```

Inspect the images under `$GUIDE_BUILD/checks` and adjust the framing or shot order in `render.py` if the interface has changed. Render the final videos, check the spoken instructions against the controls and publish the matching set of files together.

```sh
python scripts/narration/render.py
cp "$GUIDE_BUILD"/renders/*.{mp4,webp,txt,vtt} artifacts/wedding-app/public/aislework/
cp "$GUIDE_BUILD"/renders/lessons.json artifacts/wedding-app/src/pages/
python scripts/narration/verify.py
```

Update the edition in `GuideChapters.tsx` to refresh cached media. Rebuild and check the chapter menus and transcript buttons on the homepage and `/bride-guide`. Raw takes, recognition data and intermediate images stay in the working directory.
