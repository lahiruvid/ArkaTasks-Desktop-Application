"use client";

import { useEffect, useRef, useState } from "react";
import { firstName, shortenToFit } from "@/lib/short-name";

/** px; also in the class names below */
const LETTER_SPACING = -0.3;

/** A cleaner in the narrow header of the Schedule: "Alessandra", or "Ales..." when it is narrow. */
export function CleanerName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const first = firstName(name) || "?";
  const [text, setText] = useState(first);

  useEffect(() => {
    const element = ref.current;
    const context = document.createElement("canvas").getContext("2d");
    if (!element || !context) return;
    const fit = () => {
      context.font = getComputedStyle(element).font;
      setText(
        shortenToFit(
          first,
          (t) =>
            context.measureText(t).width + t.length * LETTER_SPACING <=
            element.clientWidth
        )
      );
    };
    fit();
    // The web font can arrive after the first look.
    void document.fonts?.ready.then(fit);
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [first]);

  return (
    <span
      ref={ref}
      className="block w-full overflow-hidden whitespace-nowrap text-[9.5px] leading-[15px] tracking-[-0.3px]"
    >
      <span aria-hidden>{text}</span>
      <span className="sr-only">{name}</span>
    </span>
  );
}
