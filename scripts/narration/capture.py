"""Record the built Glimpse UI in a fully offline example shop."""

from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlsplit
import json, os

ROOT = Path(__file__).resolve().parents[2]
BASE = "https://glimpse.example"
STATIC = ROOT / "artifacts/wedding-app/dist/public"
DEST = Path(os.getenv("GUIDE_BUILD", "qa-output/training"))
SHOTS = DEST / "shots"
SHOTS.mkdir(exist_ok=True, parents=True)
SRC = ROOT / "samples/tryon/results"
person = ROOT / "samples/tryon/subject.jpg"
satin = ROOT / "samples/tryon/gown-front.jpg"
faye = STATIC / "glimpse/faye.webp"
shop = dict(id=1, name="Juniper Bridal", slug="juniper", plan="trial", creditsBalance=3)
account = dict(organization=shop, venues=[shop])
dress1 = dict(
    id=1, status="in_stock", sku="JB-014", styleName="Linden", tryOnReady=False
)
dress2 = dict(
    id=2,
    status="in_stock",
    sku="JB-028",
    styleName="Faye",
    tryOnReady=True,
    frontImageObjectKey="/objects/faye.webp",
)
dresses = []
leads = [
    dict(
        id=1,
        email="maya@example.com",
        gown="Faye",
        sku="JB-028",
        createdAt="2026-07-16T12:45:00Z",
        shopId=1,
    )
]
book = dict(
    id=1,
    token="juniper-sample-book",
    url=BASE + "/try/juniper-sample-book",
    usable=True,
    dressCount=2,
    creditsUsed=0,
    status="active",
    expiresAt="2026-07-23T12:00:00Z",
    purpose="pre_appointment",
    shopId=1,
)
books = []
active = 1
signed_in = False
phase = "processing"
meta = {}


def fixture(r):
    global phase, active, signed_in
    u = r.request
    path = urlsplit(u.url).path

    def reply(data, status=200):
        return r.fulfill(json=data, status=status)

    if not u.url.startswith(BASE + "/"):
        return r.abort()
    if path == "/upload":
        return r.fulfill(status=200)
    if not path.startswith("/api/"):
        f = STATIC / path.lstrip("/")
        if f.is_file():
            return r.fulfill(path=f)
        return r.fulfill(
            content_type="text/html",
            body=(STATIC / "index.html")
            .read_text()
            .replace(
                "<head>", '<head><meta name="shop-auth-provider" content="password">'
            ),
        )
    p = path[5:]
    post = u.method == "POST"
    if p == "shop/register":
        signed_in = True
        return reply(dict(recoveryKey="•••• •••• •••• •••• •••• ••••"))
    if p == "shop/session" and not signed_in:
        return reply({}, 401)
    if p == "shop/session":
        return reply(dict(shopName=shop["name"], email="studio@example.com", id=1))
    if p == "retail/shop":
        return reply(dict(stores=[shop], slots=[], books=books, clients=[],
                          usage=[dict(plan="trial", paid=False, balance=3, threshold=5, continuity=False)],
                          inventory=[], messages=[], funnel=[], emailEnabled=False,
                          smsEnabled=False, whatsappEnabled=False,
                          leads=[dict(leads[0], stage="requested", shop=1, book=1,
                                      created=leads[0]["createdAt"], dress=2, notes="")]))
    if p == "retail/room":
        return reply(dict(looks=[], slots=[], preferences={}, stylist=False, follow=False))
    if p == "org":
        return reply(account)
    if p.endswith("dashboard"):
        return reply(dict(venue=shop, sessions=[], creditsBalance=3))
    if p == "dresses":
        if post:
            dresses.append(dress1 if not dresses else dress2)
            return reply(dresses[-1], 201)
        return reply(dict(dresses=dresses, total=len(dresses)))
    if p.endswith("/media"):
        if post:
            dress1.update(tryOnReady=True, frontImageObjectKey="/objects/linden.jpg")
            return reply({"coverage": "front"}, 201)
        return reply(dict(media=[]))
    if p == "lookbooks":
        if post:
            books.append(book)
            return reply(book, 201)
        return reply(dict(lookbooks=books))
    if p == "storage/uploads/request-url":
        return reply(
            dict(
                uploadURL=BASE + "/upload", objectPath="/objects/uploads/synthetic.jpg"
            )
        )
    if p.startswith("storage/objects/"):
        f = {
            "linden.jpg": satin,
            "faye.webp": faye,
            "result1.jpg": SRC / "satin.jpg",
            "result2.jpg": SRC / "faye.jpg",
        }.get(p.split("/")[-1], satin)
        return r.fulfill(path=f)
    if p == "leads":
        return reply(leads[0], 201) if post else reply(dict(leads=leads))
    if p.endswith("/jobs"):
        active = u.post_data_json["dressId"]
        phase = "processing"
        return reply(dict(shareToken="sample-fitting-" + str(active)), 202)
    if p.endswith("/forget"):
        return reply(dict(deleted=True))
    if p.startswith("try/"):
        return reply(
            dict(
                shopName=shop["name"],
                shopSlug="juniper",
                uploadToken="sample",
                usable=True,
                dresses=[dress1, dress2],
            )
        )
    if p.endswith("/reactions"):
        return reply(dict(looks=[]))
    if p.startswith("sessions/by-token/"):
        i = p[-1]
        return reply(
            dict(
                id=int(i),
                status=phase,
                venueId=1,
                shareToken=p.split("/")[-1],
                errorMessage=(
                    "This look did not pass review. Try another reference photo."
                    if phase == "failed"
                    else None
                ),
                generatedAssets=(
                    [
                        dict(
                            id=int(i),
                            assetType="image",
                            objectKey="/objects/result" + i + ".jpg",
                            displayOrder=1,
                        )
                    ]
                    if phase == "ready"
                    else []
                ),
            )
        )
    print("UNKNOWN", u.method, p)
    return reply({})


