"use client";

/**
 * Committee upload discrepancies as a list of EDs beside the selected ED's voters.
 *
 * The URL holds the selection (`committee`: a committee id, or `no-voter-id`) and the
 * `town` filter. The Admin sidebar leaves too little room for both panes until `lg`, so
 * phones and tablets show one at a time. Choosing a row pushes a history entry, so Back
 * returns to the list there. A selection that isn't in the filtered list counts as none:
 * desktop then shows the first ED, and narrower screens show the list.
 */
import { usePathname, useSearchParams } from "next/navigation";
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertTriangle, Check, CircleCheck } from "lucide-react";
import { hasLegDistrict } from "@voter-file-tool/shared-validators";

import { formatTownName } from "~/app/committees/workspace/gridModel";
import {
  ListCollapseButton,
  ListDetailLayout,
} from "~/components/layout/ListDetailLayout";
import { PageHeader } from "~/components/layout/PageHeader";
import { Button } from "~/components/ui/button";
import { GroupedList, ListRow } from "~/components/ui/grouped-list";
import { Skeleton } from "~/components/ui/skeleton";
import { StatusBadge } from "~/components/ui/status-badge";
import { StatusPanel } from "~/components/ui/status-panel";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { EdDiscrepancyDetail, UnmatchedDetail } from "./DiscrepancyDetail";
import {
  countUndecided,
  discrepancyTowns,
  groupDiscrepancies,
  type DiscrepancyDecision,
  type DiscrepancyDecisions,
  type EdDiscrepancies,
  type LoadedDiscrepancies,
} from "./discrepancyModel";

