// Data-driven pigment rendering. Visual settings are grouped at the top.
const colors = [
  "#27aae1", "#3ca2d8", "#4799d1", "#5291c9",
  "#5887c1", "#5f7fbb", "#6476b3", "#686bab",
  "#6b63a5", "#70599e", "#725098", "#764492",
  "#78398c", "#7b2987", "#822f82", "#89367e",
  "#8f3d7a", "#944476", "#9b4a70", "#a3506b",
  "#aa5865", "#b25e5f", "#b96458", "#bf6a51",
  "#c77046", "#cf763b", "#d77c2f"
];
export const categories = [
  { label: "Rest and Restore", color: "#27aae1" },
  { label: "Connect and Gather", color: "#7b2987" },
  { label: "Play and Celebrate", color: "#d77c2f" }
];

// Continuous paper-style ink field with a uniform, softly feathered band.
const inkSettings = {
  verticalEdgeDensity: 0.88, // keep both edges visibly pigmented
  verticalFeather: 0.16,     // subtle density transition near the boundary
  endFade: 0.035,
  opacity: 0.82,
  paperGrain: 0.045,  // subtle texture without altering the encoded hue
  inactiveOpacity: 0.48, // fade the surrounding ink on hover
  highlightCore: 0.16,    // fully opaque radius, relative to cell width
  highlightRadius: 0.39   // outer feathered radius, relative to cell width
};
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => t * t * (3 - 2 * t);
function smoothstep(a, b, x) {
  return smooth(clamp((x - a) / (b - a), 0, 1));
}
// Stable pseudo-random grain sampled in normalized strip coordinates.
function paperNoise(x, y) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function hexToRgb(hex) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}
export function makeInkSamples(data) {
  return data.map(d => {
  const normalized = clamp((d.score + 100) / 200, 0, 1);
  const rgb = hexToRgb(colors[Math.round(normalized * (colors.length - 1))]);
    return { rgb };
  });
}

export function drawInkPixels(width, height, inkSamples, selectedIndex = -1) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let x = 0; x < width; x++) {
    const u = (x + 0.5) / width;
    const cellPosition = u * inkSamples.length;
    // Horizontal distance from the center of the hovered cell, in cell widths.
    const highlightX = cellPosition - (selectedIndex + 0.5);
    // Smoothly blend adjacent centers, retaining the original color
    // of each cell at its center.
    const position = clamp(u * inkSamples.length - 0.5, 0, inkSamples.length - 1);
    const i = Math.floor(position);
    const a = inkSamples[i];
    const b = inkSamples[Math.min(i + 1, inkSamples.length - 1)];
    const t = smooth(position - i);
    const rgb = a.rgb.map((channel, c) => lerp(channel, b.rgb[c], t));
    const taper = smoothstep(0, inkSettings.endFade, Math.min(u, 1 - u));
    // The artwork defines the upper and lower bounds. Ink fills their
    // full span, with a subtle density roll-off rather than a white margin.
    const radius = 0.5;
    const core = radius - inkSettings.verticalFeather;
    const grainX = Math.floor(u * 1600);
    for (let y = 0; y < height; y++) {
      const v = (y + 0.5) / height;
      const distance = Math.abs(v - 0.5);
      // Convert both axes to cell-width units so the spotlight is circular
      // on screen, independent of the rectangular strip's aspect ratio.
      const highlightY = (v - 0.5) * height * inkSamples.length / width;
      const highlightDistance = Math.hypot(highlightX, highlightY);
      const emphasis = 1 - smoothstep(inkSettings.highlightCore, inkSettings.highlightRadius, highlightDistance);
      const highlight = selectedIndex < 0 ? 1 :
        lerp(inkSettings.inactiveOpacity, 1, emphasis);
      // Concentrate subtle paper texture near the center, leaving the
      // feathered upper and lower edges smooth.
      const edgeFade = lerp(1, inkSettings.verticalEdgeDensity, smoothstep(core, radius, distance));
      const grainStrength = inkSettings.paperGrain * (1 - smoothstep(0.02, radius, distance));
      const grain = 1 - grainStrength * paperNoise(grainX, Math.floor(v * 121));
      const alpha = inkSettings.opacity * taper * highlight * grain * edgeFade;
      const offset = 4 * (y * width + x);
      pixels[offset] = rgb[0];
      pixels[offset + 1] = rgb[1];
      pixels[offset + 2] = rgb[2];
      pixels[offset + 3] = alpha * 255;
    }
  }
  return pixels;
}

