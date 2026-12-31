import { categories, makeInkSamples, drawInkPixels, drawFilterPixels } from "./renderers.js";

// Hover mask: change these two values to customize the aperture.
// Slow animation settings (period in milliseconds; maximum render rate).
const RIM_ANIMATION = { period: 11000, fps: 12, spreadDuration: 1500, spreadFps: 24 };

const HOVER_MASK = {
  color: "#333333",
  radius: 0.25 // Circle radius relative to the smaller cell dimension
};

// The sharp rectangular mask is a single even-odd SVG path with a
// circular aperture. It remains separate from the ink canvas so its
// drop shadow can extend beyond the strip without being clipped.
export function hoverMaskPath(width, height, index, cellCount) {
  if (index < 0 || index >= cellCount || !width || !height) return "";
  const cellWidth = width / cellCount;
  const left = index * cellWidth;
  const right = left + cellWidth;
  const cx = left + cellWidth / 2;
  const cy = height / 2;
  const r = Math.min(cellWidth, height) * HOVER_MASK.radius;
  return `M ${left} 0 H ${right} V ${height} H ${left} Z
    M ${cx+r} ${cy} A ${r} ${r} 0 1 0 ${cx-r} ${cy}
    A ${r} ${r} 0 1 0 ${cx+r} ${cy} Z`;
}

// Fractional scores split one response evenly between adjacent categories.
function categoryShares(votes) {
  const weights = [0, 0, 0];
  for (const vote of votes) {
    const low = Math.floor(vote) - 1;
    const upper = Math.ceil(vote) - 1;
    if (low === upper) weights[low] += 1;
    else {
      weights[low] += Math.ceil(vote) - vote;
      weights[upper] += vote - Math.floor(vote);
    }
  }
  return weights.map(weight => votes.length ? 100 * weight / votes.length : 0);
}

function displayPercentages(shares) {
  // Largest remainder at one decimal keeps the displayed total at 100%.
  if (!shares.some(Boolean)) return [0, 0, 0];
  const tenths = shares.map(v => Math.floor(v * 10 + 1e-9));
  const order = shares.map((v, i) => i).sort(
    (a, b) => (shares[b] * 10 - tenths[b]) - (shares[a] * 10 - tenths[a])
  );
  const remainder = 1000 - tenths.reduce((a, b) => a + b, 0);
  for (let i = 0; i < remainder; i++) tenths[order[i % order.length]]++;
  return tenths.map(v => v / 10);
}


