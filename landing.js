// The bundled source can be replaced with any genuine animated GIF.
// Read its per-frame delays, play it once, and release the landing screen
// after the complete animation. Strip looping metadata for single playback.

const INTRO_PLAYS = 1;
const STILL_HOLD_MS = 2000;
const CROSSFADE_MS = 1000;

function skipSubBlocks(bytes, position) {
  while (position < bytes.length) {
    const size = bytes[position++];
    if (size === 0) return position;
    position += size;
  }
  throw new Error("Incomplete GIF sub-block.");
}

export function prepareGif(source) {
  const bytes = new Uint8Array(source);
  if (bytes.length < 13 || String.fromCharCode(...bytes.subarray(0, 3)) !== "GIF") {
    return null; // A still image was supplied instead.
  }
  const headerEnd = 13 + ((bytes[10] & 0x80) ? 3 * (2 ** ((bytes[10] & 7) + 1)) : 0);
  let position = headerEnd;
  let delay = 0;
  let duration = 0;
  let frames = 0;
  let foundLoop = false;
  const loopBlocks = [];

  while (position < bytes.length) {
    const blockStart = position;
    const tag = bytes[position++];
    if (tag === 0x3b) break; // GIF trailer

    if (tag === 0x21) {
      const label = bytes[position++];
      const size = bytes[position];
      let loopExtension = false;
      if (label === 0xf9 && size === 4) {
        delay = bytes[position + 2] + 256 * bytes[position + 3];
      }
      if (label === 0xff && size === 11) {
        const application = String.fromCharCode(...bytes.subarray(position + 1, position + 12));
        const block = position + 12;
        if ((application === "NETSCAPE2.0" || application === "ANIMEXTS1.0")
            && bytes[block] === 3 && bytes[block + 1] === 1) {
          // A zero GIF repeat count means infinite looping, NOT one play.
          // For one play, remove the extension entirely.
          loopExtension = true;
          foundLoop = true;
          if (INTRO_PLAYS > 1) {
            bytes[block + 2] = INTRO_PLAYS - 1;
            bytes[block + 3] = 0;
          }
        }
      }
      position = skipSubBlocks(bytes, position);
      if (loopExtension && INTRO_PLAYS === 1) loopBlocks.push([blockStart, position]);
    } else if (tag === 0x2c) {
      // Image descriptor, optional local color table, and LZW image data.
      const packed = bytes[position + 8];
      position += 9;
      if (packed & 0x80) position += 3 * (2 ** ((packed & 7) + 1));
      position += 1; // Minimum LZW code size.
      position = skipSubBlocks(bytes, position);
      // Common browsers substitute ~100 ms for zero/one-centisecond delays.
      duration += delay < 2 ? 100 : 10 * delay;
      frames++;
      delay = 0;
    } else {
      throw new Error("Unexpected GIF block.");
    }
  }

  if (frames < 2) return { bytes, frames, duration: STILL_HOLD_MS / INTRO_PLAYS };

  if (INTRO_PLAYS === 1 && loopBlocks.length) {
    const kept = new Uint8Array(bytes.length - loopBlocks.reduce((sum, [a,b]) => sum + b-a, 0));
    let from = 0, to = 0;
    for (const [a,b] of loopBlocks) {
      kept.set(bytes.subarray(from, a), to);
      to += a-from;
      from = b;
    }
    kept.set(bytes.subarray(from), to);
    return { bytes: kept, frames, duration };
  }

  // Only insert a loop extension when multiple plays are requested.
  if (INTRO_PLAYS > 1 && !foundLoop) {
    const loop = Uint8Array.from([
      0x21, 0xff, 0x0b, ...Array.from("NETSCAPE2.0", c => c.charCodeAt(0)),
      0x03, 0x01, INTRO_PLAYS - 1, 0x00, 0x00
    ]);
    const withLoop = new Uint8Array(bytes.length + loop.length);
    withLoop.set(bytes.subarray(0, headerEnd), 0);
    withLoop.set(loop, headerEnd);
    withLoop.set(bytes.subarray(headerEnd), headerEnd + loop.length);
    return { bytes: withLoop, frames, duration };
  }

  return { bytes, frames, duration };
}

function setProgress(fraction) {
  const progress = Math.max(0, Math.min(1, fraction));
  document.getElementById("landing-progress-fill").style.transform = `scaleX(${progress})`;
  document.getElementById("landing-progress").setAttribute("aria-valuenow", Math.round(progress * 100));
}

// A fresh monotonic progress curve on each page load. Positive randomized
// speeds make the bar alternate between quicker and slower sections,
// while the endpoints and total opening time remain exact.
export function randomProgressCurve(random = Math.random, segments = 8) {
  const weights = Array.from({ length: segments }, () => 0.25 + 1.75 * random());
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const cumulative = [0];
  for (const weight of weights) cumulative.push(cumulative.at(-1) + weight / total);
  cumulative[cumulative.length - 1] = 1;
  return elapsed => {
    if (elapsed <= 0) return 0;
    if (elapsed >= 1) return 1;
    const x = elapsed * segments;
    const i = Math.floor(x), t = x - i;
    return cumulative[i] + (cumulative[i+1] - cumulative[i]) * t;
  };
}

// Progress reflects the elapsed opening sequence, reserving the final few
// percent until the SVG, workbook and visualization are actually ready.
function waitWithProgress(duration) {
  const progressCurve = randomProgressCurve();
  const start = performance.now();
  return new Promise(resolve => {
    let running = true;
    let frame;
    const tick = now => {
      if (!running) return;
      setProgress(0.95 * progressCurve((now - start) / duration));
      frame = requestAnimationFrame(tick);
    };
    setProgress(0);
    frame = requestAnimationFrame(tick);
    setTimeout(() => {
      running = false;
      cancelAnimationFrame(frame);
      setProgress(0.95);
      resolve();
    }, duration);
  });
}

// Call with the content already rendered behind the opaque landing layer.
export async function crossFadeLanding() {
  const landing = document.getElementById("landing");
  setProgress(1);
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    // Commit the full-progress bar while the landing screen is still opaque.
    landing.getBoundingClientRect();
    landing.classList.add("is-leaving");
    await new Promise(resolve => setTimeout(resolve, CROSSFADE_MS));
  }
  landing.hidden = true;
  document.getElementById("landing-image").removeAttribute("src");
}

export async function playLanding(url) {
  const img = document.getElementById("landing-image");
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let objectUrl;
  try {
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) throw new Error("Opening artwork could not be loaded.");
    const buffer = await response.arrayBuffer();
    const gif = prepareGif(buffer);
    const isGif = gif !== null;
    const mime = isGif ? "image/gif" : "image/png";
    const blob = new Blob([isGif ? gif.bytes : buffer], { type: mime });
    objectUrl = URL.createObjectURL(blob);
    // Begin counting from the first decoded frame, not the network request.
    img.src = objectUrl;
    await img.decode();
    const playTime = isGif && gif.frames > 1 ? gif.duration * INTRO_PLAYS : STILL_HOLD_MS;
    if (!isGif || gif.frames < 2) console.warn("Opening artwork is static; showing a still for 2 seconds.");
    await waitWithProgress(playTime);
  } catch (error) {
    console.warn("Skipping unavailable opening sequence:", error);
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
