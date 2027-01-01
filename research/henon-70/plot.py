import gzip
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
import tarfile
import hashlib
from array import array

import matplotlib.pyplot as plt
from matplotlib import font_manager

data = Path(__file__).resolve().parents[2] / "apps/site/henon-data"
with tarfile.open(data / "henon-period-70.tar.gz") as archive:
    tree = gzip.decompress(archive.extractfile("paper/partition.txt.gz").read())
if hashlib.sha256(tree).hexdigest() != "e31606385fc052fb38a0905e9af9d5ab5325db2ff5bdd7a6224c56d100f9e461":
    raise ValueError("Partition digest mismatch")

u, v = array("d"), array("d")
stack = [(0, 0., 0., 1.5, 1.5)]
for line in tree.splitlines()[8:-1]:
    kind, depth, *_ = line.split()
    d, a, b, h, k = stack.pop()
    while d < int(depth):
        if d % 2:
            h /= 2
            stack.append((d + 1, a + h, b, h, k))
            a -= h
        else:
            k /= 2
            stack.append((d + 1, a, b + k, h, k))
            b -= k
        d += 1
    if d != int(depth):
        raise ValueError("Tree depth mismatch")
    if kind == b"C":
        u.append(b)
        v.append(0.3 * a)
if stack or len(u) != 957656:
    raise ValueError("Unexpected exceptional leaf count")

x, y = 0., 0.
xs, ys = [], []
for i in range(101000):
    x, y = 1 - 1.4 * x * x + y, 0.3 * x
    if i >= 1000:
        xs.append(x)
        ys.append(y)
site = data.parent
css = (site / "style.css").read_text()
themes = re.findall(r":root\s*\{([^}]+)\}", css)
if len(themes) != 2:
    raise ValueError("Expected light and dark website palettes")

with tempfile.TemporaryDirectory() as directory:
    font = Path(directory) / "plex.woff2"
    shutil.copyfile(site / "fonts/ibm-plex-sans-400-latin.woff2", font)
    subprocess.run(["woff2_decompress", str(font)], check=True)
    ttf = font.with_suffix(".ttf")
    font_manager.fontManager.addfont(ttf)
    plt.rcParams["font.family"] = font_manager.FontProperties(fname=ttf).get_name()
    plt.rcParams["axes.unicode_minus"] = False

    for theme, filename in zip(themes, ["partition.png", "partition-dark.png"]):
        colors = dict(re.findall(r"--([a-z-]+):\s*(#[0-9a-fA-F]{6})", theme))
        fig, ax = plt.subplots(figsize=(9, 4.6), layout="constrained")
        fig.set_facecolor(colors["surface"])
        ax.set_facecolor(colors["surface"])
        ax.scatter(xs, ys, s=0.22, color=colors["ink"], linewidths=0)
        ax.scatter(u, v, s=4, color=colors["accent"], linewidths=0)
        ax.set_xlabel("x", color=colors["ink"], fontsize=13)
        ax.set_ylabel("y", color=colors["ink"], fontsize=13)
        ax.spines[["right", "top"]].set_visible(False)
        ax.spines[["bottom", "left"]].set_color(colors["muted"])
        ax.tick_params(colors=colors["muted"], labelsize=12)
        fig.savefig(data / filename, dpi=160)
        plt.close(fig)
