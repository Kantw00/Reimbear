"""Builds the Reimbear logo files: every SVG in brand/logo/ and every PNG in brand/logo/png/.

Usage: python build.py <path to Gabarito[wght].ttf>

The bear is drawn from the numbers in this file. The name is set in Gabarito Bold and
converted to outlines, so the files need no font. README.md says which packages to install
and where the font comes from.
"""

import argparse
import io
from pathlib import Path

import resvg_py
import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

LOGO_DIR = Path(__file__).resolve().parent.parent / "logo"
PNG_DIR = LOGO_DIR / "png"

BARK, HONEY, PAPER, EAR_ON_HONEY, BLACK = "#2A1710", "#FFC53D", "#FFFFFF", "#C98A1E", "#000000"

# File name suffix -> colours of the bear. `muzzle` fills the eyes and the muzzle, `ear` fills
# the inner ears; where one is missing, the ground shows through.
VARIANTS = {
    "": dict(fill=BARK, muzzle=HONEY, ear=HONEY),
    "-on-comb": dict(fill=BARK, muzzle=PAPER, ear=HONEY),
    "-on-honey": dict(fill=BARK, muzzle=PAPER, ear=EAR_ON_HONEY),
    "-dark": dict(fill=HONEY),
    "-bark": dict(fill=BARK),
    "-black": dict(fill=BLACK),
    "-white": dict(fill=PAPER),
}
GROUNDS = {
    "": "paper and white backgrounds",
    "-on-comb": "a comb background",
    "-on-honey": "a honey background",
    "-dark": "dark backgrounds",
    "-bark": "one colour, bark",
    "-black": "one colour, black",
    "-white": "one colour, white",
}
# The small bear for paper and white is also the one for comb.
SMALL_GROUNDS = {"": "paper, white and comb backgrounds"}
# Every suffix has these four files, except the suffixes in FEWER_FILES.
ALL_FILES = ("mark", "mark-small", "logo-horizontal", "logo-stacked")
FEWER_FILES = {
    # On comb the small bear is mark-small.svg, and no approved design shows the name on comb.
    "-on-comb": ("mark",),
    # The approved designs show the bark logo in one place: the top of a PDF.
    "-bark": ("logo-horizontal",),
}

# The bear is drawn in a square of 112 units whose top left corner is at (4, 4).
SQUARE = 112
CENTRE = 4 + SQUARE / 2
MARK_BOX = "4 6 112 108"  # the square, 2 units shorter at the top and at the bottom
SQUARE_BOX = "4 4 112 112"
SIDE_MARGIN = 5.5  # what the square leaves free on each side of the full bear

WORDMARK_TEXT = "Reimbear"
WORDMARK_WEIGHT = 700
LETTER_SPACING = -0.025  # em
# Horizontal logo: font size and gap, as parts of the side of the bear's square.
HORIZONTAL_SIZE, HORIZONTAL_GAP = 0.82 * SQUARE, 0.2 * SQUARE
# Stacked logo: the approved design sets the name at 84 px, 22 px below a bear of 210 px.
STACKED_SIZE, STACKED_GAP = 84 / 210 * SQUARE, 22 / 210 * SQUARE

APP_ICON_SIDE = 1024
APP_ICON_BEAR = 0.74  # side of the bear's square, as a part of the icon's side
# A phone can cut a maskable icon down to a circle of 80% of its side: the corners of the torn edge stay inside it.
APP_ICON_BEAR_MASKABLE = 0.64


def num(value):
    """A number with at most two decimals and no trailing zero."""
    return f"{value:.2f}".rstrip("0").rstrip(".")


def svg(view_box, title, body):
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view_box}" role="img">\n'
        f"<title>{title}</title>\n{body}\n</svg>\n"
    )


# --- the bear ---------------------------------------------------------------------------------


def torn_edge(teeth, depth, left=14, right=106, bottom=109):
    """The torn lower edge, drawn from right to left."""
    width = (right - left) / teeth
    return "".join(
        f"L{num(right - width * (i + 0.5))} {num(bottom - depth)}L{num(right - width * (i + 1))} {bottom}"
        for i in range(teeth)
    )


def ellipse(cx, cy, rx, ry):
    return f"M{num(cx - rx)} {cy}a{rx} {ry} 0 1 0 {num(2 * rx)} 0a{rx} {ry} 0 1 0 {num(-2 * rx)} 0Z"


def head(teeth, depth, holes):
    outline = f"M14 62C14 35 33 20 60 20S106 35 106 62V109{torn_edge(teeth, depth)}Z"
    return f'<path fill-rule="evenodd" d="{outline}{holes}"/>'