// Translate the three shares into angular extents around a paper ring.
// The sectors retain their precise proportions; only a small zone around
// each boundary is blended, to resemble pigment diffusion.
function buildSectors(shares) {
  const total = shares.reduce((sum, value) => sum + value, 0);
  let cursor = 0;
  return shares.map((share, i) => {
    const start = cursor;
    const extent = total ? share / total : 0;
    cursor += extent;
    return { start, end: cursor, extent, rgb: hexToRgb(categories[i].color) };
  }).filter(sector => sector.extent > 1e-10);
}

function angularPigment(turn, sectors) {
  if (!sectors.length) return [250, 249, 245];
  if (sectors.length === 1) return sectors[0].rgb;
  let index = sectors.findIndex(sector => turn < sector.end);
  if (index < 0) index = sectors.length - 1;
  const sector = sectors[index];
  const previous = sectors[(index + sectors.length - 1) % sectors.length];
  const next = sectors[(index + 1) % sectors.length];
  const fromStart = turn - sector.start, toEnd = sector.end - turn;
  const startBlend = Math.min(0.022, sector.extent * 0.22, previous.extent * 0.22);
  const endBlend = Math.min(0.022, sector.extent * 0.22, next.extent * 0.22);
  if (fromStart < startBlend) {
    const t = lerp(0.5, 1, smoothstep(0, startBlend, fromStart));
    return previous.rgb.map((channel, i) => lerp(channel, sector.rgb[i], t));
  }
  if (toEnd < endBlend) {
    const t = lerp(0.5, 1, smoothstep(0, endBlend, toEnd));
    return next.rgb.map((channel, i) => lerp(channel, sector.rgb[i], t));
  }
  return sector.rgb;
}

