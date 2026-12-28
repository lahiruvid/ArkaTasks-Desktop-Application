import { inflateSync } from "node:zlib";

/**
 * @typedef {object} PdfPage
 * @property {number} width In millimetres
 * @property {number} height
 * @property {string[]} texts In the order in which they were written
 */

/** @param {string} points */
const toMillimetres = (points) =>
  Math.round((Number(points) / 72) * 25.4 * 10) / 10;

/**
 * The pages of a PDF that jsPDF has made with its own fonts. The tests of the desktop app use it
 * too: the `pdftotext` of Windows mixes up the lines of a table.
 *
 * @param {Buffer} content
 * @returns {PdfPage[]}
 */
export function readPdf(content) {
  const source = content.toString("latin1");
  const sizes = source.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g);
  // Each page has one stream, and nothing else has one.
  const streams = [
    ...source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g),
  ].map(([, bytes]) =>
    inflateSync(Buffer.from(bytes, "latin1")).toString("latin1")
  );
  return [...sizes].map(([, width, height], i) => ({
    width: toMillimetres(width),
    height: toMillimetres(height),
    texts: [...streams[i].matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map(
      ([, text]) => text.replace(/\\(.)/g, "$1").replace(/\x96/g, "–")
    ),
  }));
}
