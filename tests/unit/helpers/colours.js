// Colours as getComputedStyle gives them: "rgb(…)" or "rgba(…)", with channels up to 255, or
// "color(srgb … / alpha)", with channels up to 1.

// The red, green and blue channels, from 0 to 1, and the alpha.
function channels(colour) {
  const scale = colour.startsWith('color(') ? 1 : 255;
  const [r, g, b, alpha = 1] = colour.match(/[\d.]+/g).map(Number);
  return { rgb: [r, g, b].map(channel => channel / scale), alpha };
}

// The red, green and blue channels, from 0 to 1.
export const rgbOf = colour => channels(colour).rgb;

// The colour that a colour with transparency shows over an opaque one.
export function over(top, bottom) {
  const { rgb, alpha } = channels(top);
  const below = rgbOf(bottom);
  return `color(srgb ${rgb.map((c, i) => alpha * c + (1 - alpha) * below[i]).join(' ')})`;
}

// The contrast ratio of two opaque colours (WCAG 2's formula).
export function contrast(first, second) {
  const linear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = colour => {
    const [r, g, b] = rgbOf(colour).map(linear);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}