export function drawFilterPixels(size, shares, label, motionPhase = null, spreadProgress = 1) {
  const pixels = new Uint8ClampedArray(size * size * 4);
  // On activation the pigment front grows outward from the central
  // deposition point. Cubic ease-out starts the spread quickly and
  // gradually settles to zero velocity at the end of the 1.5 s duration.
  const progress = clamp(spreadProgress, 0, 1);
  if (progress === 0) return pixels;
  const spread = 1 - Math.pow(1 - progress, 3);
  const deposit = smoothstep(0, 0.12, progress);
  const sectors = buildSectors(shares);
  const tau = Math.PI * 2;
  // Each cell receives a stable, distinct pigment-front profile. Its angular
  // color proportions are still determined solely by the response data.
  // Rim width and contour irregularity are visual texture, not new metrics.
  const seed = String(label || "A").split("").reduce((n, c) => n * 31 + c.charCodeAt(0), 0);
  const random = salt => paperNoise(seed, salt);
  const phase = salt => random(salt) * tau;
  const contourWaves = [
    { frequency: 2 + Math.floor(random(1) * 3), amplitude: 0.030 + random(2) * 0.014, phase: phase(3) },
    { frequency: 5 + Math.floor(random(4) * 3), amplitude: 0.019 + random(5) * 0.010, phase: phase(6) },
    { frequency: 9 + Math.floor(random(7) * 5), amplitude: 0.010 + random(8) * 0.007, phase: phase(9) },
    { frequency: 17, amplitude: 0.005 + random(10) * 0.004, phase: phase(11) }
  ];
  const rimPhases = [phase(12), phase(13), phase(14)];
  const densityPhase = phase(15);
  const averageFront = 0.71 + (random(16) - 0.5) * 0.035;

  // Medullary-ray-like pigment streaks: 0–3 per disk, seeded by cell.
  // They inherit the local angular pigment color, not a new data variable.
  const rayCount = Math.floor(random(21) * 4);
  const rays = Array.from({length: rayCount}, (_, i) => {
    const salt = 100 + i * 7;
    return {
      turn: random(salt),
      // A minority of rays form broader pigment ribbons.
      width: random(salt + 5) < 0.35
        ? 0.012 + 0.011 * random(salt + 1)
        : 0.003 + 0.0065 * random(salt + 1),
      start: 0.11, // inner circle radius 5.5 / 50
      end: 0.69 + 0.15 * random(salt + 3),
      strength: 0.22 + 0.17 * random(salt + 4)
    };
  });
  // Precompute pigment and capillary profiles for fast hover updates.
  const angular = Array.from({length: 1536}, (_, i) => {
    const turn = i / 1536;
    const theta = turn * tau;
    // Slowly travelling radial waves move the otherwise stable pigment
    // front inward and outward. They do not rotate or alter angular shares.
    const motion = motionPhase == null ? 0 :
      0.027 * Math.sin(3 * theta - motionPhase + rimPhases[0]) +
      0.012 * Math.sin(5 * theta + 2 * motionPhase + rimPhases[1]);
    const front = clamp(averageFront + contourWaves.reduce((sum, wave) =>
      sum + wave.amplitude * Math.sin(wave.frequency * theta + wave.phase), 0) + motion, motionPhase == null ? 0.61 : 0.60, motionPhase == null ? 0.82 : 0.84);
    const thickness = clamp(0.50 + 0.31 * Math.sin(2 * theta + rimPhases[0]) +
      0.20 * Math.sin(5 * theta + rimPhases[1]) +
      0.12 * Math.sin(9 * theta + rimPhases[2]), 0, 1);
    const rayChannels = [];
    for (const ray of rays) {
      const delta = Math.abs(turn - ray.turn);
      const distance = Math.min(delta, 1 - delta);
      // Use a broad Gaussian feather rather than an abrupt narrow
      // channel. Both narrow and wide rays dissolve into the local wash.
      const sigma = Math.max(0.0065, ray.width * 0.77);
      if (distance < 6.5 * sigma) {
        rayChannels.push({
          start: ray.start,
          end: Math.min(ray.end, front + 0.018),
          strength: ray.strength,
          distance,
          sigma
        });
      }
    }
    return {
      rgb: angularPigment(turn, sectors),
      front,
      sigma: lerp(0.022, 0.079, thickness),
      density: 0.91 + 0.09 * Math.sin(3 * theta + densityPhase),
      rayChannels
    };
  });
  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5) / size * 2 - 1;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size * 2 - 1;
      // Radially expand the complete pigment pattern, leaving angles and
      // data proportions intact. At full spread the original geometry returns.
      const radius = Math.hypot(dx, dy) / spread;
      if (radius >= 1) continue;
      // Start at 12 o'clock, clockwise: rest, connect, celebrate.
      const theta = Math.atan2(dy, dx) + Math.PI / 2;
      const turn = (theta / tau + 1) % 1;
      const profile = angular[Math.floor(turn * angular.length)];
      const color = profile.rgb;
      const grain = paperNoise(Math.floor((dx + 1) * 320), Math.floor((dy + 1) * 320));

      // Irregular capillary front, stronger pigment along the perimeter,
      // and a pale translucent wash toward the center of the filter.
      const front = profile.front;
      const ringCenter = front - profile.sigma * 0.83;
      const ring = Math.exp(-0.5 * Math.pow((radius - ringCenter) / profile.sigma, 2));
      const wash = 0.10 + 0.24 * smoothstep(0.12, 0.65, radius);
      const inwardFade = smoothstep(0.05, 0.22, radius);
      const outwardFade = 1 - smoothstep(front - 0.012, front + 0.040, radius);
      // Fine colored streaks concentrate the same pigment as their
      // local rim sector and fade gradually into the surrounding wash.
      let rayIntensity = 0;
      for (const ray of profile.rayChannels) {
        // Reach the inner circle itself, then soften only the far end.
        const lengthFade = smoothstep(ray.start - 0.006, ray.start, radius) *
          (1 - smoothstep(ray.end - 0.10, ray.end + 0.045, radius));
        // Preserve a soft physical width as a ray approaches the center,
        // instead of allowing the angular wedge to sharpen to a point.
        const sigma = ray.sigma * 0.65 / Math.max(0.30, radius);
        const feather = Math.exp(-0.5 * Math.pow(ray.distance / sigma, 2)) *
          (1 - smoothstep(2.25 * sigma, 3 * sigma, ray.distance));
        rayIntensity = Math.max(rayIntensity, ray.strength * lengthFade * feather);
      }
      const basePigment = clamp(wash + 0.65 * ring * profile.density, 0, 1) * inwardFade;
      // Let the rays reach the inner circle independently of the pale
      // center of the wash, so they remain visible right at its outline.
      const concentratedPigment = basePigment + (1 - basePigment) * rayIntensity;
      const pigment = sectors.length ? clamp(concentratedPigment *
        outwardFade * (0.92 + 0.08 * grain), 0, 0.96) : 0;
      const offset = 4 * (y * size + x);
      // Only pigment is painted; the paper's base remains transparent.
      for (let c = 0; c < 3; c++) pixels[offset + c] = color[c];
      pixels[offset + 3] = 255 * pigment * deposit * (1 - smoothstep(0.985, 1, radius));
    }
  }
  return pixels;
}

