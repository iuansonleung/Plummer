import { loadWorkbook } from "./workbook.js";
import { mountChromatography } from "./visualization.js";
import { playLanding, crossFadeLanding } from "./landing.js";
import { loadWordCloudData, mountWordCloudMode, reportWordCloudError } from "./word-cloud.js";

// Change these filenames if you rename either source file.
const FILES = {
  strip: "./Test Strip.svg",
  workbook: "./Chromatography.xlsx",
  scale: "./scale.svg",
  landing: "./Chromatography_animation.gif"
};

// The cropped viewBox retains the complete strip artwork and labels.
const VIEWBOX = { x: 48, y: 296, width: 1120, height: 204 };
const SVG_NS = "http://www.w3.org/2000/svg";

// Locate the 26 cell boundaries by their geometry, not Illustrator's
// generated style classes (.st1, .st3, etc.), which may change on export.
export function findStripGuides(svg, cellCount) {
  const group = svg.querySelector("#Guideline");
  if (!group) throw new Error("The SVG needs a Guideline layer containing the strip's vertical guide lines.");

  const lines = [...group.querySelectorAll("line")].map(element => {
    const x = Number(element.getAttribute("x1"));
    const x2 = Number(element.getAttribute("x2"));
    const y1 = Number(element.getAttribute("y1"));
    const y2 = Number(element.getAttribute("y2"));
    return {element, x, top: Math.min(y1, y2), bottom: Math.max(y1, y2), x2};
  }).filter(line => Number.isFinite(line.x + line.x2 + line.top + line.bottom)
    && Math.abs(line.x - line.x2) <= 0.05 && line.bottom > line.top)
    .sort((a, b) => a.x - b.x);

  // The original export stores the 26 major boundaries as direct children.
  // If Illustrator regroups them, use the evenly spaced coordinates over
  // the complete span, including the nested minor guides.
  function evenlySpaced(list) {
    if (list.length < cellCount + 1) return null;
    const first = list[0], last = list.at(-1);
    const width = last.x - first.x;
    if (width <= 0) return null;
    const interval = width / cellCount;
    const major = Array.from({length: cellCount + 1}, (_, i) => {
      const x = first.x + i * interval;
      return list.find(l => Math.abs(l.x - x) <= 0.05
        && Math.abs(l.top - first.top) <= 0.05
        && Math.abs(l.bottom - first.bottom) <= 0.05);
    });
    if (major.some(l => !l)) return null;
    return {major, left: first.x, right: last.x, top: first.top, bottom: first.bottom, width};
  }

  const direct = lines.filter(line => line.element.parentElement === group);
  const result = (direct.length === cellCount + 1 ? evenlySpaced(direct) : null)
    || evenlySpaced(lines);
  if (!result) throw new Error("Cannot find " + (cellCount + 1) +
    " evenly spaced vertical boundaries. Keep the first and last guides and the Guideline layer.");

  // Identify a minor guide geometrically as well.
  const minor = lines.find(line => !result.major.some(major => Math.abs(major.x - line.x) <= 0.05));
  return {...result, minor};
}

async function loadStrip(url, cellCount) {
  const response = await fetch(url, {cache: "no-cache"});
  if (!response.ok) throw new Error("Could not load " + url +
    ". Check the exact filename (including spaces and any (1) suffix).");
  const doc = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
  if (doc.querySelector("parsererror") || doc.documentElement.localName !== "svg") {
    throw new Error("The strip file is not a valid SVG.");
  }

  const svg = doc.documentElement;
  const {left, right, top, bottom, width} = findStripGuides(svg, cellCount);

  svg.setAttribute("viewBox", [VIEWBOX.x, VIEWBOX.y, VIEWBOX.width, VIEWBOX.height].join(" "));
  svg.classList.add("strip-artwork");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Plummer Park test strip from SMB Entrance to Fountain Entrance");
  const artwork = document.getElementById("strip-map").appendChild(document.importNode(svg, true));

  // Same coordinate system for both the artwork and interactive color layer.
  const root = document.documentElement.style;
  root.setProperty("--art-aspect", VIEWBOX.width + " / " + VIEWBOX.height);
  root.setProperty("--span-left", (left - VIEWBOX.x) / VIEWBOX.width * 100 + "%");
  root.setProperty("--span-top", (top - VIEWBOX.y) / VIEWBOX.height * 100 + "%");
  root.setProperty("--span-width", width / VIEWBOX.width * 100 + "%");
  root.setProperty("--span-height", (bottom - top) / VIEWBOX.height * 100 + "%");
  root.setProperty("--cell-count", cellCount);
  return {artwork, spanWidth: width, spanHeight: bottom - top};
}

