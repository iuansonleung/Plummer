// Minimal XLSX reader for the existing survey table. No external libraries.
// XLSX files are ZIP containers with XML worksheets.
const utf8 = new TextDecoder();

function openZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let end = bytes.length - 22;
  const limit = Math.max(0, bytes.length - 65557);
  while (end >= limit && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < limit) throw new Error("Invalid Excel file: ZIP directory not found.");

  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error("Invalid Excel ZIP directory.");
    const method = view.getUint16(pos + 10, true);
    const length = view.getUint32(pos + 20, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const offset = view.getUint32(pos + 42, true);
    const name = utf8.decode(bytes.subarray(pos + 46, pos + 46 + nameLength));
    entries.set(name, { method, length, offset });
    pos += 46 + nameLength + extraLength + commentLength;
  }

  return {
    has: name => entries.has(name),
    async text(name) {
      const entry = entries.get(name);
      if (!entry) throw new Error("Missing Excel component: " + name);
      const { method, length, offset } = entry;
      if (view.getUint32(offset, true) !== 0x04034b50) throw new Error("Invalid Excel ZIP entry.");
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      const compressed = bytes.subarray(start, start + length);
      if (method === 0) return utf8.decode(compressed);
      if (method !== 8) throw new Error("Unsupported Excel compression method.");
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return utf8.decode(await new Response(stream).arrayBuffer());
    }
  };
}

const elements = (node, name) => Array.from(node.getElementsByTagNameNS("*", name));
const first = (node, name) => elements(node, name)[0];

function xml(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (elements(doc, "parsererror").length) throw new Error("Invalid Excel XML.");
  return doc;
}

function readRows(sheet, sharedStrings) {
  return elements(sheet, "row").map(row => {
    const cells = new Map();
    for (const cell of elements(row, "c")) {
      const address = cell.getAttribute("r");
      const column = address?.match(/^[A-Z]+/)?.[0];
      if (!column) continue;
      const type = cell.getAttribute("t");
      const value = first(cell, "v")?.textContent;
      if (type === "s" && value != null) cells.set(column, sharedStrings[Number(value)]);
      else if (type === "inlineStr") cells.set(column, elements(cell, "t").map(t => t.textContent).join(""));
      else if (type === "str") cells.set(column, value);
      else if (!type || type === "n") {
        if (value != null && value.trim() !== "" && Number.isFinite(Number(value))) cells.set(column, Number(value));
      }
    }
    return cells;
  });
}

// Convert the project's existing A–Y table into data records.
export function rowsToData(rows) {
  const labels = Array.from({length: 25}, (_, i) => String.fromCharCode(65 + i));
  const headerIndex = rows.findIndex(row => labels.every(label => [...row.values()].includes(label)));
  if (headerIndex < 0) throw new Error("The spreadsheet must contain column headings A–Y.");

  const header = rows[headerIndex];
  const columns = labels.map(label => [...header].find(([, value]) => value === label)[0]);
  const normalizedIndex = rows.findIndex(row => [...row.values()].some(value => String(value).trim().toLowerCase() === "normalized score"));
  const totalIndex = rows.findIndex(row => [...row.values()].some(value => String(value).trim().toLowerCase() === "total score"));
  const stop = totalIndex > headerIndex ? totalIndex : normalizedIndex;
  if (stop <= headerIndex) throw new Error("Keep the spreadsheet's Total Score and Normalized Score rows.");

  // Blank cells are ignored, and fractional votes split between adjacent categories.
  const data = labels.map((label, i) => {
    const votes = rows.slice(headerIndex + 1, stop)
      .map(row => row.get(columns[i]))
      .filter(value => typeof value === "number" && value >= 1 && value <= 3);
    return { label, votes };
  });
  const means = data.map(d => d.votes.length ? d.votes.reduce((a, b) => a + b, 0) / d.votes.length : 2);
  const maxDeviation = Math.max(...means.map(mean => Math.abs(mean - 2)));
  const normalizedRow = normalizedIndex >= 0 ? rows[normalizedIndex] : new Map();

  return data.map((d, i) => {
    // Use the workbook's saved normalized score; reproduce its symmetric
    // normalization from the votes if a formula has no cached numeric value.
    const cached = normalizedRow.get(columns[i]);
    const calculated = maxDeviation ? 100 * (means[i] - 2) / maxDeviation : 0;
    const score = typeof cached === "number" && Number.isFinite(cached) ? cached : calculated;
    return { ...d, score: Math.round(score * 1e10) / 1e10 };
  });
}

export async function loadWorkbook(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Could not load " + url);
  const zip = openZip(await response.arrayBuffer());
  const workbook = xml(await zip.text("xl/workbook.xml"));
  const relationships = xml(await zip.text("xl/_rels/workbook.xml.rels"));
  const sheetId = first(workbook, "sheet")?.getAttribute("r:id");
  const relationship = elements(relationships, "Relationship").find(rel => rel.getAttribute("Id") === sheetId);
  if (!relationship) throw new Error("Excel workbook has no readable first worksheet.");
  const target = relationship.getAttribute("Target");
  const sheetPath = new URL(target, "https://xlsx.invalid/xl/workbook.xml").pathname.slice(1);

  const sharedStrings = zip.has("xl/sharedStrings.xml")
    ? elements(xml(await zip.text("xl/sharedStrings.xml")), "si")
      .map(item => elements(item, "t").map(t => t.textContent).join(""))
    : [];
  return rowsToData(readRows(xml(await zip.text(sheetPath)), sharedStrings));
}