export function mountChromatography(data, spanWidth, lineWeights = {outer: 1, inner: .30, ray: .08}, updateScoreScale = () => {}) {
  const bar = document.getElementById("normalized-bar");
  const canvas = bar.querySelector(".ink-canvas");
  const hitLayer = bar.querySelector(".hit-layer");
  const hoverMask = document.getElementById("hover-mask");
  const maskPath = document.getElementById("hover-mask-path");
  maskPath.setAttribute("fill", HOVER_MASK.color);
  const filterCanvas = document.getElementById("filter-paper");
  const filterDetail = document.getElementById("filter-detail");
  const annotations = document.getElementById("filter-annotations");
  let currentDetail = null;
  const filterCache = new Map();
  let activeCell = null;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let animationRunning = false;
  let lastAnimationFrame = -Infinity;

  const inkSamples = makeInkSamples(data);

  function renderInk() {
    const bounds = bar.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    // Match the imported SVG line weights at the strip's display scale.
    const scale = bounds.width / spanWidth;
    for (const [kind, weight] of Object.entries(lineWeights)) {
      filterDetail.style.setProperty("--disk-" + kind + "-weight", scale * weight + "px");
    }
    filterDetail.style.setProperty("--strip-line-weight", scale + "px");
    const ratio = Math.min(window.devicePixelRatio || 1, 3200 / bounds.width);
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // The pigment raster stays unchanged; the separate SVG mask moves
    // independently on hover.
    ctx.putImageData(new ImageData(drawInkPixels(width, height, inkSamples), width, height), 0, 0);
    updateHoverMask();
  }

  function updateHoverMask() {
    const {width, height} = bar.getBoundingClientRect();
    const index = activeCell ? Number(activeCell.dataset.cellIndex) : -1;
    if (width && height) hoverMask.setAttribute("viewBox", `0 0 ${width} ${height}`);
    maskPath.setAttribute("d", hoverMaskPath(width, height, index, data.length));
  }
  // Resize the raster whenever the responsive rectangular strip changes.
  let pendingFrame = false;
  function queueInkRender() {
    if (pendingFrame) return;
    pendingFrame = true;
    requestAnimationFrame(() => {
      pendingFrame = false;
      renderInk();
    });
  }

  function renderFilter(now = performance.now()) {
    if (!currentDetail) return;
    // ResizeObserver passes entries instead of a timestamp.
    if (typeof now !== "number") now = performance.now();
    const bounds = filterCanvas.getBoundingClientRect();
    const size = Math.max(1, Math.round(Math.min(520, bounds.width * (window.devicePixelRatio || 1))));
    if (size < 2) return;
    if (filterCanvas.width !== size || filterCanvas.height !== size) {
      filterCanvas.width = size;
      filterCanvas.height = size;
    }
    const ctx = filterCanvas.getContext("2d");
    if (!ctx) return;
    const key = currentDetail.d.label + "-" + size;
    let pixels;
    if (reduceMotion.matches) {
      pixels = filterCache.get(key);
      if (!pixels) {
        pixels = drawFilterPixels(size, currentDetail.shares, currentDetail.d.label);
        if (filterCache.size >= 28) filterCache.clear();
        filterCache.set(key, pixels);
      }
    } else {
      const phase = (now % RIM_ANIMATION.period) / RIM_ANIMATION.period * Math.PI * 2;
      const spread = Math.max(0, Math.min(1, (now - currentDetail.startedAt) / RIM_ANIMATION.spreadDuration));
      pixels = drawFilterPixels(size, currentDetail.shares, currentDetail.d.label, phase, spread);
    }
    ctx.putImageData(new ImageData(pixels, size, size), 0, 0);
    lastAnimationFrame = now;
  }

  // Keep the slow rim movement smooth, without rendering every display
  // refresh. Browsers pause RAF in background tabs; reduced motion disables it.
  function animateRim(now) {
    if (!currentDetail || reduceMotion.matches) {
      animationRunning = false;
      return;
    }
    const spreading = now - currentDetail.startedAt < RIM_ANIMATION.spreadDuration;
    const fps = spreading ? RIM_ANIMATION.spreadFps : RIM_ANIMATION.fps;
    if (!document.hidden && now - lastAnimationFrame >= 1000 / fps) {
      renderFilter(now);
    }
    requestAnimationFrame(animateRim);
  }

  function startRimAnimation() {
    if (animationRunning || reduceMotion.matches || !currentDetail) return;
    animationRunning = true;
    requestAnimationFrame(animateRim);
  }

  reduceMotion.addEventListener("change", () => {
    renderFilter();
    startRimAnimation();
  });

function drawAnnotations(shares) {
  const shown = displayPercentages(shares);

  annotations.innerHTML = categories
    .map((category, i) => ({
      category,
      percentage: shown[i]
    }))
    .sort((a, b) => b.percentage - a.percentage)
    .map(({ category, percentage }) =>
      '<div class="annotation-item' +
  (percentage > 40 ? ' dominant' : '') + '">' +
        '<div class="annotation-label">' +
          category.label +
        '</div>' +
        '<div class="annotation-percent" style="color:' +
          category.color + '">' +
          percentage.toFixed(1) + '%' +
        '</div>' +
      '</div>'
    ).join("");
}

  function showDetail(d, shares, reactivated = false) {
    if (bar.closest(".strip-map")?.dataset.mode === "words") {
  updateScoreScale(d.score);
  return;
}
    if (currentDetail && currentDetail.d.label === d.label && !reactivated) return;
    currentDetail = { d, shares, startedAt: performance.now() };
    updateScoreScale(d.score);
    const shown = displayPercentages(shares);
    drawAnnotations(shares);
    filterCanvas.setAttribute("aria-label", "Circular preference chromatogram: " +
      categories.map((c, i) => c.label + " " + shown[i].toFixed(1) + " percent").join(", "));
    renderFilter();
    startRimAnimation();
  }

  function inspectCell(cell, d, shares) {
    const reactivated = activeCell !== cell;
    activeCell = cell;
    showDetail(d, shares, reactivated);
    updateHoverMask();
  }

  function clearFocus(cell) {
    if (cell && activeCell !== cell) return;
    activeCell = null;
    currentDetail = null;
    updateHoverMask();
    // Restore the empty paper, annotations and scale indicator immediately.
    // The background guides can keep rotating; pigment rendering stops.
    const ctx = filterCanvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, filterCanvas.width, filterCanvas.height);
    annotations.innerHTML = "";
    filterCanvas.setAttribute("aria-label", "Empty circular preference chromatogram");
    updateScoreScale(null);
  }

  for (const [index, d] of data.entries()) {
    const shares = categoryShares(d.votes);
    const shown = displayPercentages(shares);

    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "hit-cell";
    // Calculate sample standard deviation
    const n = d.votes.length;

    if (n > 1) {
     const mean = d.votes.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(
    d.votes.reduce((sum, v) => 
      sum + Math.pow(v - mean, 2), 0
    ) / (n - 1)
  );

  if (sd > 0.8) {
    cell.classList.add("is-divergent");
  }
}
    cell.dataset.cellIndex = index;
    cell.setAttribute("aria-label",
      "Cell " + d.label + ", " + categories.map((c, i) =>
        c.label + " " + shown[i] + " percent").join(", "));
    cell.addEventListener("pointerenter", () => inspectCell(cell, d, shares));
    cell.addEventListener("pointerleave", () => {
      if (!cell.matches(":focus-visible")) clearFocus(cell);
    });
    cell.addEventListener("focus", () => inspectCell(cell, d, shares));
    cell.addEventListener("blur", () => clearFocus(cell));
    cell.addEventListener("click", () => inspectCell(cell, d, shares));
    cell.addEventListener("keydown", event => {
      if (event.key === "Escape") clearFocus(cell);
    });
    hitLayer.appendChild(cell);
  }

  const cells = [...hitLayer.querySelectorAll(".hit-cell")];