// Align the lower row and section rules to the actual Ground outline,
// independently of the guide-line span that maps the 25 pigment cells.
export function applyStripLayout(artwork) {
  const root = document.documentElement.style;
  // The fallback is the original Illustrator Ground outline's bounds.
  let left = 67.57, right = 1150.37;
  try {
    const bounds = artwork.querySelector("#Ground")?.getBBox();
    if (bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.width) && bounds.width > 0) {
      left = bounds.x;
      right = bounds.x + bounds.width;
    }
  } catch {
    // Retain the known outline bounds if geometry measurement is unavailable.
  }
  const start = (left - VIEWBOX.x) / VIEWBOX.width * 100;
  const end = (right - VIEWBOX.x) / VIEWBOX.width * 100;
  root.setProperty("--layout-left", start + "%");
  root.setProperty("--layout-right", (100 - end) + "%");
  root.setProperty("--layout-width", (end - start) + "%");
}

// Read the SVG's own exported styles after it has been mounted. The
// outline and guidelines on the disk therefore follow SVG line-weight edits.
function readLineWeights(artwork, cellCount) {
  const {major, minor} = findStripGuides(artwork, cellCount);
  const ground = artwork.querySelector("#Ground path, #Ground polyline, #Ground line");
  const widthOf = (element, fallback) => {
    if (!element) return fallback;
    const weight = parseFloat(getComputedStyle(element).strokeWidth);
    return Number.isFinite(weight) ? weight : fallback;
  };
  return {
    outer: widthOf(ground, 1),
    inner: widthOf(major[0].element, 0.30),
    ray: widthOf(minor?.element, 0.08)
  };
}

// Read the viewBox and actual color-bar geometry from the external scale
// artwork. Render it as an SVG image to keep its styles and IDs isolated.
export function readScaleGeometry(svg) {
  const viewBox = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const rect = svg.querySelector("clipPath rect");
  if (viewBox.length !== 4 || !viewBox.every(Number.isFinite)
    || viewBox[2] <= 0 || viewBox[3] <= 0 || !rect) {
    throw new Error("scale.svg needs a viewBox and a rectangular color-bar clipping path.");
  }
  const [x, y, width, height] = ["x", "y", "width", "height"]
    .map(key => Number(rect.getAttribute(key)));
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error("The color-bar clipping rectangle in scale.svg is invalid.");
  }
  const geometry = { viewBox, left: x, right: x + width, centerY: y + height / 2, radius: height * 0.30 };
  geometry.zoneBreaks = findSwatchBoundaries(svg, geometry);
  return geometry;
}

// Linear map: -100 = left edge, 0 = midpoint, +100 = right edge.
export function scorePosition(score, left, right) {
  const t = Math.max(0, Math.min(1, (Number(score) + 100) / 200));
  return left + (right - left) * t;
}

// Select exactly one activity zone, using the very same swatch edges
// for classification and recoloring. This keeps the marker in its zone.
const ACTIVITY_ZONES = ["Rest and Restore", "Connect and Gather", "Play and Celebrate"];

function zoneForX(x, breaks) {
  return x < breaks[0] ? 0 : x < breaks[1] ? 1 : 2;
}

export function activityZones(score, geometry) {
  if (score == null || !Number.isFinite(Number(score))) return [];
  const x = scorePosition(score, geometry.left, geometry.right);
  return [zoneForX(x, geometry.zoneBreaks)];
}

