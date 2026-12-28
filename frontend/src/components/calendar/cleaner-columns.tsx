import type { CSSProperties } from "react";
import { lightShade } from "@/lib/colors";
import { cn } from "@/lib/utils";
import type { Employee } from "@/types/database";

/** "Place", "Single" and "Double", left of the cleaners. */
export const COLUMNS_BEFORE_CLEANERS = 3;

/** What lies over the colour of the rows in one column. Undefined: nothing. */
export type ColumnShade = CSSProperties | undefined;

/**
 * Every second cleaner has a column in a light shade of his own colour, from the name to the last
 * place. So the owner's eyes stay in the column, between all the boxes. The column of a removed
 * cleaner is grey anyway.
 */
export const columnShades = (cleaners: Employee[]): ColumnShade[] =>
  cleaners.map(({ color_code, archived }, index) => {
    if (index % 2 === 1 || archived) return undefined;
    const shade = lightShade(color_code);
    return { backgroundImage: `linear-gradient(${shade}, ${shade})` };
  });

/** The cleaners' cells of a heading row. They are empty: only the shades go through. */
export function ShadedCells({
  shades,
  className,
}: {
  shades: ColumnShade[];
  className?: string;
}) {
  return shades.map((shade, i) => (
    <td key={i} aria-hidden style={shade} className={cn("p-0", className)} />
  ));
}
