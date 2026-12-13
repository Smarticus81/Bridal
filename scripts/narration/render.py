"""Compose Aislework's desktop and mobile screen lessons with synchronized pointers."""

from pathlib import Path
import sys, os, io, re, json, subprocess
from functools import lru_cache
from fractions import Fraction
import numpy as np
import av, cv2, cairosvg
from PIL import Image, ImageFont, ImageDraw, ImageOps
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "artifacts/wedding-app"
D = Path(os.environ.get("GUIDE_BUILD", "qa-output/training"))
OUT = D / "renders"
meta = json.loads((D / "shots.json").read_text())
films = json.loads((OUT / "lessons.json").read_text())
pics = {
    "Maya": ROOT / "samples/tryon/subject.jpg",
    "Linden": ROOT / "samples/tryon/gown-front.jpg",
    "Faye": WEB / "public/aislework/faye.webp",
    "Preview": ROOT / "samples/tryon/results/satin.jpg",
    "Result": ROOT / "samples/tryon/results/faye.jpg",
}
ink = "#2b1e19"
sand = "#f8f1e7"
muted = "#dbcbbc"
accent = "#f9ba79"
line = "#795b47"
border = "#db8951"
FPS = 24
cv2.setNumThreads(1)


@lru_cache(None)
def typeface(style):
    face = TTFont(
        WEB
        / "public/type"
        / ("hedvig.woff2" if style == "display" else "dm-sans.woff2")
    )
    if "fvar" in face and "wght" in {a.axisTag for a in face["fvar"].axes}:
        face = instantiateVariableFont(face, {"wght": 680 if style == "bold" else 450})
    face.flavor = None
    raw = io.BytesIO()
    face.save(raw)
    return raw.getvalue()


@lru_cache(None)
def font(size, style="body"):
    return ImageFont.truetype(io.BytesIO(typeface(style)), size)


@lru_cache(None)
def mark():
    src = (WEB / "src/components/brand/AisleworkLogo.tsx").read_text()
    svg = (
        re.search(r"<svg.*?</svg>", src, re.S)[0]
        .replace("strokeWidth", "stroke-width")
        .replace("currentColor", sand)
    )
    return Image.open(
        io.BytesIO(
            cairosvg.svg2png(bytestring=svg.encode(), output_width=62, output_height=51)
        )
    ).convert("RGBA")


def write(x, y, t, size, style="body", color=sand, width=0, leading=1.25, align="left"):
    face = font(size, style)
    rows = []
    for para in t.split("\n"):
        words = para.split(" ")
        row = words.pop(0)
        for word in words:
            if width and face.getlength(row + " " + word) > width:
                rows.append(row)
                row = word
            else:
                row += " " + word
        rows.append(row)
    for i, row in enumerate(rows):
        draw.text(
            (x, y + size * leading * i),
            row,
            font=face,
            fill=color,
            anchor="ma" if align == "center" else "la",
        )
    return y + size * leading * len(rows)


def fit(x, y, t, size, width, style="display", color=sand):
    while font(size, style).getlength(t) > width:
        size -= 1
    return write(x, y, t, size, style, color)


def rect(x, y, w, h, color):
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=color)


def line_at(x, y, w, colour=line):
    rect(x, y, w, 2, colour)


def label(x, y, t, size=19):
    write(x, y, t.upper(), size, "bold", accent)


@lru_cache(None)
def pic(name):
    return Image.open(pics[name]).convert("RGB")


