# Logo build tool

`build.py` writes every SVG file in `brand/logo/` and every PNG file in `brand/logo/png/`. To change the logo, change `build.py` and run it again: do not edit the files by hand.

## What you need

- **Python 3.12.** The committed files were built with Python 3.12.13.
- **The packages in `requirements.txt`**, at the exact versions given there:

  | Package | Licence | What it does here |
  |---|---|---|
  | `fonttools` | MIT | Takes the bold weight out of the variable font and converts the letters to paths |
  | `uharfbuzz` | Apache-2.0 | Places the letters with the font's kerning, as a browser does |
  | `resvg_py` | MIT | Renders the PNG files |

- **The Gabarito font**, which is not stored in this repository.

## The font

The name "Reimbear" is set in Gabarito Bold and converted to outlines, so the logo files need no font.

- File: `Gabarito[wght].ttf`, the variable font, version 1.000.
- Source: the Google Fonts repository, <https://github.com/google/fonts/tree/main/ofl/gabarito>.
- Licence: SIL Open Font License, version 1.1. Copyright 2023 The Gabarito Project Authors.
- SHA-256: `8650e2bd7747f7d74619fd7aecbcb0309e6f37b7964024f3fb15ae4833b67ca5`

Another version of the font can move the outlines of the name. Check the SHA-256 before you build.

## How to regenerate

Run these commands from the root of the repository. They keep the virtual environment and the font in a temporary folder, outside the repository.

```sh
work="$(mktemp -d)"
python3.12 -m venv "$work/venv"
"$work/venv/bin/python" -m pip install -r brand/tools/requirements.txt
curl -fL -o "$work/Gabarito.ttf" "https://raw.githubusercontent.com/google/fonts/6e618b080197e762c82eb52ec39e96b3cf677417/ofl/gabarito/Gabarito%5Bwght%5D.ttf"
shasum -a 256 "$work/Gabarito.ttf"
"$work/venv/bin/python" brand/tools/build.py "$work/Gabarito.ttf"
git status --short brand/logo
```

The last command prints nothing when `build.py` has not changed: the tool reproduces the committed SVG files byte for byte.

The PNG files are rendered from the same shapes in the same run. If a PNG file changes while no SVG file does, the renderer drew it differently on your system: compare the pictures before you commit it.

After a change to the logo, look at every file that changed, and update the table "Which file on which ground" in [the guidelines](../README.md) if a file was added or removed.
