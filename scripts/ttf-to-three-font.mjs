import fs from 'node:fs';
import opentype from 'opentype.js';

/**
 * Reverses contour winding order to match facetype.js reverseFontDirections=true
 * (required by Three.js 0.84 ShapeUtils hole triangulation for TrueType/WOFF fonts).
 */
function reverseCommands(commands) {
  const paths = [];
  let current = [];
  for (const cmd of commands) {
    if (cmd.type === 'M') {
      if (current.length) paths.push(current);
      current = [cmd];
    } else if (cmd.type !== 'Z') {
      current.push(cmd);
    } else {
      current.push(cmd);
      paths.push(current);
      current = [];
    }
  }
  if (current.length) paths.push(current);

  const out = [];
  for (const path of paths) {
    const start = path[0];
    if (!start || start.type !== 'M') continue;
    const segs = [];
    let px = start.x;
    let py = start.y;
    for (let i = 1; i < path.length; i += 1) {
      const c = path[i];
      if (c.type === 'L') {
        segs.push({ type: 'L', x0: px, y0: py, x: c.x, y: c.y });
        px = c.x; py = c.y;
      } else if (c.type === 'Q') {
        segs.push({ type: 'Q', x0: px, y0: py, x1: c.x1, y1: c.y1, x: c.x, y: c.y });
        px = c.x; py = c.y;
      } else if (c.type === 'C') {
        segs.push({ type: 'C', x0: px, y0: py, x1: c.x1, y1: c.y1, x2: c.x2, y2: c.y2, x: c.x, y: c.y });
        px = c.x; py = c.y;
      } else if (c.type === 'Z' && (px !== start.x || py !== start.y)) {
        segs.push({ type: 'L', x0: px, y0: py, x: start.x, y: start.y });
        px = start.x; py = start.y;
      }
    }
    if (!segs.length) continue;
    out.push({ type: 'M', x: px, y: py });
    for (let i = segs.length - 1; i >= 0; i -= 1) {
      const s = segs[i];
      if (s.type === 'L') out.push({ type: 'L', x: s.x0, y: s.y0 });
      else if (s.type === 'Q') out.push({ type: 'Q', x1: s.x1, y1: s.y1, x: s.x0, y: s.y0 });
      else if (s.type === 'C') out.push({ type: 'C', x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y1, x: s.x0, y: s.y0 });
    }
  }
  return out;
}

export function convertFontToThreeJson(inputPath, outputPath) {
  const font = opentype.loadSync(inputPath);
  const scale = (1000 * 100) / ((font.unitsPerEm || 2048) * 72);
  const glyphs = {};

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

    const cmds = reverseCommands((glyph.path && glyph.path.commands) || []);
    for (const cmd of cmds) {
      const t = cmd.type;
      if (t === 'M') {
        token.o += `m ${Math.round(cmd.x * scale)} ${Math.round(cmd.y * scale)} `;
      } else if (t === 'L') {
        token.o += `l ${Math.round(cmd.x * scale)} ${Math.round(cmd.y * scale)} `;
      } else if (t === 'Q') {
        token.o += `q ${Math.round(cmd.x * scale)} ${Math.round(cmd.y * scale)} ${Math.round(cmd.x1 * scale)} ${Math.round(cmd.y1 * scale)} `;
      } else if (t === 'C') {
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
