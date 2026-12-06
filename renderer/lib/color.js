/* ============================================================
   Colour arithmetic the stylesheet cannot do for itself.

   A member and an account each carry a colour of their own, chosen from a
   fixed palette and stored with the record. That colour arrives as a hex
   string at runtime, so anything derived from it has to be computed here
   rather than declared as a token: color-mix() in CSS can only reach a value
   the stylesheet already knows the name of.
   ============================================================ */

/* The fill under a glyph that is drawn in `hex` at full strength: the same
   hue at a fifth opacity, so the tile reads as a tint of its own icon rather
   than as a second colour beside it. Takes a hex literal only, which is what
   the palettes store; a CSS var() has no channels to read. */
function hexToSoft(hex) {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, 0.20)`;
}

/* The colours a member or an account can be given, in the order Settings
   offers them and cycles through for a new record. Here rather than in
   Settings so that tests/avatar-ink-electron.cjs checks the same list. */
const MEMBER_COLORS = ["#2fbf87", "#f0894e", "#5b8def", "#a87bf0", "#e0b84a", "#fb5e7e"];

/* WCAG 2.x relative luminance of a #rrggbb literal. */
function luminance(hex) {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/* Which ink a glyph drawn on a `hex` fill takes: "light" (white, --on-accent)
   wherever white reaches WCAG AA's 4.5:1 on it, "dark" (--on-ink, a dark
   slate) everywhere else. White first, because it is what every other filled
   chip in the app carries; dark only where white cannot be read. Takes a hex
   literal only, like hexToSoft. */
function inkForFill(hex) {
  const whiteRatio = 1.05 / (luminance(hex) + 0.05);
  return whiteRatio >= 4.5 ? "light" : "dark";
}

export { hexToSoft, inkForFill, MEMBER_COLORS };
