const bayer4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export function canvasTheme(tokens, context) {
  const { palette, style } = tokens;
  if (style === 'pixel' || style === '1-bit-dither') context.imageSmoothingEnabled = false;
  return {
    dither(x, y, width, height, coverage, cell = 2, role = 'surface') {
      const threshold = Math.round(Math.max(0, Math.min(1, coverage)) * 16);
      context.fillStyle = palette[role];
      for (let row = 0; row < height; row += cell) {
        for (let column = 0; column < width; column += cell) {
          if (bayer4[(row / cell % 4) * 4 + column / cell % 4] < threshold) {
            context.fillRect(x + column, y + row, Math.min(cell, width-column), Math.min(cell, height-row));
          }
        }
      }
    },
    layeredInk(outlineRole = 'ink') {
      context.strokeStyle = palette[outlineRole];
      context.lineWidth = tokens.border;
      context.lineCap = 'round';
      context.lineJoin = 'round';
    },
  };
}

export function motionTheme(tokens, reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
  const { motion } = tokens;
  return {
    easing: motion.ease,
    fast: reduced ? 0 : motion.fastMs,
    contact: reduced ? 0 : motion.actionMs,
    idle: reduced ? 0 : motion.idleMs,
  };
}
