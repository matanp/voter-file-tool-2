import { useCallback, useState } from "react";

export type ExpandedEds = {
  isExpanded: (codes: number[]) => boolean;
  setExpanded: (codes: number[], expanded: boolean) => void;
};

/**
 * Which rows of the connected empty areas are expanded, as the LTED codes in them: a row stays
 * expanded when its area splits, merges or shrinks. The list unmounts on the List, so its parent
 * holds this.
 */
export function useExpandedEds(): ExpandedEds {
  const [expandedCodes, setExpandedCodes] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const isExpanded = useCallback(
    (codes: number[]) => codes.some((code) => expandedCodes.has(code)),
    [expandedCodes],
  );
  const setExpanded = useCallback((codes: number[], expanded: boolean) => {
    setExpandedCodes((prev) => {
      const next = new Set(prev);
      for (const code of codes) {
        if (expanded) next.add(code);
        else next.delete(code);
      }
      return next;
    });
  }, []);
  return { isExpanded, setExpanded };
}