def portrait(name, x, y, w, h, caption=""):
    canvas.paste(
        ImageOps.fit(pic(name), (w, h), method=Image.Resampling.LANCZOS), (x, y)
    )
    if caption:
        rect(x, y + h, w, 59, sand)
        write(x + w // 2, y + h + 10, caption, 26, "bold", ink, align="center")


def photos(pairs):
    group = len(pairs)
    if vertical:
        w = {1: 518, 2: 394, 3: 274}[group]
        h = {1: 1000, 2: 760, 3: 526}[group]
        gap = 12
        x = (900 - group * w - (group - 1) * gap) // 2
        y = 795 - h // 2
    else:
        w = {1: 371, 2: 366, 3: 336}[group]
        h = {1: 715, 2: 705, 3: 650}[group]
        gap = 16
        x = 1021 - (group * w + (group - 1) * gap) // 2
        y = 411 - h // 2
    for i, (p, t) in enumerate(pairs):
        portrait(p, x + i * (w + gap), y, w, h, t)


def letter(key):
    x, y, w = (64, 337, 772) if vertical else (556, 82, 952)
    isinvite = key == "message"
    friend = key == "friend"
    from_name = "Juniper Bridal" if isinvite or not friend else "Maya"
    to_name = "Maya" if not friend else "Alex"
    subject = (
        "Your private gown lookbook"
        if isinvite
        else (
            "What do you think of Faye?" if friend else "Your fitting at Juniper Bridal"
        )
    )
    lines = (
        [
            "Here’s your private gown lookbook",
            "aislework.example/try/juniper-sample-book",
            "Choose any gown to see it on you. These two short videos show how to take your photo, try more dresses, and request a fitting.",
            "aislework.example/bride-guide",
        ]
        if isinvite
        else (
            [
                "Hi Alex, would you take a look at the one-shoulder dress?",
                "aislework.example/look/sample-fitting-2",
                "Please keep this link between us.",
            ]
            if friend
            else [
                "Hi Maya,",
                "I can have Faye ready for you on Saturday at 10 am or 2 pm. Which time works best?",
                "I’ll confirm your appointment and send directions once I hear back.",
                "June   /   Juniper Bridal",
            ]
        )
    )
    h = 904 if vertical else 706
    rect(x, y, w, h, sand)
    tx = x + 48
    write(tx, y + 38, "EXAMPLE   /   PRIVATE MESSAGE", 21, "bold", "#895332")
    fit(tx, y + 90, subject, 46, w - 96, "display", ink)
    write(
        tx, y + 164, f"From   {from_name}      →      To   {to_name}", 26, "bold", ink
    )
    line_at(tx, y + 226, w - 96, "#dfcdbf")
    ty = y + 262
    for t in lines:
        link = "aislework.example" in t
        ty = (
            write(
                tx,
                ty,
                t,
                27 if link else 31 if vertical else 28,
                "bold" if link else "body",
                "#90512e" if link else ink,
                w - 96,
                1.35,
            )
            + 22
        )
    if vertical and isinvite:
        return (tx, 318 + y, 624, 47, True)
    if not vertical:
        rect(tx, y + h - 107, 179, 65, ink)
        write(tx + 40, y + h - 94, "Send  →", 28, "bold")
        return (tx, y + h - 107, 179, 65, True)
    return None


# Use actual screenshots, cropping around the active control at its measured CSS coordinates.
def screen(key, context):
    shot = meta[key]
    img = Image.open(D / "shots" / f"{key}.png").convert("RGB")
    W, H = shot["dim"]
    mobile = W < 500
    focus = shot["focus"]
    if mobile:
        if vertical:
            x, y, w, h = 65, 278, 770, 1088
        else:
            name = (
                "Faye"
                if key
                in [
                    "faye",
                    "pick2",
                    "reuse",
                    "reuseinfo",
                    "regenerate",
                    "request",
                    "sent",
                    "vote",
                    "share",
                    "copied",
                ]
                else "Linden"
            )
            if key in ["email", "consent", "photo", "filename", "progress", "generate"]:
                name = "Maya"
            portrait(
                name, 548, 114, 323, 616, name if name != "Maya" else "Maya’s photo"
            )
            x, y, w, h = 939, 56, 548, 788
        top = {
            "pick": 0,
            "pick2": 50,
            "vote": 244,
            "first": 75,
            "faye": 75,
            "deleted": 390,
            "retry": 348,
            "progress": 308,
            "request": 226,
            "sent": 226,
            "delete": 226,
            "share": 226,
            "copied": 226,
            "again": 226,
        }.get(key, 380)
        bottom = {"pick": 750, "pick2": 778, "first": 876, "faye": 876}.get(key, 880)
        # Center the entire relevant panel, including the name of the selected gown.
        ratio = min(w / W, h / (bottom - top))
        iw, ih = round(W * ratio), round((bottom - top) * ratio)
        x += (w - iw) // 2
        y += (h - ih) // 2
        w, h = iw, ih
        cw, ch = W, bottom - top
        l, t = 0, top
    else:
        x, y, w, h = 488, 96, 1064, 698
        scale = {
            "home": 0.54,
            "key": 0.58,
            "signup": 0.64,
            "catalog": 0.97,
            "addphoto": 0.49,
            "status": 0.51,
            "empty": 0.66,
            "ready": 0.66,
            "second": 0.98,
            "shortlist": 0.72,
            "build": 0.7,
            "shop": 0.6,
            "links": 0.64,
            "reply": 0.56,
            "leadsnav": 0.68,
            "balance": 0.62,
            "copy": 0.55,
            "previewbtn": 0.62,
        }.get(key, shot["fit"])
        if context:
            scale = 1
        if focus:
            a, b, c, d = focus
            scale = max(scale, (c + 54) / W, (d + 62) / H)
            cx = a + c / 2
            cy = b + d / 2
        else:
            cx, cy = W / 2, H / 2
        cw, ch = W * scale, H * scale
        l = max(0, min(W - cw, cx - cw / 2))
        t = max(0, min(H - ch, cy - ch / 2))
        if key in ("ready", "box1", "shortlist"):
            t = min(H - ch, 282)
        if key == "second":
            l = 8
            t = 13
        if key == "previewbtn":
            l = 225
    sx = img.width / W
    sy = img.height / H
    crop = img.crop(
        (round(l * sx), round(t * sy), round((l + cw) * sx), round((t + ch) * sy))
    )
    rect(x - 2, y - 2, w + 4, h + 4, line)
    canvas.paste(crop.resize((w, h), Image.Resampling.LANCZOS), (x, y))
    if focus and not context and key not in ("signup", "catalog", "linkready", "inbox"):
        a, b, c, d = focus
        return (
            round(x + (a - l) * w / cw),
            round(y + (b - t) * h / ch),
            round(c * w / cw),
            round(d * h / ch),
            shot["click"],
        )
    return None


TIPS = {
    "intro": "See a gown on the bride before the shop visit.",
    "pair": "The shop supplies the gown. The bride chooses her photo.",
    "satin": "Use the preview to narrow the choice. Check size and fit in person.",
    "home": "Already registered? Sign in to keep your catalog.",
    "signup": "Brides will see this name on their invitation.",
    "password": "Save the password before you continue.",
    "key": "Keep it private. You’ll need it to reset your password.",
    "saved": "Confirm you’ve stored the key before continuing.",
    "catalog": "One entry for each style you carry.",
    "sku": "SKU is the code your team uses to find the sample.",
    "style": "Use a name your bride will recognize.",
    "status": "Set the stock status, then choose Add dress.",
    "empty": "The entry is saved. Add the reference next.",
    "gown": "Keep the neckline, waist and hem in frame.",
    "addphoto": "Choose Full-length front for the first image.",
    "ready": "Verify Linden and stock code JB-014.",
    "angles": "Use Lace / neckline for the close-up.",
    "second": "Repeat for Faye, stock code JB-028.",
    "shortlist": "A lookbook is a private selection for one bride.",
    "build": "Missing a checkbox? Add the front photo first.",
    "shop": "Choose where the bride will visit.",
    "purpose": "Choose the stage that fits this visit.",
    "days": "Seven days gives Maya a week to compare.",
    "send": "Send lookbook creates the link. You deliver it.",
    "preview": "Check the shop name and both dress cards.",
    "copy": "Include both the lookbook and video guides.",
    "message": "Anyone with this link can open the collection.",
    "links": "Copy an active link again or create a new one.",
    "pick": "No shop login is needed for this invitation.",
    "pose": "Stand alone, facing the camera, with your arms clear of your waist.",
    "photo": "Verify the filename before moving on.",
    "email": "Use an address the stylist can reply to.",
    "consent": "Only the bride can decide whether to continue.",
    "generate": "Start once. The photo and preview are checked.",
    "progress": "Save the private status link to return later.",
    "first": "Check the neckline and the shape of the skirt.",
    "again": "Keep this page open to reuse the same photo.",
    "reuse": "Each new preview needs permission.",
    "faye": "One shoulder and a different drape.",
    "balance": "A failed review returns the shop credit.",
    "retry": "Try a clearer photo or request a fitting.",
    "request": "Look for “Fitting request sent” on the chosen gown.",
    "inbox": "Match the bride’s email to the gown and stock code.",
    "reply": "Offer times in your email app.",
    "schedule": "Confirm a time and location when Maya replies.",
}


def slide(ch, step, i, count, j, total, key):
    global canvas, draw
    canvas = Image.new("RGB", (900, 1600) if vertical else (1600, 900), ink)
    draw = ImageDraw.Draw(canvas)
    icon = mark()
    canvas.paste(icon, (45, 43), icon)
    write(117, 41, "Aislework", 39, "display")
    scene = step["scene"]
    if vertical:
        label(666, 56, f"CHAPTER   {i+1:02} / {count:02}", 23)
        line_at(48, 124, 804)
        fit(48, 155, step["action"], 68, 806)
        write(48, 1408, ch["title"], 33, "display")
        label(670, 1417, f"STEP   {j+1} / {total}", 23)
        for k in range(total):
            rect(
                48 + int(814 * k / total),
                1496,
                int(814 / total) - 10,
                5,
                accent if k <= j else line,
            )
    else:
        label(53, 177, f"CHAPTER   {i+1:02}  /  {count:02}", 20)
        write(52, 213, ch["title"], 26, "body", muted, 388)
        line_at(53, 305, 374)
        ty = write(49, 338, step["action"], 56, "display", sand, 390, 1.065)
        write(53, ty + 33, TIPS[scene], 26, "body", muted, 373, 1.33)
        label(54, 766, f"STEP   {j+1:02}  /  {total:02}", 19)
        for k in range(total):
            rect(
                54 + int(383 * k / total),
                814,
                int(383 / total) - 10,
                4,
                accent if k <= j else line,
            )
    target = None
    if key == "intro":
        photos([("Maya", "Bride’s photo"), ("Preview", "Virtual try-on")])
    elif key == "pair":
        photos([("Maya", "Bride"), ("Linden", "Gown"), ("Preview", "AI preview")])
    elif key == "compare":
        photos([("Preview", "Linden"), ("Result", "Faye")])
    elif key == "satin":
        photos([("Linden", "Linden  /  JB-014"), ("Preview", "Maya’s preview")])
    elif key == "gown":
        photos([("Linden", "Full-length front")])
    elif key in ["pose", "outline"]:
        photos(
            [("Maya", "Head to toe" if key == "pose" else "Keep your waist visible")]
        )
        if key == "outline":
            for x, y, sign in [(73, 318, 1), (827, 1270, -1), (73, 751, 1)]:
                rect(x if sign == 1 else x - 127, y, 127, 5, border)
                draw.ellipse(
                    (x + 127 * sign - 8, y - 6, x + 127 * sign + 8, y + 10), fill=accent
                )
    elif key in ["message", "schedule", "friend"]:
        target = letter(key)
    else:
        target = screen(key.strip("~"), key.startswith("~"))
    return np.array(canvas), target


def order(film, guide):
    shots = []
    for i, ch in enumerate(guide["chapters"]):
        for j, s in enumerate(ch["steps"]):
            scene = s["scene"]
            keys = {
                "inbox": ["leadsnav", "inbox"] if i else ["compare", "inbox"],
                "key": ["keyview", "key"],
                "saved": ["tickkey", "saved"],
                "status": ["status", "submitdress"],
                "addphoto": ["front", "addphoto"],
                "second": ["secondentry", "second"],
                "shortlist": ["box1", "shortlist"],
                "shop": ["looksettings", "shop"],
                "send": ["send", "linkready"],
                "preview": ["previewbtn", "pick"],
                "photo": ["photo", "filename"],
                "again": (
                    ["again", "pick2"] if film != "first-try-on" else ["again", "first"]
                ),
                "reuse": (
                    ["reuseinfo", "reuse", "regenerate"]
                    if not vertical
                    else ["reuseinfo"]
                ),
                "faye": ["faye", "compare"],
                "share": ["share", "copied"],
                "regenerate": ["reuse", "regenerate", "faye"],
                "request": ["request", "sent"] if not vertical else ["faye", "request"],
            }.get(scene, [scene])
            if (
                scene
                in [
                    "sku",
                    "key",
                    "balance",
                    "reply",
                    "copy",
                    "links",
                    "purpose",
                    "days",
                    "angles",
                    "style",
                    "password",
                ]
                and len(keys) == 1
            ):
                keys = ["~" + scene, scene]

            end = (
                ch["steps"][j + 1]["at"]
                if j + 1 < len(ch["steps"])
                else (
                    guide["chapters"][i + 1]["at"]
                    if i + 1 < len(guide["chapters"])
                    else guide["duration"]
                )
            )
            portions = (
                [0]
                if len(keys) == 1
                else (
                    [0, 0.28 if keys[0].startswith("~") else 0.49]
                    if len(keys) == 2
                    else [0, 0.34, 0.68]
                )
            )
            for key, ratio in zip(keys, portions):
                args = (ch, s, i, len(guide["chapters"]), j, len(ch["steps"]), key)
                shots.append((round(FPS * (s["at"] + ratio * (end - s["at"]))), args))
    return shots


def pointer(frame, target, k, frames):
    x, y, w, h, click = target
    tx = x + round(0.88 * w)
    ty = y + round(0.77 * h)
    border = (174, 73, 22)
    pad = 9
    progress = min(1, k / 16)
    if k >= 8:
        for color, thickness in [((255, 249, 221), 9), (border, 5)]:
            cv2.rectangle(
                frame,
                (x - pad, y - pad),
                (x + w + pad, y + h + pad),
                color,
                thickness,
                cv2.LINE_AA,
            )
    if click:
        u = (1 - progress) ** 2
        tx += int((145 if tx < frame.shape[1] - 235 else -156) * u)
        ty += int((86 if ty < frame.shape[0] - 183 else -90) * u)
        if 16 <= k < 32:
            cv2.circle(frame, (tx, ty), 15 + 2 * (k - 16), border, 4, cv2.LINE_AA)
        if vertical or (x > 905 and w > 430):
            cv2.circle(frame, (tx, ty), 15, (255, 250, 223), -1, cv2.LINE_AA)
            cv2.circle(frame, (tx, ty), 15, border, 5, cv2.LINE_AA)
        else:
            pts = np.array(
                [(0, 0), (4, 40), (13, 31), (21, 48), (30, 44), (21, 27), (37, 26)],
                np.int32,
            ) + (tx, ty)
            pts = pts.astype("int32")
            cv2.fillPoly(frame, [pts], (37, 20, 10), cv2.LINE_AA)
            cv2.polylines(frame, [pts], True, (255, 253, 236), 3, cv2.LINE_AA)


def render(film, guide, sample):
    global vertical
    vertical = film != "shop-walkthrough"
    actions = order(film, guide)
    if not sample:
        track = OUT / (film + ".silent.mp4")
        out = av.open(str(track), "w")
        stream = out.add_stream("libx264", rate=FPS)
        stream.codec_context.width, stream.codec_context.height = (
            (900, 1600) if vertical else (1600, 900)
        )
        stream.codec_context.pix_fmt = "yuv420p"
        stream.codec_context.options = {
            "crf": "16",
            "preset": "veryfast",
            "bf": "0",
            "threads": "3",
        }
        stream.time_base = Fraction(1, FPS)
        stream.codec_context.time_base = Fraction(1, FPS)
    last = None
    for idx, (start, args) in enumerate(actions):
        key = args[-1]
        picture, target = slide(*args)
        if idx == 0:
            Image.fromarray(picture).save(OUT / (film + ".webp"), quality=91)
        end = (
            actions[idx + 1][0]
            if idx + 1 < len(actions)
            else round(FPS * guide["duration"])
        )
        length = end - start
        if sample:
            if target:
                pointer(picture, target, 32, length)
            im = Image.fromarray(picture)
            im.thumbnail((450, 800) if vertical else (640, 360))
            im.save(D / "checks" / f"{film}-{idx:02}-{key}.jpg", quality=90)
            continue
        if idx % 10 == 0:
            print(film, idx, len(actions), key, flush=True)
        # Variable frame rate keeps the controls sharp during a pause without encoding redundant frames.
        animated = target and target[-1]
        ticks = (
            set(range(min(length, 40 if animated else 12)))
            | set(range(0, length, 12))
            | {length - 1}
        )
        for k in sorted(ticks):
            frame = picture.copy()
            if target:
                pointer(frame, target, max(0, k - 6), length)
            if last is not None and k < 6:
                blend = (k + 1) / 7
                frame = cv2.addWeighted(last, 1 - blend, frame, blend, 0)
            vf = av.VideoFrame.from_ndarray(frame, format="rgb24")
            vf.time_base = Fraction(1, FPS)
            vf.pts = start + k
            for packet in stream.encode(vf):
                out.mux(packet)
        last = frame
    if sample:
        return
    for packet in stream.encode():
        out.mux(packet)
    out.close()
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-y",
            "-i",
            str(track),
            "-i",
            str(OUT / (film + ".wav")),
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "112k",
            "-movflags",
            "+faststart",
            str(OUT / (film + ".mp4")),
        ],
        check=True,
    )
    track.unlink()


if __name__ == "__main__":
    (D / "checks").mkdir(exist_ok=True)
    for film, guide in films.items():
        if len(sys.argv) == 1 or "--sample" in sys.argv or film in sys.argv:
            render(film, guide, "--sample" in sys.argv)