def mark(fill, muzzle=None, ear=None, small=False, fill_class="", muzzle_class=""):
    """The bear. The small version, for 32 px and below, has no inner ears and no mouth."""
    fill_attr = f' class="{fill_class}"' if fill_class else ""
    muzzle_attr = f' class="{muzzle_class}"' if muzzle_class else ""
    parts = []
    if small:
        if muzzle:
            parts.append(f'<rect{muzzle_attr} x="28" y="44" width="64" height="48" fill="{muzzle}"/>')
        parts.append(f'<g{fill_attr} fill="{fill}">')
        parts.append('<circle cx="27" cy="28" r="18"/><circle cx="93" cy="28" r="18"/>')
        parts.append(head(3, 16, ellipse(37, 54, 7, 7) + ellipse(83, 54, 7, 7) + ellipse(60, 76, 23, 15.5)))
        parts.append('<ellipse cx="60" cy="72" rx="11" ry="7.5"/>')
        parts.append("</g>")
    else:
        if muzzle:
            parts.append(f'<rect{muzzle_attr} x="30" y="46" width="60" height="46" fill="{muzzle}"/>')
        if ear:
            parts.append(
                f'<circle cx="22.5" cy="25" r="7" fill="{ear}"/><circle cx="97.5" cy="25" r="7" fill="{ear}"/>'
            )
        parts.append(f'<g{fill_attr} fill="{fill}">')
        for x, side in ((27, 1), (93, -1)):
            outer_ear = ellipse(x, 29, 17.5, 17.5) + ellipse(x - side * 4.5, 25, 6.5, 6.5)
            parts.append(f'<path fill-rule="evenodd" d="{outer_ear}"/>')
        parts.append(head(5, 11, ellipse(39, 57, 5, 5) + ellipse(81, 57, 5, 5) + ellipse(60, 75, 21, 15.5)))
        parts.append('<ellipse cx="60" cy="69" rx="8.5" ry="5.8"/>')
        parts.append("</g>")
        parts.append(
            f'<path d="M60 73V79M51 79.5Q55.5 84 60 79Q64.5 84 69 79.5" fill="none" stroke="{fill}" '
            'stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>'
        )
    return "\n".join(parts)


# --- the name ---------------------------------------------------------------------------------


class Wordmark:
    """The name in Gabarito Bold, as outlines."""

    def __init__(self, font_path):
        font = instancer.instantiateVariableFont(TTFont(font_path), {"wght": WORDMARK_WEIGHT})
        font_file = io.BytesIO()
        font.save(font_file)
        buffer = hb.Buffer()
        buffer.add_str(WORDMARK_TEXT)
        buffer.guess_segment_properties()
        # A browser keeps kerning but drops optional ligatures when letters are spaced.
        hb.shape(hb.Font(hb.Face(font_file.getvalue())), buffer, {"kern": True, "liga": False, "clig": False})
        glyph_names = font.getGlyphOrder()
        self.glyph_set = font.getGlyphSet()
        self.units_per_em = font["head"].unitsPerEm
        self.ascent, self.descent = font["hhea"].ascent, -font["hhea"].descent
        self.glyphs = [
            (glyph_names[info.codepoint], position.x_advance, position.x_offset, position.y_offset)
            for info, position in zip(buffer.glyph_infos, buffer.glyph_positions)
        ]
        advance = sum(glyph[1] for glyph in self.glyphs)
        self.width_em = advance / self.units_per_em + LETTER_SPACING * len(self.glyphs)

    def outline(self, x, top, size):
        """Path data and ink bounds of the name, for a text box at (x, top) with a line height of 1."""
        scale = size / self.units_per_em
        baseline = top + size / 2 + (self.ascent - self.descent) / 2 * scale
        path, bounds, cursor = SVGPathPen(self.glyph_set, ntos=num), BoundsPen(self.glyph_set), 0
        for name, advance, dx, dy in self.glyphs:
            place = (scale, 0, 0, -scale, x + (cursor + dx) * scale, baseline - dy * scale)
            self.glyph_set[name].draw(TransformPen(path, place))
            self.glyph_set[name].draw(TransformPen(bounds, place))
            cursor += advance + LETTER_SPACING * self.units_per_em
        return path.getCommands(), bounds.bounds


def logo_layouts(wordmark):
    """Layout name -> view box (x, y, width, height) and path data of the name."""
    path, ink = wordmark.outline(4 + SQUARE + HORIZONTAL_GAP, CENTRE - HORIZONTAL_SIZE / 2, HORIZONTAL_SIZE)
    horizontal = ((4, 6, ink[2] + SIDE_MARGIN - 4, 108), path)

    width = wordmark.width_em * STACKED_SIZE
    path, ink = wordmark.outline(CENTRE - width / 2, 4 + SQUARE + STACKED_GAP, STACKED_SIZE)
    half = max(CENTRE - ink[0], ink[2] - CENTRE, SQUARE / 2 - SIDE_MARGIN) + SIDE_MARGIN
    stacked = ((CENTRE - half, 6, 2 * half, ink[3] + SIDE_MARGIN - 6), path)
    return {"horizontal": horizontal, "stacked": stacked}


