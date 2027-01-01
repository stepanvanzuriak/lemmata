# Seventy periods, one search

[Read the article](../../apps/site/henon-70.html) or open the HTML directly in a browser. The figure and the interactive counts work offline. The [downloads](../../apps/site/henon-data/) include the draft, reference CSV and numerical reproduction package.

From the repository root, use a fresh directory for the extracted files.

```sh
mkdir -p /tmp/henon-example
tar -xzf apps/site/henon-data/henon-period-70.tar.gz -C /tmp/henon-example
cd /tmp/henon-example/paper
sha256sum -c SHA256SUMS
sh rerun.sh --saved
```

The saved run needs GNU C++20 with binary128, GNU coreutils and Python 3 on Linux. Look for 6,219,555 nodes, 70 matching rows and then 65,536 unresolved copies of a single injected sink. The wrapper checks that the negative control exits with status 2. For the full partition build, FLINT replay and restricted search, see the extracted README and run `sh rerun.sh --compare`.

To regenerate both light and dark plots, run `python3 research/henon-70/plot.py` from the repository root with Matplotlib and the woff2_decompress executable installed. The plots use the palettes in apps/site/style.css and the site’s bundled IBM Plex Sans font. The program reads the ordered leaf depths directly from the archive, checks the partition digest and reconstructs the centers in classical Hénon coordinates. It discards the first 1,000 iterates of the origin before plotting the next 100,000. This trajectory illustrates the map and is independent of the certification.

The slider stores pairs of cumulative nodes and individual work for each period in the article’s data-nodes attribute. Shared counts are cumulative nodes minus the running sum of individual work. The independent reference is a164-counts.csv.
