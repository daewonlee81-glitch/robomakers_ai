"""Make logo.png (transparent, cropped) and favicon.png (64x64) from the logo source.

Usage: python3 -I tools/make_logo.py SRC OUTDIR
Near-white pixels (all channels >= 235) connected to the image border become
transparent (flood fill), so the white robot face inside the bubble stays.
"""
import os
import sys
from collections import deque

from PIL import Image

THRESH = 235


def make(src, outdir):
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    px = im.load()

    def white(x, y):
        r, g, b, _ = px[x, y]
        return r >= THRESH and g >= THRESH and b >= THRESH

    seen = [[False] * w for _ in range(h)]
    q = deque()
    for x in range(w):
        q.extend([(x, 0), (x, h - 1)])
    for y in range(h):
        q.extend([(0, y), (w - 1, y)])
    while q:
        x, y = q.popleft()
        if not (0 <= x < w and 0 <= y < h) or seen[y][x] or not white(x, y):
            continue
        seen[y][x] = True
        px[x, y] = (255, 255, 255, 0)
        q.extend([(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)])

    box = im.getchannel("A").getbbox()
    logo = im.crop(box)
    os.makedirs(outdir, exist_ok=True)
    logo.save(os.path.join(outdir, "logo.png"))

    side = max(logo.size)
    sq = Image.new("RGBA", (side, side), (255, 255, 255, 0))
    sq.paste(logo, ((side - logo.width) // 2, (side - logo.height) // 2))
    sq.resize((64, 64), Image.LANCZOS).save(os.path.join(outdir, "favicon.png"))
    print("logo", logo.size, "favicon (64, 64)")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: make_logo.py SRC OUTDIR")
    make(sys.argv[1], sys.argv[2])