# --- the files --------------------------------------------------------------------------------


def svg_files(wordmark):
    """File name -> SVG text."""
    layouts = logo_layouts(wordmark)
    files = {}
    for suffix, colours in VARIANTS.items():
        ground = GROUNDS[suffix]
        wanted = FEWER_FILES.get(suffix, ALL_FILES)
        if "mark" in wanted:
            files[f"mark{suffix}.svg"] = svg(MARK_BOX, f"Reimbear mark, for {ground}", mark(**colours))
        if "mark-small" in wanted:
            files[f"mark-small{suffix}.svg"] = svg(
                MARK_BOX, f"Reimbear small mark, for {SMALL_GROUNDS.get(suffix, ground)}", mark(small=True, **colours)
            )
        for layout, (box, path) in layouts.items():
            if f"logo-{layout}" in wanted:
                files[f"logo-{layout}{suffix}.svg"] = svg(
                    " ".join(num(v) for v in box),
                    f"Reimbear logo, {layout}, for {ground}",
                    f'{mark(**colours)}\n<path fill="{colours["fill"]}" d="{path}"/>',
                )

    for name, bear in {"app-icon.svg": APP_ICON_BEAR, "app-icon-maskable.svg": APP_ICON_BEAR_MASKABLE}.items():
        scale = APP_ICON_SIDE * bear / SQUARE
        shift = num((APP_ICON_SIDE - APP_ICON_SIDE * bear) / 2 - 4 * scale)
        files[name] = svg(
            f"0 0 {APP_ICON_SIDE} {APP_ICON_SIDE}",
            "Reimbear app icon",
            f'<rect width="{APP_ICON_SIDE}" height="{APP_ICON_SIDE}" fill="{HONEY}"/>\n'
            f'<g transform="translate({shift} {shift}) scale({scale:.5f})">\n{mark(**VARIANTS["-on-honey"])}\n</g>',
        )
    # The tab icon follows the browser's colour scheme: bark bear on light tabs, honey bear on dark tabs.
    files["favicon.svg"] = svg(
        SQUARE_BOX,
        "Reimbear",
        f"<style>@media (prefers-color-scheme:dark){{.bear{{fill:{HONEY}}}.face{{fill:none}}}}</style>\n"
        + mark(small=True, fill_class="bear", muzzle_class="face", **VARIANTS[""]),
    )
    return files


def png_files(svgs):
    """File name -> PNG bytes."""

    def render(source, width):
        """The height follows from the view box."""
        return resvg_py.svg_to_bytes(svg_string=source, width=width, skip_system_fonts=True)

    square_mark = svg(SQUARE_BOX, "Reimbear", mark(**VARIANTS[""]))
    square_small_mark = svg(SQUARE_BOX, "Reimbear", mark(small=True, **VARIANTS[""]))
    return {
        "mark-512.png": render(square_mark, 512),
        "logo-horizontal-1200.png": render(svgs["logo-horizontal.svg"], 1200),
        "app-icon-1024.png": render(svgs["app-icon.svg"], 1024),
        "app-icon-512.png": render(svgs["app-icon.svg"], 512),
        "app-icon-192.png": render(svgs["app-icon.svg"], 192),
        "app-icon-maskable-512.png": render(svgs["app-icon-maskable.svg"], 512),
        "apple-touch-icon-180.png": render(svgs["app-icon.svg"], 180),
        "favicon-32.png": render(square_small_mark, 32),
        "favicon-48.png": render(square_small_mark, 48),
    }


def main():
    parser = argparse.ArgumentParser(description="Builds the Reimbear logo files.")
    parser.add_argument("font", type=Path, help="path to the Gabarito variable font, Gabarito[wght].ttf")
    svgs = svg_files(Wordmark(parser.parse_args().font))
    pngs = png_files(svgs)
    PNG_DIR.mkdir(parents=True, exist_ok=True)
    for name, text in svgs.items():
        (LOGO_DIR / name).write_text(text, encoding="utf-8", newline="\n")
    for name, data in pngs.items():
        (PNG_DIR / name).write_bytes(data)
    print(f"Wrote {len(svgs)} SVG files and {len(pngs)} PNG files to {LOGO_DIR}")


if __name__ == "__main__":
    main()
