"use client";

import { useCallback, useEffect, useRef } from "react";

/** Near the top or bottom edge of the table, it scrolls by itself. */
const EDGE = 56;
const FASTEST = 14;

type Drag = {
  pointerId: number;
  group: string;
  from: number;
  /** Where the pointer holds the row */
  holdY: number;
  y: number;
  row: HTMLElement;
  box: HTMLElement;
  floating: HTMLElement;
  line: HTMLElement;
  frame: number;
};

const rowsOf = (box: HTMLElement, group: string) =>
  [...box.querySelectorAll<HTMLElement>("tr[data-group]")].filter(
    (row) => row.dataset.group === group
  );

/** A picture of the row that follows the pointer. It is only a copy: nothing in it works. */
function floatingRow(row: HTMLElement): HTMLElement {
  const table = document.createElement("table");
  table.className =
    "pointer-events-none fixed z-50 table-fixed border-collapse overflow-hidden rounded-md bg-white text-sm shadow-xl outline outline-2 outline-primary";
  const columns = document.createElement("colgroup");
  for (const cell of row.children) {
    const column = document.createElement("col");
    column.style.width = `${cell.getBoundingClientRect().width}px`;
    columns.append(column);
  }
  const body = document.createElement("tbody");
  const copy = row.cloneNode(true) as HTMLElement;
  copy.removeAttribute("data-group");
  body.append(copy);
  table.append(columns, body);
  table.setAttribute("aria-hidden", "true");
  table.inert = true;
  const { left, width } = row.getBoundingClientRect();
  table.style.left = `${left}px`;
  table.style.width = `${width}px`;
  return table;
}

function landingLine(): HTMLElement {
  const line = document.createElement("div");
  line.className =
    "pointer-events-none fixed z-50 h-1 -translate-y-1/2 rounded bg-primary";
  line.dataset.landingLine = "";
  return line;
}

/** The gap under the pointer: 0 is above the first row of the group. */
const gapAt = (rows: HTMLElement[], y: number) =>
  rows.filter((row) => {
    const { top, height } = row.getBoundingClientRect();
    return top + height / 2 < y;
  }).length;

/**
 * Dragging a table row by its handle, only within its own group. `box` is the element that
 * scrolls. `onMove` gets the old and the new position in the group.
 */
export function useRowDrag(
  onMove: (group: string, from: number, to: number) => void
) {
  const drag = useRef<Drag | null>(null);

  const stop = useCallback(() => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    cancelAnimationFrame(current.frame);
    current.floating.remove();
    current.line.remove();
    current.row.style.opacity = "";
    document.body.style.cursor = "";
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && stop();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      stop();
    };
  }, [stop]);

  /** Once per frame: scrolls at the edges, and moves the row and the line. */
  const draw = useCallback(() => {
    const current = drag.current;
    if (!current) return;
    const { box, group, y, holdY, floating, line } = current;
    const area = box.getBoundingClientRect();
    const header = box.querySelector("thead")?.getBoundingClientRect().height;
    const top = area.top + (header ?? 0);
    const above = Math.max(0, top + EDGE - y);
    const below = Math.max(0, y - (area.bottom - EDGE));
    const speed = Math.min(EDGE, Math.max(above, below)) / EDGE;
    box.scrollTop += (above > 0 ? -1 : 1) * Math.ceil(speed * FASTEST);

    const rows = rowsOf(box, group);
    const gap = gapAt(rows, y);
    const edge =
      gap < rows.length
        ? rows[gap].getBoundingClientRect().top
        : (rows[rows.length - 1]?.getBoundingClientRect().bottom ?? top);
    const isVisible = edge >= top - 2 && edge <= area.bottom + 2;
    line.style.display = isVisible ? "" : "none";
    line.style.top = `${edge}px`;
    line.style.left = `${area.left}px`;
    line.style.width = `${box.clientWidth}px`;
    // Under the line, so that it never hides where the row will land.
    floating.style.top = `${isVisible ? edge + 4 : y - holdY}px`;
    current.frame = requestAnimationFrame(draw);
  }, []);

  /** For the handle of one row. */
  const handleProps = (group: string, index: number, count: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      const row = e.currentTarget.closest("tr");
      const box = row?.closest<HTMLElement>("[data-scroll-box]");
      if (!row || !box || e.button !== 0 || drag.current) return;
      e.preventDefault();
      e.currentTarget.focus();
      e.currentTarget.setPointerCapture(e.pointerId);
      const floating = floatingRow(row);
      const line = landingLine();
      document.body.append(floating, line);
      row.style.opacity = "0.35";
      document.body.style.cursor = "grabbing";
      drag.current = {
        pointerId: e.pointerId,
        group,
        from: index,
        holdY: e.clientY - row.getBoundingClientRect().top,
        y: e.clientY,
        row,
        box,
        floating,
        line,
        frame: 0,
      };
      draw();
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (drag.current?.pointerId === e.pointerId) drag.current.y = e.clientY;
    },
    onPointerUp: (e: React.PointerEvent) => {
      const current = drag.current;
      if (current?.pointerId !== e.pointerId) return;
      const gap = gapAt(rowsOf(current.box, current.group), e.clientY);
      const to = gap > current.from ? gap - 1 : gap;
      stop();
      if (to !== current.from) onMove(current.group, current.from, to);
    },
    onPointerCancel: stop,
    onLostPointerCapture: stop,
    onKeyDown: (e: React.KeyboardEvent) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const to = index + step;
      if (to < 0 || to >= count) return;
      const handle = e.currentTarget as HTMLElement;
      onMove(group, index, to);
      // The browser takes the focus away from a row that changes its place.
      requestAnimationFrame(() => handle.focus());
    },
  });

  return handleProps;
}
