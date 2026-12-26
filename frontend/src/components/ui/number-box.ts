/** Two things that the browser does in a number box without a word, and that change the number. */

import type { InputEvent, WheelEvent } from "react";

type Box = HTMLInputElement;

/** The decimal sign of the browser's language. The desktop app is in English on every Windows. */
const decimalSign = () => (0.5).toLocaleString(navigator.language).charAt(1);

/**
 * A number box only knows that one sign and drops the other: "8,50", as the app writes it, would
 * be 850 in English. So both signs mean the same here, typed or pasted.
 */
function takeBothSigns(e: InputEvent<Box>) {
  const sign = decimalSign();
  const other = sign === "." ? "," : ".";
  if (!e.data?.includes(other)) return;
  e.preventDefault();
  document.execCommand("insertText", false, e.data.replace(other, sign));
}

/** The wheel changes the number of the box with the focus. The owner only wants to scroll. */
const leaveOnWheel = (e: WheelEvent<Box>) => e.currentTarget.blur();

export const NUMBER_BOX = {
  onBeforeInput: takeBothSigns,
  onWheel: leaveOnWheel,
};