def shot(name, focus=None, fit=1, click=False, delay=220, scroll=None):
    if focus:
        focus.first.wait_for(state="visible")
    if scroll:
        scroll.first.evaluate(
            'el=>el.scrollIntoView({block:"center",behavior:"instant"})'
        )
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(delay)
    page.evaluate(
        "Promise.all(Array.from(document.images).map(i=>i.decode().catch(()=>{})))"
    )
    page.mouse.move(2, 2)
    b = focus.first.bounding_box() if focus else None
    meta[name] = dict(
        dim=list(page.viewport_size.values()),
        focus=list(b.values()) if b else None,
        fit=fit,
        click=click,
    )
    page.screenshot(path=SHOTS / (name + ".png"), animations="disabled")
    (DEST / "shots.json").write_text(json.dumps(meta, indent=2))
    print(name, " ".join(str(round(x)) for x in b.values()) if b else "")


def see(s):
    return page.get_by_text(s, exact=True).first


def btn(s):
    return page.get_by_role("button", name=s, exact=True).first


def go(s):
    page.goto(BASE + s)
    page.wait_for_timeout(450)


def setup(width, height):
    global page, loc
    page = browser.new_page(
        viewport=dict(width=width, height=height),
        device_scale_factor=1.6,
        permissions=["clipboard-read", "clipboard-write"],
    )
    loc = page.locator
    page.set_default_timeout(6500)
    page.route("**/*", fixture)
    page.on("pageerror", lambda e: print("PAGE ERROR", str(e)[:175]))


def shopflow():
    setup(1220, 800)
    go("/")
    shot("home", loc(".top-action"), 0.94, True, 550)
    loc(".top-action").click()
    loc("[name=shopName]").fill("Juniper Bridal")
    loc("[name=email]").fill("studio@example.com")
    shot("signup", loc("form"), 0.59)
    loc("[name=password]").fill("examplepassphrase-xxxx")
    shot("password", loc("button[type=submit]"), 0.54, True)
    loc("button[type=submit]").click()
    shot("keyview", None, 1)
    shot("key", btn("Copy key"), 0.64, True)
    btn("Copy key").click()
    shot("tickkey", loc(".saved-key input"), 0.64, True)
    loc(".saved-key input").check()
    shot("saved", btn("Open catalog"), 0.63, True)
    btn("Open catalog").click()
    loc("#sku").wait_for()
    page.add_style_tag(
        content="li[data-state=open], [role=region][aria-label*=Notifications] {visibility:hidden!important}"
    )
    shot("catalog", loc(".catalog-add summary"), 0.98, scroll=loc("#sku"))
    loc("#sku").fill("JB-014")
    shot("sku", loc("#sku"), 0.54)
    loc("#style").fill("Linden")
    shot("style", loc("#style"), 0.61)
    shot("status", loc("#status"), 0.68)
    shot("submitdress", btn("Add dress"), 0.68, True)
    btn("Add dress").click()
    shot("empty", see("Front photo needed"), 0.76, scroll=loc(".stock-list"))
    ref = loc(".stock-list select").first
    shot("front", ref, 0.55, True, scroll=ref)
    add = loc(".stock-list label").filter(has_text="Add photo").first
    shot("addphoto", add, 0.56, True)
    loc(".stock-list input[type=file]").first.set_input_files(satin)
    cb = loc('[aria-label="Select Linden"]')
    cb.wait_for()
    shot("ready", cb, 0.77, scroll=loc(".stock-list"))
    shot("angles", ref, 0.60, True, scroll=ref)
    if not loc("#sku").is_visible():
        see("Add a gown").click()
    loc("#sku").fill("JB-028")
    loc("#style").fill("Faye")
    shot("secondentry", loc("#style"), 0.84, scroll=loc("#style"))
    btn("Add dress").click()
    cb2 = loc('[aria-label="Select Faye"]')
    cb2.wait_for()
    shot("second", None, 1, scroll=loc(".stock-list"))
    cb.check()
    shot("box1", cb, 0.74, True, scroll=loc(".stock-list"))
    cb2.check()
    shot("shortlist", cb2, 0.86, True, scroll=loc(".stock-list"))
    build = loc(".selection-bar a")
    shot("build", build, 0.81, True, scroll=build)
    build.click()
    loc("#shop").wait_for()
    shot("looksettings", None, 1)
    shot("shop", loc("#shop"), 0.68, True)
    shot("purpose", loc("#purpose"), 0.65, True)
    loc("#days").fill("7")
    shot("days", loc("#days"), 0.59)
    shot("send", btn("Send lookbook"), 0.83, True, scroll=btn("Send lookbook"))
    btn("Send lookbook").click()
    invitation = loc(".invitation-ready")
    shot("linkready", invitation, 0.85, scroll=invitation)
    shot("previewbtn", loc(".invitation-ready a"), 0.7, True)
    copy = loc(".invitation-ready button").first
    shot("copy", copy, 0.66, True)
    copy.click()
    shot(
        "links",
        loc("section li button").filter(has_text="Copy invitation").first,
        0.77,
        scroll=loc("section li button").filter(has_text="Copy invitation").first,
    )
    go("/dashboard")
    shot(
        "balance",
        loc('a[href="#billing"]').last,
        0.85,
        delay=670,
        scroll=loc('a[href="#billing"]').last,
    )
    go("/leads")
    shot("leadsnav", loc('a[href="/leads"]'), 0.88, True)
    shot("inbox", loc(".gr-record summary"), 0.84)
    loc(".gr-record summary").first.click()
    shot("reply", loc(".gr-record a").first, 0.71, True, scroll=loc(".gr-record a").first)
    page.close()


