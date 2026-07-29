# Decorative images

Both are optional — the page falls back to plain backgrounds if they're missing.

| File | What it is | Where it shows |
|---|---|---|
| `collage.png` | Film-strip / popcorn collage | Right-hand panel of the hero ticket |
| `seats.jpg` | Red seat rows | Fixed along the bottom of the viewport, fading upward |

The extension doesn't have to match: the server looks up files by name, so
`seats.png` works even though the CSS asks for `seats.jpg`.

The cinema screen is a CSS glow, not a photo — a real image up there competes
with the heading and makes it hard to read.

## Keep them small

Resize to roughly 900px (collage) and 1400px (seats) and save around 80%
quality. These two were 2 MB together as exported; at those sizes they're
about 500 KB with no visible difference.

```python
from PIL import Image
im = Image.open("collage.png")
im.resize((900, 900)).save("collage.png", optimize=True)
```

## Tuning

Opacity lives in `../style.css` on `.theatre-seats` (0.38 dark / 0.22 light).
Raise it for a stronger photo, lower it if text gets hard to read.
