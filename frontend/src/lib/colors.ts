type Rgb = [red: number, green: number, blue: number];

/** "#1d4ed8" -> [29, 78, 216]. Null: not a colour like that. */
export function rgbOf(color: string): Rgb | null {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  return hex
    ? [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16)]
    : null;
}

const GREY: Rgb = [100, 116, 139];
/** How much darker than white a shade looks. */
const DARKER = 0.084;
/** Whatever lies under the shade can still be seen. */
const MOST_OPACITY = 0.4;

/**
 * A light, see-through shade of a colour. A bright colour gets more of it than a dark one, so all
 * shades are equally easy to see.
 */
export function lightShade(color: string): string {
  const [red, green, blue] = rgbOf(color) ?? GREY;
  const brightness = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  const opacity = Math.min(MOST_OPACITY, DARKER / (1 - brightness));
  return `rgb(${red} ${green} ${blue} / ${opacity.toFixed(3)})`;
}