def brideflow():
    global phase
    setup(414, 880)
    dress1.update(tryOnReady=True, frontImageObjectKey="/objects/linden.jpg")
    go("/try/juniper-sample-book")
    pick = loc("article button").first
    shot("pick", pick, 1, True, scroll=pick)
    pick.click()
    photo = see("Choose photo")
    shot("photo", photo, 0.82, True, scroll=photo)

    def upload():
        loc("#bride-photo").set_input_files(
            dict(name="Maya.jpg", mimeType="image/jpeg", buffer=person.read_bytes())
        )
        loc("#bride-email").fill("maya@example.com")

    loc("#bride-photo").set_input_files(
        dict(name="Maya.jpg", mimeType="image/jpeg", buffer=person.read_bytes())
    )
    shot("filename", see("Change photo"), 0.78)
    upload()
    email = loc("#bride-email")
    shot("email", email, 0.74, scroll=email)
    cb = loc("form:has(#bride-email) input[type=checkbox]").first
    shot("details", email, 0.82)
    shot("consent", cb, 0.66, True, scroll=cb)
    cb.check()
    submit = loc("button[type=submit]").last
    shot("generate", submit, 0.84, True, scroll=submit)
    submit.click()
    page.wait_for_timeout(700)
    shot("progress", loc('a[href^="/look/"]').last, 0.92)
    phase = "ready"
    req = btn("Request a fitting")
    req.wait_for()
    shot("first", delay=1900)
    again = btn("Try another dress")
    shot("again", again, 0.87, True, scroll=again)
    again.click()
    pick2 = loc("article button").nth(1)
    shot("pick2", pick2, 1, True, scroll=pick2)
    pick2.click()
    shot("reuseinfo", email, 0.84)
    shot("reuse", cb, 0.91, True, scroll=cb)
    cb.check()
    shot("regenerate", submit, 0.87, True, scroll=submit)
    submit.click()
    page.wait_for_timeout(500)
    phase = "ready"
    req.wait_for()
    shot("faye", delay=1900)
    share = btn("Share with your people")
    shot("share", share, 0.84, True, scroll=share)
    share.click()
    shot("copied", btn("Link copied"), 0.75)
    shot("request", req, 0.90, True, scroll=req)
    req.click()
    shot("sent", btn("Fitting request sent"), 0.82)
    delete = btn("Delete my try-on and photo")
    shot("delete", delete, 0.76, True, scroll=delete)
    delete.click()
    shot("deleted", see("Your try-on has been deleted."))
    go("/look/sample-fitting-2")
    love = loc("button").filter(has_text="Love it").first
    shot("vote", love, 0.92, True, scroll=love)
    go("/try/juniper-sample-book")
    pick.click()
    upload()
    cb.check()
    submit.click()
    page.wait_for_timeout(500)
    phase = "failed"
    shot("retry", btn("Try another photo"), 0.89, True)
    page.close()


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.getenv("CHROMIUM_PATH"), headless=True
        )
        try:
            shopflow()
            brideflow()
        finally:
            browser.close()