// Read the source artwork's actual fill colors so desaturation is baked
// into the SVG itself. This avoids browser-dependent filters and clipping
// on an externally referenced SVG image.
function svgFill(svg, element) {
  let fill = element.getAttribute("fill");
  for (const style of svg.querySelectorAll("style")) {
    for (const rule of style.textContent.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      const value = rule[2].match(/(?:^|;)\s*fill\s*:\s*(#[0-9a-f]{3,6})\b/i);
      if (value && rule[1].split(",").some(selector => {
        try { return element.matches(selector.trim()); } catch { return false; }
      })) fill = value[1];
    }
  }
  const inline = element.getAttribute("style")?.match(/(?:^|;)\s*fill\s*:\s*(#[0-9a-f]{3,6})\b/i);
  return inline ? inline[1] : fill;
}

function grayFill(color) {
  if (!color || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) return null;
  let hex = color.slice(1);
  if (hex.length === 3) hex = [...hex].map(c => c + c).join("");
  const channels = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  const luminance = Math.round(.2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2]);
  return "#" + luminance.toString(16).padStart(2, "0").repeat(3);
}

function setGray(svg, element, copy = element) {
  const gray = grayFill(svgFill(svg, element));
  if (gray) {
    copy.setAttribute("style", (copy.getAttribute("style") || "") + "; fill: " + gray + " !important;");
  }
}

// Find the palette rectangles that actually intersect the horizontal
// colored bar. Their left edges are the real transitions between colors.
function scaleSwatches(svg, geometry) {
  const {left, right, centerY} = geometry;
  return [...svg.querySelectorAll("g > rect")].filter(rect => {
    const x = Number(rect.getAttribute("x")), y = Number(rect.getAttribute("y"));
    const w = Number(rect.getAttribute("width")), h = Number(rect.getAttribute("height"));
    return w > 0 && h > 0 && x < right && x+w > left && y <= centerY && y+h >= centerY
      && grayFill(svgFill(svg, rect)) !== null;
  });
}

export function findSwatchBoundaries(svg, geometry) {
  const {left, right} = geometry;
  const edges = [...new Set(scaleSwatches(svg, geometry)
    .map(rect => Number(rect.getAttribute("x")))
    .filter(x => x > left && x < right))].sort((a,b) => a-b);
  if (edges.length < 2) throw new Error("The activity scale needs at least three color swatches.");
  // Snap the two nominal one-third divisions to the nearest actual
  // swatch starts. Each highlight therefore ends at a full-color edge.
  const nearest = target => edges.reduce((best, x) => Math.abs(x-target) < Math.abs(best-target) ? x : best);
  const breaks = [nearest(left+(right-left)/3),nearest(left+2*(right-left)/3)];
  if (breaks[0] >= breaks[1]) throw new Error("Cannot identify three distinct activity zones.");
  return breaks;
}

// Recolor entire palette swatches; never cut or change their geometry.
export function makeScaleVariant(source, geometry, zones) {
  const svg = source.cloneNode(true);
  const {viewBox, zoneBreaks} = geometry;
  const swatches = scaleSwatches(svg, geometry);
  if (!swatches.length) throw new Error("No colored swatches found in scale.svg.");

  for (const rect of swatches) {
    const x = Number(rect.getAttribute("x"));
    const zone = zoneForX(x, zoneBreaks);
    if (!zones.includes(zone)) setGray(svg, rect);
  }

  // Illustrator's three category labels are exported as text elements.
  // Use their wording where available, with document order as a fallback.
  [...svg.querySelectorAll("text")].forEach((label, index) => {
    const text = label.textContent.toLowerCase();
    const zone = text.includes("rest") ? 0 : text.includes("connect") ? 1
      : text.includes("celebrat") || text.includes("play") ? 2 : index;
    if (!zones.includes(zone)) {
      setGray(svg, label);
      for (const child of label.querySelectorAll("tspan")) setGray(svg, child);
    }
  });

  svg.setAttribute("viewBox", viewBox.join(" "));
  return new XMLSerializer().serializeToString(svg);
}

function svgDataUri(markup) {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);
}

async function loadScoreScale(url, data) {
  const response = await fetch(url, {cache: "no-cache"});
  if (!response.ok) throw new Error("Could not load " + url);
  const doc = new DOMParser().parseFromString(await response.text(), "image/svg+xml");
  if (doc.querySelector("parsererror") || doc.documentElement.localName !== "svg") {
    throw new Error("The score scale file is not a valid SVG.");
  }
  const geometry = readScaleGeometry(doc.documentElement);
  const {viewBox, left, right, centerY, radius} = geometry;
  const scale = document.getElementById("score-scale");
  scale.setAttribute("viewBox", viewBox.join(" "));
  // Let the visible colored bar, not the transparent SVG padding, define
  // the right column's edge. Preserve the original 50vw SVG artboard size.
  const barWidth = right - left;
  document.documentElement.style.setProperty("--scale-bar-fraction", barWidth / viewBox[2]);
  scale.parentElement.style.setProperty("--scale-art-width", viewBox[2] / barWidth * 100 + "%");
  scale.parentElement.style.setProperty("--scale-art-offset", (viewBox[0] - left) / barWidth * 100 + "%");

  const create = (tag, attributes, parent = scale) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    parent.appendChild(el);
    return el;
  };
  // Build the four possible artwork states up front and switch the
  // actual SVG image source on selection; no overlay/filter required.
  const states = [[0, 1, 2], [0], [1], [2]];
  const variants = new Map(states.map(zones => [
    zones.join(","), svgDataUri(makeScaleVariant(doc.documentElement, geometry, zones))
  ]));
  const scaleImage = create("image", {
    href: variants.get("0,1,2"), x: viewBox[0], y: viewBox[1],
    width: viewBox[2], height: viewBox[3]
  });

  // One small, solid white dot with a soft drop shadow (styles.css).
  const marker = create("circle", {
    class: "scale-marker", cx: 0, cy: 0, r: radius * 0.82,
    fill: "#ffffff", "aria-hidden": "true", visibility: "hidden"
  });
let selectedZones = [];
let hoveredZone = null;

function refreshScaleArtwork() {
  const zones = hoveredZone === null
    ? selectedZones
    : [hoveredZone];

  scaleImage.setAttribute(
    "href",
    variants.get(zones.join(","))
  );
}

function filterStrip(zone) {
  hoveredZone = zone;

  document.querySelectorAll(".hit-cell").forEach((cell, i) => {
    const cellZones = activityZones(data[i]?.score, geometry);

    cell.classList.toggle(
      "is-muted",
      zone !== null && !cellZones.includes(zone)
    );
  });

  refreshScaleArtwork();
  document.dispatchEvent(new CustomEvent("chromatogram:scale-zone", {detail:{zone}}));
}

const edges = [left, ...geometry.zoneBreaks, right];

for (let zone = 0; zone < 3; zone++) {
  const target = create("rect", {
    x: edges[zone],
    y: viewBox[1],
    width: edges[zone + 1] - edges[zone],
    height: viewBox[3],
    fill: "transparent",
    "pointer-events": "all",
    class: "scale-zone-hit"
  });

  target.addEventListener("pointerenter", event => {
    if (event.pointerType !== "touch") {
      filterStrip(zone);
    }
  });

  target.addEventListener("pointerleave", () => filterStrip(null));
  target.addEventListener("pointercancel", () => filterStrip(null));
}
  return score => {
    const zones = activityZones(score, geometry);
    selectedZones = zones;
refreshScaleArtwork();
    if (!zones.length) {
      marker.setAttribute("visibility", "hidden");
      scale.setAttribute("aria-label", "Normalized score scale. No cell selected.");
      return;
    }
    marker.setAttribute("visibility", "visible");
    const x = scorePosition(score, left, right);
    marker.setAttribute("transform", "translate(" + x + " " + centerY + ")");
    scale.setAttribute("aria-label", "Normalized score " + score + " on a scale from minus 100 to 100; activity level leans toward " + zones.map(zone => ACTIVITY_ZONES[zone]).join(" and "));
  };
}

function buildDiskGuides() {
  const group = document.getElementById("disk-rays");
  for (let i = 0; i < 36; i++) {
    const angle = i * Math.PI / 18;
    const line = document.createElementNS(SVG_NS, "line");
    for (const [key, value] of Object.entries({
      x1: 50 + 5.5 * Math.sin(angle), y1: 50 - 5.5 * Math.cos(angle),
      x2: 50 + 49.5 * Math.sin(angle), y2: 50 - 49.5 * Math.cos(angle)
    })) line.setAttribute(key, value);
    group.appendChild(line);
  }
}

async function start() {
  const status = document.getElementById("status");
  // Load the data/artwork in parallel with the opening animation.
  const introFinished = playLanding(FILES.landing);
  const wordCloudReady = loadWordCloudData().catch(error => { reportWordCloudError(error); return null; });
  try {
    const data = await loadWorkbook(FILES.workbook);
    const {artwork, spanWidth, spanHeight} = await loadStrip(FILES.strip, data.length);
    const updateScoreScale = await loadScoreScale(FILES.scale, data);
    buildDiskGuides();
    await introFinished;
    document.getElementById("visualization").hidden = false;
    applyStripLayout(artwork);
    const controller = mountChromatography(data, spanWidth, readLineWeights(artwork, data.length), updateScoreScale);
    // The word cloud is optional; a missing cloud data file cannot break the original strip.
    wordCloudReady.then(words => {
      if (words) return mountWordCloudMode(words, {width:spanWidth, height:spanHeight}, controller);
    }).catch(reportWordCloudError);
    status.hidden = true;
  } catch (error) {
    document.getElementById("visualization").hidden = true;
    status.textContent = "Unable to load the visualization: " + error.message +
      " Make sure the SVG and XLSX files are in this folder and open the HTML through a local web server.";
    console.error(error);
  } finally {
    await introFinished;
    await crossFadeLanding();
    // Once the landing screen has finished its cross-fade, reveal the
    // pigment from left to right over 1.5 seconds.
    if (!document.getElementById("visualization").hidden) {
      document.getElementById("strip-map").classList.add("reveal-ink");
    }
  }
}

start();
