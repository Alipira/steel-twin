"""Assemble the single-file digital twin page.

    python scripts/build_twin.py   -> twin/index.html (publishable page)
                                      twin/preview.html (same page with a full HTML skeleton, for local browsers)

Inlines twin/src/style.css, twin/src/body.html, the validated model (twin/eaf_model.js),
the calibration table (twin/validation.json) and twin/src/app.js.
"""
from __future__ import annotations

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TWIN = os.path.join(ROOT, "twin")
FONTS = ("https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600"
         "&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap")


def read(*parts: str) -> str:
    with open(os.path.join(TWIN, *parts), encoding="utf-8") as fh:
        return fh.read()


def build() -> str:
    model = read("eaf_model.js")
    app = read("src", "app.js")
    for name, src in (("model", model), ("app", app)):
        if "</script" in src.lower():
            raise SystemExit(f"{name} source contains a closing script tag")
    validation = json.dumps(json.loads(read("validation.json")), separators=(",", ":"))
    return "\n".join([
        "<title>EAF Heat Twin</title>",
        '<link rel="preconnect" href="https://fonts.googleapis.com">',
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
        f'<link rel="stylesheet" href="{FONTS}">',
        "<style>", read("src", "style.css"), "</style>",
        read("src", "body.html"),
        '<script id="eaf-model">', model, "</script>",
        '<script type="application/json" id="validation-data">', validation, "</script>",
        "<script>", app, "</script>",
        "",
    ])


def main() -> None:
    page = build()
    with open(os.path.join(TWIN, "index.html"), "w", encoding="utf-8") as fh:
        fh.write(page)
    skeleton = ('<!doctype html><html lang="en"><head><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
                "<style>:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);"
                "padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif;"
                "background:#fafaf9}img{max-width:100%}[hidden]{display:none!important}</style></head><body>\n")
    with open(os.path.join(TWIN, "preview.html"), "w", encoding="utf-8") as fh:
        fh.write(skeleton + page + "</body></html>\n")
    print(f"twin/index.html {len(page.encode()) / 1024:.0f} KB")


if __name__ == "__main__":
    main()
