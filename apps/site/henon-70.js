{
  const map = globalThis.document.querySelector(".map-link");
  const image = map.querySelector("img");
  const syncLink = () => {
    map.href = image.currentSrc || image.src;
  };
  image.addEventListener("load", syncLink);
  syncLink();
}

{
  const panel = globalThis.document.querySelector(".cutoff");
  const slider = panel.querySelector("#period");
  const rows = JSON.parse(panel.dataset.nodes);
  const maximum = rows.at(-1)[0];
  const count = new Intl.NumberFormat("en-US");
  const show = (id, value) => {
    panel.querySelector("#" + id).textContent = value;
  };

  function update() {
    const period = Number(slider.value);
    const [total, work] = rows[period - 1];
    const individual = rows
      .slice(0, period)
      .reduce((sum, row) => sum + row[1], 0);
    const shared = total - individual;
    show("cutoff", period);
    show("total", count.format(total));
    show("shared-count", count.format(shared) + " shared");
    show("individual-count", count.format(individual) + " individual");
    show(
      "work",
      "Period " +
        period +
        " alone required " +
        count.format(work) +
        " individual " +
        (work === 1 ? "node." : "nodes."),
    );
    panel.querySelector("#shared").style.width = (shared / maximum) * 100 + "%";
    panel.querySelector("#individual").style.width =
      (individual / maximum) * 100 + "%";
  }

  update();
  panel.hidden = false;
  slider.addEventListener("input", update);
}
