# Type Making Game

Draw your own font against the clock. A glyph appears, you get a few seconds to draw it, and when you're done the game turns your drawings into a real `.otf` font you can install and type with.

**Play it here: https://aheathne.github.io/type-making-game/**

## How it works

1. **Set Up** – pick your tools (pen, smoothing, guide lines, straight-line), the seconds per glyph, and which glyph sets to draw (`ABC`, `abc`, `123`, `.,!?-()`).
2. **Countdown** – 3, 2, 1, START!
3. **Draw** – each glyph gets its own timer. Undo, Clear, or hit Next to move on.
4. **Final page** – see everything you drew, click any glyph to try it again, then **Export .otf** and name your font.

Strokes are drawn as centerlines and converted to filled outlines on export (mitered joins, round caps, and closed loops like "O" keep their holes), then written to a font file with [opentype.js](https://github.com/opentypejs/opentype.js). Every glyph is aligned to the same baseline and given consistent side bearings, so the result is usable as a real font.

## Run it locally

It's a static site with no build step. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
```

An internet connection is needed for the Comic Relief web font.

## Notes

- **Test mode:** tick the "test mode" box on the Set Up screen (or add `?test` to the URL) to play just 5 glyphs spread across your selection. It's temporary and marked `TEMP TEST MODE` in the code.
- The exported file is a TrueType-flavored OpenType font with a `.otf` extension. It installs and works normally; it just isn't CFF/PostScript-outline under the hood.
- Layout is a fixed 1280×720 stage scaled to fit the window, built from exact coordinates in the Figma design.

## Project layout

| Path | What it is |
| --- | --- |
| `index.html` | All six screens (Front, Instructions, Set Up, Countdown, Play, Final) |
| `style.css` | Notebook / graph-paper styling |
| `app.js` | Game flow, drawing tools, stroke-to-outline geometry, `.otf` export |
| `assets/` | Grid-paper backgrounds and icons exported from the design |
| `tools/make_grid_bg.py` | Rebuilds a rotated grid-paper background from a screenshot |
| `vendor/opentype.min.js` | [opentype.js](https://github.com/opentypejs/opentype.js) (MIT) |

Font: [Comic Relief](https://fonts.google.com/specimen/Comic+Relief) via Google Fonts (SIL OFL).