/** `committee` param value for the rows with no Voter ID. */
const UNMATCHED_KEY = "no-voter-id";

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export const CommitteeUploadDiscrepancies: React.FC = () => {
  const [data, setData] = useState<LoadedDiscrepancies | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<DiscrepancyDecisions>({});

  const load = useCallback(async () => {
    setError(null);
    setData(null);
    try {
      const response = await fetch("/api/committee/fetchLoaded", {
        method: "POST",
      });
      if (!response.ok) {
        throw new Error(
          `Failed to fetch committee discrepancies (${response.status})`,
        );
      }
      setData((await response.json()) as LoadedDiscrepancies);
    } catch (err) {
      console.error("Error loading committee discrepancies:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load committee discrepancies",
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = useCallback(
    (VRCNUM: string, decision: DiscrepancyDecision | null) =>
      setDecisions((prev) => {
        const { [VRCNUM]: _previous, ...rest } = prev;
        return decision ? { ...rest, [VRCNUM]: decision } : rest;
      }),
    [],
  );

  const grouped = useMemo(() => (data ? groupDiscrepancies(data) : null), [data]);
  const isEmpty =
    grouped !== null &&
    grouped.eds.length === 0 &&
    grouped.unmatched.length === 0;

  const stats = grouped
    ? [
        `${
          grouped.eds.reduce(
            (sum, ed) => sum + countUndecided(ed.records, decisions),
            0,
          ) + grouped.unmatched.length
        } to review`,
        plural(grouped.eds.length, "ED", "EDs"),
        grouped.unmatched.length > 0 &&
          `${grouped.unmatched.length} with no Voter ID`,
      ]
    : [];

  return (
    <div className="flex h-[calc(100dvh-var(--app-bar-height))] w-full flex-col overflow-hidden max-sm:h-[calc(100dvh-var(--app-bar-height)-var(--toast-inset,0px))] md:sticky md:top-[var(--app-bar-height)]">
      <PageHeader
        variant="compact"
        title="Discrepancies"
        stats={isEmpty ? [] : stats}
        liveStats
      />
      {error !== null ? (
        <StatusPanel
          size="section"
          icon={AlertTriangle}
          tone="danger"
          role="alert"
          title="Error loading committee discrepancies"
          action={<Button onClick={() => void load()}>Try again</Button>}
        >
          <p>{error}</p>
        </StatusPanel>
      ) : data === null || grouped === null ? (
        <DiscrepanciesSkeleton />
      ) : isEmpty ? (
        <StatusPanel
          size="section"
          icon={CircleCheck}
          title="No discrepancies to review"
        >
          <p>
            Committee uploads that don&apos;t match the voter file show up here.
          </p>
        </StatusPanel>
      ) : (
        <DiscrepanciesListDetail
          data={data}
          grouped={grouped}
          decisions={decisions}
          onDecide={decide}
        />
      )}
    </div>
  );
};

function DiscrepanciesSkeleton() {
  return (
    <div role="status" className="space-y-2 p-4">
      <span className="sr-only">Loading committee discrepancies...</span>
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-9 w-full md:max-w-sm" />
      ))}
    </div>
  );
}

function DiscrepanciesListDetail({
  data,
  grouped,
  decisions,
  onDecide,
}: {
  data: LoadedDiscrepancies;
  grouped: ReturnType<typeof groupDiscrepancies>;
  decisions: DiscrepancyDecisions;
  onDecide: (VRCNUM: string, decision: DiscrepancyDecision | null) => void;
}) {
  const townSelectId = useId();
  const pathname = usePathname() ?? "/admin/discrepancies";
  const searchParams = useSearchParams();
  const isDesktop = useIsDesktop("lg");

  const discrepanciesByVoter = useMemo(
    () => new Map(data.discrepanciesMap),
    [data],
  );
  const towns = useMemo(
    () => discrepancyTowns([...grouped.eds, ...grouped.unmatched]),
    [grouped],
  );

  // window.history, not the router, which would re-run the page on the server.
  const writeUrl = (
    param: "committee" | "town",
    value: string | null,
    mode: "push" | "replace",
  ) => {
    const next = new URLSearchParams(searchParams?.toString());
    if (value === null) next.delete(param);
    else next.set(param, value);
    const query = next.toString();
    const href = query ? `${pathname}?${query}` : pathname;
    if (mode === "push") window.history.pushState(null, "", href);
    else window.history.replaceState(null, "", href);
  };

  const urlTown = searchParams?.get("town") ?? null;
  const town = urlTown !== null && towns.includes(urlTown) ? urlTown : null;
  const inTown = (row: { committee: { cityTown: string } }) =>
    town === null || row.committee.cityTown === town;
  const eds = grouped.eds.filter(inTown);
  const unmatched = grouped.unmatched.filter(inTown);

  const visibleKeys = [
    ...eds.map((ed) => String(ed.committee.id)),
    ...(unmatched.length > 0 ? [UNMATCHED_KEY] : []),
  ];
  const urlKey = searchParams?.get("committee") ?? null;
  const chosenKey =
    urlKey !== null && visibleKeys.includes(urlKey) ? urlKey : null;
  const selectedKey = chosenKey ?? (isDesktop ? (visibleKeys[0] ?? null) : null);
  const selectedEd = eds.find((ed) => String(ed.committee.id) === selectedKey);

  const select = (key: string) => {
    if (key !== chosenKey) writeUrl("committee", key, "push");
  };

  // One pane at a time: when the detail closes (its Back button or the browser's), focus returns to
  // the row it was opened from.
  const lastChosen = useRef(chosenKey);
  useEffect(() => {
    const previous = lastChosen.current;
    lastChosen.current = chosenKey;
    if (isDesktop || chosenKey !== null || previous === null) return;
    document
      .querySelector<HTMLElement>(
        `[data-discrepancy-row="${CSS.escape(previous)}"]`,
      )
      ?.focus();
  }, [chosenKey, isDesktop]);

  const paneProps = {
    onBack: () => writeUrl("committee", null, "replace"),
    focusHeadingOnMount: !isDesktop,
  };

  return (
    <ListDetailLayout
      idPrefix="discrepancy-list"
      listLabel="EDs with discrepancies"
      detailLabel="Discrepancy detail"
      showDetail={chosenKey !== null}
      splitAt="lg"
      list={({ collapseButtonProps }) => (
        <>
          <div className="flex gap-2 border-b p-3" role="search">
            <label htmlFor={townSelectId} className="sr-only">
              Town
            </label>
            <select
              id={townSelectId}
              className="h-9 min-w-0 flex-1 rounded-md border bg-white px-2 text-sm"
              value={town ?? ""}
              onChange={(e) =>
                writeUrl("town", e.target.value || null, "replace")
              }
            >
              <option value="">All towns</option>
              {towns.map((t) => (
                <option key={t} value={t}>
                  {formatTownName(t)}
                </option>
              ))}
            </select>
            <ListCollapseButton splitAt="lg" {...collapseButtonProps} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {unmatched.length > 0 && (
              <ListRow
                selected={selectedKey === UNMATCHED_KEY}
                onClick={() => select(UNMATCHED_KEY)}
                data-discrepancy-row={UNMATCHED_KEY}
                meta={<CountBadge count={unmatched.length} />}
              >
                <span className="font-medium">No Voter ID in this system</span>
              </ListRow>
            )}
            <GroupedList
              idPrefix="discrepancy-town"
              groups={discrepancyTowns(eds).map((t) => {
                const items = eds.filter((ed) => ed.committee.cityTown === t);
                return {
                  key: t,
                  label: formatTownName(t),
                  meta: plural(items.length, "ED", "EDs"),
                  items,
                };
              })}
              getItemKey={(ed) => ed.committee.id}
              renderItem={(ed) => (
                <EdRow
                  ed={ed}
                  undecided={countUndecided(ed.records, decisions)}
                  selected={ed === selectedEd}
                  onSelect={select}
                />
              )}
            />
          </div>
        </>
      )}
      detail={
        selectedEd ? (
          <EdDiscrepancyDetail
            key={selectedKey}
            ed={selectedEd}
            discrepanciesByVoter={discrepanciesByVoter}
            decisions={decisions}
            onDecide={onDecide}
            {...paneProps}
          />
        ) : selectedKey === UNMATCHED_KEY ? (
          <UnmatchedDetail key={selectedKey} rows={unmatched} {...paneProps} />
        ) : null
      }
    />
  );
}

function EdRow({
  ed,
  undecided,
  selected,
  onSelect,
}: {
  ed: EdDiscrepancies;
  undecided: number;
  selected: boolean;
  onSelect: (key: string) => void;
}) {
  const { id, cityTown, legDistrict, electionDistrict } = ed.committee;
  return (
    <ListRow
      selected={selected}
      onClick={() => onSelect(String(id))}
      data-discrepancy-row={id}
      meta={<CountBadge count={undecided} />}
    >
      <span className="font-medium">
        <span className="sr-only">{formatTownName(cityTown)} </span>
        ED {electionDistrict}
      </span>
      {hasLegDistrict(ed.committee) && (
        <span className="text-xs text-slate-500">LD {legDistrict}</span>
      )}
    </ListRow>
  );
}

/** How many are left to review; "Done" once every one has a decision. */
function CountBadge({ count }: { count: number }) {
  return count > 0 ? (
    <StatusBadge tone="warning" count={count}>
      <span className="sr-only"> to review</span>
    </StatusBadge>
  ) : (
    <StatusBadge tone="success" icon={<Check className="h-3 w-3" aria-hidden />}>
      Done
    </StatusBadge>
  );
}
