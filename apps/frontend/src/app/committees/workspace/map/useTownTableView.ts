import { useCallback, useState } from "react";

import type { MapZoom } from "./CommitteeMap";
import type { TownTableSort } from "./townTableModel";

export type TownTableView = {
  sort: TownTableSort;
  setSort: (sort: TownTableSort) => void;
  /** Towns the user expanded (true) or collapsed (false). The rest follow the zoom. */
  toggled: ReadonlyMap<string, boolean>;
  setExpanded: (town: string, expanded: boolean) => void;
};

/** The by-town table's sort and expanded towns. The table unmounts on the List, so its parent holds them. */
export function useTownTableView({ town, ld }: MapZoom): TownTableView {
  const [sort, setSort] = useState<TownTableSort>({
    key: "empty",
    direction: "descending",
  });
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  // A town collapsed earlier would hide the row of an LD zoomed to since.
  const [lastZoom, setLastZoom] = useState<MapZoom>({ town, ld });
  if (town !== lastZoom.town || ld !== lastZoom.ld) {
    setLastZoom({ town, ld });
    setToggled((prev) => new Map([...prev].filter(([, expanded]) => expanded)));
  }
  const setExpanded = useCallback(
    (name: string, expanded: boolean) =>
      setToggled((prev) => new Map(prev).set(name, expanded)),
    [],
  );
  return { sort, setSort, toggled, setExpanded };
}
