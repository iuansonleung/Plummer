PLUMMER PARK CHROMATOGRAM

Quick start
-----------
1. Extract every file into the same folder.
2. Open that folder in VS Code and launch Chromatography_Mapped.html with
   Live Server. Alternatively, run this command in the folder:

       python -m http.server 8000

   Then open http://localhost:8000/Chromatography_Mapped.html in a modern
   browser (such as current Chrome or Edge).
3. Hover over the strip to inspect the disk for each of the 25 cells.
   Keyboard Tab or a tap/click also works. The marker on the color scale
   updates to the selected cell's normalized score (-100 to +100).
   The detail area is half the viewport height; the disk matches that
   height unless a narrow screen requires shrinking it. The disk begins
   empty; the first inspection reveals its pigment and moves the score
   marker. The normalized score highlights exactly one activity zone.
   Zone divisions snap to the nearest complete swatch edges in scale.svg,
   so no color block is cut in half. Inactive zones are grayscale.
   The on-screen scale uses recolored SVG artwork variants generated
   from the unchanged external scale.svg file. This expresses score
   inclination, not actual survey-category proportions, which remain
   shown in the paper disc. Moving away from the strip restores the empty default disk,
   hides the annotations and marker, and stops pigment animation.
   Each new activation spreads pigment outward from the center in
   1.5 seconds with cubic ease-out, after which the gentle rim movement
   continues. The foreground inner circle masks the pigment at the center
   throughout the animation. The single white score marker has a soft shadow.
   The disc and scale always remain side by side, aligned to the outer
   edges of the strip's Ground outline and anchored below the strip; on narrow screens the annotation key
   may move below the disc and the disc shrinks to fit its column.
   The radial background guides rotate once every 120 seconds.
   The pigment rim has an 11-second travelling wave, while category
   proportions and medullary-ray angles remain fixed. Both animations
   respect the browser's reduced-motion preference.

Opening the HTML directly with a file:// URL will not work because
browsers restrict local file requests and JavaScript module imports.
No internet connection or CDN is required when using the local server.

Opening sequence
----------------
Chromatography_animation.gif is loaded before the visualization. A real
animated GIF will play once at its original frame timing, fitted to the
viewport without cropping. A thin bottom progress bar follows the
single playback cycle at a randomized, nonuniform speed and reaches 100%
when the content is ready. The opening then cross-fades into the visualization
over one second, followed by a 1.5-second soft left-to-right pigment reveal. Replace the GIF
file with your original animation.
The supplied file is actually a still PNG, so it is shown for two seconds
until a genuine animated GIF is supplied. Reduced-motion settings skip
the opening sequence.

Updating the content
--------------------
- Edit and save Chromatography.xlsx in Excel. Keep the first worksheet's
  A–Y column headings, raw response rows, Total Score and Normalized Score
  rows. Spreadsheet scores should remain numeric and between 1 and 3.
  Leave missing responses blank. Intermediate scores are split across
  adjacent categories.
- Recalculate the workbook before saving so the Normalized Score formulas
  have current cached values. If a normalized cell has no cached numeric
  value, the reader computes symmetric normalization from the raw scores.
- Replace Test Strip.svg with a revised Illustrator export if needed.
  Keep the Guideline layer, the 26 evenly spaced major guideline lines,
  and the first/last guide coordinates. The color overlay identifies
  boundaries by geometry, independently of Illustrator class names.
  The SVG line weights are preserved and also drive the filter disk.
  Name your updated SVG exactly Test Strip.svg (no (1) suffix).
  The artwork's crop is set in app.js.
- Replace scale.svg if you revise the color-scale artwork. Keep a viewBox
  and the rectangular clipping path defining the colored bar. The marker
  will align itself to the clipping rectangle without manual coordinates.
- Refresh the browser after saving either source. No data copying into
  the HTML is needed. If you rename a source, update FILES in app.js.

Scrolling image sections
------------------------
Ten full-width image blocks are placed below the disc and activity scale.
Each has a top divider aligned precisely to the visualization's layout.
Replace the blank placeholders in images/ with your own PNGs, keeping
the filenames 01.png through 10.png. If using JPEG, SVG, or another
format, change the corresponding image src in Chromatography_Mapped.html.
Images display at the full content width and preserve their original
aspect ratio, with no cropping. Edit each alt attribute to describe your
image. Navigation is by normal vertical scrolling.

File structure
--------------
Chromatography_Mapped.html   Minimal page markup
Test Strip.svg               Original external vector artwork
scale.svg                    External color-scale artwork
Chromatography_animation.gif Opening artwork (replace with animated GIF)
landing.js                   Full-screen introductory playback controller
Chromatography.xlsx          External source data
styles.css                   Spacing, alignment, line weights and guide rotation
app.js                       Loads files and maps SVG geometry
workbook.js                  Reads XLSX data without external libraries
visualization.js             Hover, focus, disk annotations and rim animation
renderers.js                 Pigment, color palette and paper textures
images/                       Ten replaceable image placeholders
README.txt                    These instructions


TEST STRIP — ACTIVITY LEVEL / WORD CLOUD
----------------------------------------
Use the two mode controls on the right of the Test Strip heading. Activity
Level is the default. Word Cloud cross-fades into the exact same normalized
A–Y rectangle, at all window sizes. The Ground outline, entrance labels and
historic building context remain in place. The pigment, hover mask, subdivision
guidelines and divergence brackets fade out only in Word Cloud mode.

Word mode:
- Hover or focus a word to highlight other instances of the same activity and
  inspect local and total mentions. The original paper disc and score marker
  respond to the underlying cell position.
- Hover the uncovered area of a strip cell to highlight its proposed activities.
- Hover one of the three activity categories on the existing Activity Scale to
  isolate the corresponding words.
- Click a word or cell to keep its selection. Click it again, click outside the
  strip, or press Escape to clear it.
- Return to Activity Level to restore all original strip interactions.

Data and typography:
word-cloud-data.json contains the 59 distinct terms, category assignments
from Sheet2 of Chromatography(3).xlsx, and 462 cell-level mentions from the ten
participants. The word layout is computed when the page loads, directly from
these counts, using measured glyphs of the page font. The same exponential
scale applies globally (font size = global scale × 18 × exp(0.09 × (count − 1))).
The global multiplier adjusts to fit the exact available rectangle and avoids
overlap. Long activity runs may be split at spatial zone boundaries.

The uploaded ZIP referenced General Sans but did not contain its font files.
Put your GeneralSans-Bold.woff2 and GeneralSans-Regular.woff2 in fonts/; if
General Sans is already installed locally it can also be used. Otherwise the
whole page and word cloud use the same sans-serif fallback. No font download
or external JavaScript dependencies are required.

New file: word-cloud.js — generates the cloud layout and controls the mode.
New file: word-cloud-data.json — exact activity counts by cell and category.
Edited: Chromatography_Mapped.html, styles.css, app.js and visualization.js.
All original workbook, SVG art, GIF, image, rendering and landing assets
have been retained from the uploaded project.

Word Cloud cell highlighting
----------------------------
The word-cloud view keeps a faint A–Y boundary grid. Hovering or selecting a
cell fills that exact cell light gray behind the words. Hovering or selecting
a word fills every source cell containing it (including disconnected runs),
while the existing text highlighting, pin/clear behavior and category
filtering continue to work. The grid is drawn inside the word-cloud SVG and
does not intercept mouse or touch interaction. Change .wc-cell-background
and .wc-cell-boundary in styles.css to adjust the gray fill and line weight.
