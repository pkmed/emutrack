/**
 * Category color helpers.
 *
 * Colors come from the native color picker (`input type="color"`), which
 * always yields a "#rrggbb" hex string. These helpers validate imported
 * values, pick sensible defaults for new categories and compute readable
 * text colors on top of arbitrary backgrounds (used by the category badge).
 */

/** Preset palette cycled for new categories — vivid, distinct in light and dark themes. */
export const CATEGORY_PALETTE = [
  '#ef4444', // red
  '#f97316', // orange
  '#eab308', // amber
  '#22c55e', // emerald
  '#14b8a6', // teal
  '#8b5cf6', // violet
  '#ec4899', // pink
  '#84cc16', // lime
  '#f43f5e', // rose
  '#d946ef', // fuchsia
] as const

const HEX_RE = /^#[0-9a-f]{6}$/i

export function isValidHex(value: unknown): value is string {
  return typeof value === 'string' && HEX_RE.test(value)
}

/** Next palette color for a new category, cycling based on how many exist. */
export function nextCategoryColor(existingCount: number): string {
  return CATEGORY_PALETTE[existingCount % CATEGORY_PALETTE.length]
}

interface Rgb {
  r: number
  g: number
  b: number
}

function hexToRgb(hex: string): Rgb | null {
  if (!isValidHex(hex)) return null
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  }
}

/**
 * WCAG-ish relative luminance (0 = black, 1 = white) for a hex color.
 * Returns null for invalid input so callers can fall back safely.
 */
function luminance(hex: string): number | null {
  const rgb = hexToRgb(hex)
  if (!rgb) return null
  const channel = (c: number): number => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b)
}

/**
 * Black or white text color with readable contrast on the given background.
 * Falls back to white on invalid colors (picker output is always valid).
 */
export function readableTextColor(hex: string): '#000000' | '#ffffff' {
  const l = luminance(hex)
  if (l === null) return '#ffffff'
  // Contrast against white is (1.05)/(l+0.05); against black (l+0.05)/0.05.
  // Threshold 0.35 keeps mid-tone colors on white text like most UI kits.
  return l > 0.35 ? '#000000' : '#ffffff'
}