const bracketLayer = document.createElement("div");
bracketLayer.className = "divergence-layer";
bar.parentElement.appendChild(bracketLayer);

for (let i = 0; i < cells.length;) {
  if (!cells[i].classList.contains("is-divergent")) {
    i++;
    continue;
  }

  const start = i;

  // Group consecutive divergent cells
  while (
    i < cells.length &&
    cells[i].classList.contains("is-divergent")
  ) {
    i++;
  }

  const bracket = document.createElement("div");
  bracket.className = "divergence-bracket";

  bracket.style.left = (start / cells.length * 100) + "%";
  bracket.style.width = ((i - start) / cells.length * 100) + "%";

  bracket.innerHTML = "<span>Area of Divergence</span>";

  bracketLayer.appendChild(bracket);
}

  // Start with an empty disk and hidden score marker; return to this
  // state every time the pointer or keyboard focus leaves the strip.
  updateScoreScale(null);
  renderInk();
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(queueInkRender).observe(bar);
    new ResizeObserver(renderFilter).observe(filterCanvas);
  }
  window.addEventListener("resize", () => {
    queueInkRender();
    renderFilter();
  });
  document.addEventListener("pointerdown", event => {
    if (!bar.contains(event.target)) clearFocus();
  });

  // Let the word-cloud overlay inspect the same underlying A–Y score data.
  // The existing disk, score scale and hover-mask state remain authoritative.
  return {
    inspectIndex(index) {
      if (!Number.isInteger(index) || !cells[index] || !data[index]) return;
      inspectCell(cells[index], data[index], categoryShares(data[index].votes));
    },
    clear: () => clearFocus()
  };
}
{
  const label = document.createElement("img");
  label.className = "analysis-cursor";
  label.src = "./cursor.svg";
  label.alt = "";
  label.hidden = true;
  label.setAttribute("aria-hidden", "true");
  document.body.appendChild(label);

  const strip = document.querySelector(".hit-layer");

  const hideLabel = () => {
    label.hidden = true;
  };

  strip.addEventListener("pointermove", (event) => {
    if (strip.closest(".strip-map")?.dataset.mode === "words") {
      hideLabel();
      return;
    }
    if (event.pointerType === "touch") return;

    label.hidden = false;

    const offset = -12;

    label.style.left = Math.max(
      8,
      event.clientX + offset + label.offsetWidth < window.innerWidth
        ? event.clientX + offset
        : event.clientX - label.offsetWidth - offset
    ) + "px";

    label.style.top = Math.max(
      8,
      event.clientY + offset + label.offsetHeight < window.innerHeight
        ? event.clientY + offset
        : event.clientY - label.offsetHeight - offset
    ) + "px";
  });

  strip.addEventListener("pointerleave", hideLabel);
  strip.addEventListener("pointercancel", hideLabel);
  window.addEventListener("scroll", hideLabel, { passive: true });
  window.addEventListener("blur", hideLabel);
  document.addEventListener("chromatogram:strip-mode", hideLabel);
}
