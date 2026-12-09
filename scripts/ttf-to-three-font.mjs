import fs from 'node:fs';
import opentype from 'opentype.js';

/**
 * Converts a TTF/OTF/WOFF font file into Three.js FontLoader (facetype.js) JSON format.
 */
export function convertFontToThreeJson(inputPath, outputPath) {
  const font = opentype.loadSync(inputPath);
  const scale = (1000 * 100) / ((font.unitsPerEm || 2048) * 72);
  const glyphs = {};

  // Printable ASCII + typographic apostrophe / dashes
  const chars = [];
  for (let cp = 32; cp <= 126; cp += 1) chars.push(String.fromCharCode(cp));
  chars.push('\u2019', '\u2018', '\u2013', '\u2014', '\u00a0');

  for (const ch of chars) {
    const glyph = font.charToGlyph(ch);
    if (!glyph) continue;
    const token = {
      ha: Math.round((glyph.advanceWidth || 0) * scale),
      x_min: Math.round((glyph.xMin || 0) * scale),
      x_max: Math.round((glyph.xMax || 0) * scale),
      o: '',
    };

    const cmds = glyph.path && glyph.path.commands ? glyph.path.commands : [];
    for (const cmd of cmds) {
      const t = cmd.type;
      if (t === 'M') {
        token.o += `m ${Math.round(cmd.x * scale)} ${Math.round(cmd.y * scale)} `;
      } else if (t === 'L') {
        token.o += `l ${Math.round(cmd.x * scale)} ${Math.round(cmd.y * scale)} `;
      } else if (t === 'Q') {
        // THREE.Font expects quadratic curve endpoint first, then control point
        token.o += `q ${Math.round(cmd.x * scale)} ${Math.round(cmd.y * scale)} ${Math.round(cmd.x1 * scale)} ${Math.round(cmd.y1 * scale)} `;
      } else if (t === 'C') {
        // THREE.Font expects cubic curve endpoint first, then cp1, then cp2
        token.o += `b ${Math.round(cmd.x * scale)} ${Math.round(cmd.y * scale)} ${Math.round(cmd.x1 * scale)} ${Math.round(cmd.y1 * scale)} ${Math.round(cmd.x2 * scale)} ${Math.round(cmd.y2 * scale)} `;
      }
    }
    glyphs[ch] = token;
  }

  const familyName = (font.names && font.names.fontFamily && font.names.fontFamily.en) || 'OpenFont';
  const result = {
    glyphs,
    familyName,
    ascender: Math.round((font.ascender || 800) * scale),
    descender: Math.round((font.descender || -200) * scale),
    underlinePosition: Math.round(((font.tables?.post?.underlinePosition) ?? -100) * scale),
    underlineThickness: Math.round(((font.tables?.post?.underlineThickness) ?? 50) * scale),
    boundingBox: {
      yMin: Math.round((font.tables?.head?.yMin ?? -200) * scale),
      xMin: Math.round((font.tables?.head?.xMin ?? 0) * scale),
      yMax: Math.round((font.tables?.head?.yMax ?? 1000) * scale),
      xMax: Math.round((font.tables?.head?.xMax ?? 1000) * scale),
    },
    resolution: 1000,
    original_font_information: font.tables?.name || {},
  };

  fs.writeFileSync(outputPath, JSON.stringify(result));
}

if (process.argv[1] && process.argv[1].endsWith('ttf-to-three-font.mjs') && process.argv[2] && process.argv[3]) {
  convertFontToThreeJson(process.argv[2], process.argv[3]);
}
