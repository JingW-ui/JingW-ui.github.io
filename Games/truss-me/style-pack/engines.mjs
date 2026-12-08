/** Same role values as tokens.css, with an optional approved game palette. */
export function phaserTheme(Phaser, tokens) {
  const { palette, type, spacing, radii, border, motion } = tokens;
  const colors = Object.fromEntries(Object.entries(palette).map(([role, hex]) =>
    [role, Phaser.Display.Color.HexStringToColor(hex).color]));
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return {
    palette: colors,
    text: { fontFamily: type.family + ', system-ui', color: palette.ink, fontSize: type.scale[1] + 'px' },
    drawPlate(graphics, box, fill = 'surface') {
      const { x, y, width, height } = box;
      graphics.fillStyle(colors[fill], 1).fillRoundedRect(x, y, width, height, radii[1]);
      graphics.lineStyle(border, colors.ink, 1).strokeRoundedRect(x, y, width, height, radii[1]);
    },
    padding: spacing[2],
    duration: reduced ? 0 : motion.actionMs,
  };
}

/** The Phaser and three.js themes use the same surface roles as the eight DOM components. */
export function threeTheme(THREE, tokens) {
  const { palette, style, motion } = tokens;
  const colors = Object.fromEntries(Object.entries(palette).map(([role, hex]) => [role, new THREE.Color(hex)]));
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const toon = style === 'cel-shaded';
  const steps = new THREE.DataTexture(new Uint8Array([120, 205, 255]), 3, 1, THREE.RedFormat);
  steps.minFilter = steps.magFilter = THREE.NearestFilter;
  steps.generateMipmaps = false;
  steps.needsUpdate = true;
  return {
    palette: colors,
    material(role) {
      if (toon) return new THREE.MeshToonMaterial({ color: colors[role], gradientMap: steps });
      return new THREE.MeshLambertMaterial({ color: colors[role], flatShading: true });
    },
    light(scene) {
      const sky = new THREE.HemisphereLight('#fff4cf', colors.night, toon ? 2.2 : 2.35);
      const key = new THREE.DirectionalLight('#ffebcb', toon ? 2.65 : 2.15);
      key.position.set(-4, 8, 5);
      scene.add(sky, key);
      return { sky, key };
    },
    dispose() { steps.dispose(); },
    duration: reduced ? 0 : motion.actionMs,
  };
}
