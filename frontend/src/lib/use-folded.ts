import { useState } from "react";

/**
 * The groups that the owner closed in one list. On the Schedule each day is a list of its own:
 * a new day starts with every group open, and no place is hidden by accident.
 */
export function useFolded(list: string) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const keyOf = (group: string) => `${list}|${group}`;
  return {
    isFolded: (group: string) => folded.has(keyOf(group)),
    toggle: (group: string) =>
      setFolded((before) => {
        const next = new Set(before);
        if (!next.delete(keyOf(group))) next.add(keyOf(group));
        return next;
      }),
  };
}
