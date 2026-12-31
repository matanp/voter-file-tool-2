import React from 'react';
import { Prisma } from '@prisma/client';
import { hasLegDistrict } from '@voter-file-tool/shared-validators';
import type { DesignationWeightSummary } from '../committeeMappingHelpers';
import { formatGenerationDate } from '../generationDate';

/** Row-ready summary with derived aggregates for report display */
export type WeightSummaryRow = {
  cityTown: string;
  legDistrict: number;
  electionDistrict: number;
  totalSeats: number;
  petitionedSeats: number;
  occupiedPetitioned: number;
  vacantPetitioned: number;
  appointed: number;
  /** Per-seat weight; null when the committee has no LTED weight. */
  ltedWeight: number | null;
  /** Base Weight: LTED weight × petitioned seats, filled or not. */
  baseWeight: number | null;
  designationWeight: number;
  missingWeights: string;
};

/** Group of committees by cityTown + legDistrict */
export type WeightSummaryGroup = {
  cityTown: string;
  legDistrict: number;
  rows: WeightSummaryRow[];
  subtotal: WeightTotals;
};

export type WeightTotals = {
  /** Leaves out committees with no LTED weight, as `incomplete` then says. */
  baseWeight: number;
  /** Leaves out petitioned seats with no weight, as `incomplete` then says. */
  designationWeight: number;
  incomplete: boolean;
};

/** One line of the countywide "Committee Weight by LT/Town" table. */
export type LtTownRow = { label: string; totals: WeightTotals };

interface DesignationWeightSummaryReportProps {
  groups: WeightSummaryGroup[];
  grandTotal: WeightTotals;
  /** The countywide table of every LD and town; null on a jurisdiction report. */
  ltTownTable: LtTownTable | null;
  scopeDescription: string;
  reportAuthor: string;
  committeesWithMissingWeights: { cityTown: string; legDistrict: number; electionDistrict: number }[];
}

/**
 * Derives row aggregates from DesignationWeightSummary.
 */
export function summaryToRow(s: DesignationWeightSummary): WeightSummaryRow {
  const petitionedSeats = s.seats.filter((x) => x.isPetitioned).length;
  const occupiedPetitioned = s.seats.filter(
    (x) => x.isPetitioned && x.isOccupied,
  ).length;
  const vacantPetitioned = petitionedSeats - occupiedPetitioned;
  const appointed = s.seats.filter(
    (x) => x.occupantMembershipType === 'APPOINTED',
  ).length;
  // Multiplied as a Decimal so the product is exact before it is rounded.
  const baseWeight =
    s.ltedWeight != null
      ? new Prisma.Decimal(s.ltedWeight).times(petitionedSeats).toNumber()
      : null;

  return {
    cityTown: s.cityTown,
    legDistrict: s.legDistrict,
    electionDistrict: s.electionDistrict,
    totalSeats: s.seats.length,
    petitionedSeats,
    occupiedPetitioned,
    vacantPetitioned,
    appointed,
    ltedWeight: s.ltedWeight,
    baseWeight,
    designationWeight: s.totalWeight,
    missingWeights: s.missingWeightSeatNumbers.length > 0
      ? s.missingWeightSeatNumbers.join(', ')
      : '',
  };
}

/**
 * Adds weights as Decimals. Adding the numbers directly brings binary error
 * back (0.501 + 1.134 is 1.6349999999999998, which formats as "1.63").
 */
export function sumWeights(weights: number[]): number {
  return weights
    .reduce((sum, w) => sum.plus(w), new Prisma.Decimal(0))
    .toNumber();
}

/** True when some of the committee's petitioned seats have no weight to count. */
export function isMissingWeight(row: WeightSummaryRow): boolean {
  return (
    row.missingWeights !== '' ||
    (row.baseWeight == null && row.petitionedSeats > 0)
  );
}

export function totalWeights(rows: WeightSummaryRow[]): WeightTotals {
  return {
    baseWeight: sumWeights(rows.map((r) => r.baseWeight ?? 0)),
    designationWeight: sumWeights(rows.map((r) => r.designationWeight)),
    incomplete: rows.some(isMissingWeight),
  };
}

export type LtTownTable = { lds: LtTownRow[]; towns: LtTownRow[] };

/** Totals each Rochester LD (in number order) and each town (A to Z, all its LDs together). */
export function buildLtTownTable(groups: WeightSummaryGroup[]): LtTownTable {
  const lds = groups
    .filter((g) => g.cityTown === 'ROCHESTER')
    .sort((a, b) => a.legDistrict - b.legDistrict)
    .map((g) => ({
      label: `LD ${g.legDistrict.toString().padStart(3, '0')}`,
      totals: g.subtotal,
    }));

  const townRows = new Map<string, WeightSummaryRow[]>();
  for (const g of groups) {
    if (g.cityTown === 'ROCHESTER') continue;
    townRows.set(g.cityTown, [...(townRows.get(g.cityTown) ?? []), ...g.rows]);
  }
  const towns = Array.from(townRows, ([label, rows]) => ({
    label,
    totals: totalWeights(rows),
  })).sort((a, b) => a.label.localeCompare(b.label));

  return { lds, towns };
}

/**
 * Groups DesignationWeightSummary[] by (cityTown, legDistrict) and computes subtotals.
 */
export function groupWeightSummaries(
  summaries: DesignationWeightSummary[],
): WeightSummaryGroup[] {
  const map = new Map<string, WeightSummaryRow[]>();

  for (const s of summaries) {
    const key = `${s.cityTown}|${s.legDistrict}`;
    const row = summaryToRow(s);
    const list = map.get(key) ?? [];
    list.push(row);
    map.set(key, list);
  }

  return Array.from(map.entries()).map(([key, rows]) => {
    const [cityTown, legStr] = key.split('|');
    const legDistrict = Number.parseInt(legStr ?? '0', 10);
    return { cityTown, legDistrict, rows, subtotal: totalWeights(rows) };
  });
}

/** Committee rows on a full page. */
export const MAX_ROWS_PER_PAGE = 20;

/*
 * Page geometry, in CSS px, for the fixed 8.5in landscape page. The page has
 * room for the column header, MAX_ROWS_PER_PAGE rows and the footer, plus the
 * space below the rows that the trailing block (Subtotal, Grand Total, notes)
 * needs. Rows are 25px (text-sm 20px line + py-0.5 + 1px border). A
 * Missing Weights list too long for one line breaks onto extra 20px lines at
 * points the code picks (see formatMissingSeats), so every row's height is
 * known. These are hand-measured: after changing this template's spacing or fonts, re-check
 * the weights-20, weights-200, weights-multi-group and weights-countywide
 * fixtures in the PDF validation harness (apps/report-server/pdf-validation).
 */
const ROW_PX = 25;
/** Each extra line of a broken Missing Weights cell (text-sm line height). */
const EXTRA_LINE_PX = 20;
/**
 * Space for rows and the trailing block between the column header and the
 * footer: measured at 582.5px in Chrome with the py-0.5 column header, less
 * a 7.5px safety margin. Twenty rows plus Subtotal and Grand Total (553px)
 * still fit.
 */
const ROW_AREA_PX = 575;
const SUBTOTAL_PX = ROW_PX;
/** `mt-2` + one text-sm line. */
const GRAND_TOTAL_PX = 28;
/** Conservative characters per text-xs line across the 10.33in content width. */
const NOTE_CHARS_PER_LINE = 110;

/** Height of the missing-weights notes under the Grand Total, or 0 when there are none. */
export function missingWeightsNotesHeight(notesText: string | null): number {
  if (!notesText) return 0;
  // The list shares its first line with the "Committees with missing weights: " label.
  const chars = 'Committees with missing weights: '.length + notesText.length;
  const lines = Math.max(1, Math.ceil(chars / NOTE_CHARS_PER_LINE));
  // mt-4, the "— indicates" line, mt-1, then the committee list.
  return 16 + 16 + 4 + lines * 16;
}

/**
 * Splits rows into pages of at most MAX_ROWS_PER_PAGE rows and ROW_AREA_PX of
 * height (`rowPx` gives each row's height; one-line rows are ROW_PX, so
 * pages of them hold exactly MAX_ROWS_PER_PAGE). The last page also carries a
 * trailing block of `trailingPx`; when its rows plus that block don't fit, its
 * last row moves to a new page with the trailing block, so the footer stays on
 * the page with the table. Always returns at least one (maybe empty) page.
 * Known limit: a trailing block taller than a whole page (missing-weights
 * notes listing hundreds of committees) still overflows.
 */
export function chunkRows<T>(
  rows: T[],
  trailingPx: number,
  rowPx: (row: T) => number = () => ROW_PX,
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentPx = 0;
  for (const row of rows) {
    const px = rowPx(row);
    if (
      current.length > 0 &&
      (current.length >= MAX_ROWS_PER_PAGE || currentPx + px > ROW_AREA_PX)
    ) {
      chunks.push(current);
      current = [];
      currentPx = 0;
    }
    current.push(row);
    currentPx += px;
  }
  if (current.length === 0) return chunks.length ? chunks : [[]];
  chunks.push(current);

  if (currentPx + trailingPx > ROW_AREA_PX) {
    const lastRow = current[current.length - 1];
    const carried = rowPx(lastRow) + trailingPx <= ROW_AREA_PX ? 1 : 0;
    chunks[chunks.length - 1] = current.slice(0, current.length - carried);
    chunks.push(current.slice(current.length - carried));
  }
  return chunks;
}

/** A row's printed height: one line, plus 20px per extra Missing Weights line. */
export function weightSummaryRowPx(row: Pick<WeightSummaryRow, 'missingWeights'>): number {
  const lines = row.missingWeights ? formatMissingSeats(row.missingWeights).length : 1;
  return ROW_PX + (lines - 1) * EXTRA_LINE_PX;
}

/**
 * Lays out the LT/Town table as pages of two side-by-side columns of at most
 * MAX_ROWS_PER_PAGE rows, which leaves room for the Grand Total and note. LDs
 * and towns never share a column, so up to 20 of each fit on one page.
 */
export function paginateLtTownTable({ lds, towns }: LtTownTable): LtTownRow[][][] {
  const inChunks = <T,>(items: T[], size: number): T[][] =>
    Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
      items.slice(i * size, (i + 1) * size),
    );
  return inChunks(
    [...inChunks(lds, MAX_ROWS_PER_PAGE), ...inChunks(towns, MAX_ROWS_PER_PAGE)],
    2,
  );
}

export type WeightSummaryPage = {
  groupIndex: number;
  rows: WeightSummaryRow[];
  /** The group's last page: shows the Subtotal row. */
  isGroupEnd: boolean;
  /** The report's last page: also shows the Grand Total and notes. */
  isReportEnd: boolean;
};

/**
 * Lays out every group's pages. Each group starts a new page; page numbers
 * are the index in the returned list, so "Page N of M" matches the sheets.
 */
export function paginateWeightSummary(
  groups: { rows: WeightSummaryRow[] }[],
  notesText: string | null,
): WeightSummaryPage[] {
  return groups.flatMap((group, groupIndex) => {
    const isLastGroup = groupIndex === groups.length - 1;
    const trailingPx =
      SUBTOTAL_PX +
      (isLastGroup ? GRAND_TOTAL_PX + missingWeightsNotesHeight(notesText) : 0);
    const chunks = chunkRows(group.rows, trailingPx, weightSummaryRowPx);
    return chunks.map((rows, i) => ({
      groupIndex,
      rows,
      isGroupEnd: i === chunks.length - 1,
      isReportEnd: isLastGroup && i === chunks.length - 1,
    }));
  });
}

/**
 * Formats a weight to 2 places, rounding half up on its decimal digits.
 * `Number#toFixed` rounds the binary value instead, so 1.005 would print
 * "1.00". Shared by the PDF and XLSX so both show the same digits.
 */
export const formatWeight = (weight: number): string =>
  new Prisma.Decimal(weight).toFixed(2);

/**
 * Longest Missing Weights line. Measured: the table stays within the page up
 * to 53 characters (16 seats); 40 leaves room for wider numbers in the other
 * columns.
 */
const MISSING_SEATS_MAX_CHARS = 40;

/**
 * The PDF's Missing Weights cell, as the lines it prints (the cell never wraps
 * on its own, so the row height is known). Short lists print as they are
 * ("1, 2, 4"). A list too long for one line collapses runs of three or more
 * seats into ranges ("1–20"); if that is still too long, it breaks after a
 * comma into lines of at most MISSING_SEATS_MAX_CHARS. No seat is dropped.
 */
export function formatMissingSeats(missingWeights: string): string[] {
  if (missingWeights.length <= MISSING_SEATS_MAX_CHARS) {
    return [missingWeights];
  }
  const seats = missingWeights.split(',').map((x) => Number(x.trim()));
  const parts: string[] = [];
  for (let i = 0; i < seats.length; ) {
    let j = i;
    while (j + 1 < seats.length && seats[j + 1] === seats[j] + 1) j++;
    if (j - i >= 2) parts.push(`${seats[i]}–${seats[j]}`);
    else parts.push(...seats.slice(i, j + 1).map(String));
    i = j + 1;
  }
  const lines: string[] = [];
  let line = '';
  parts.forEach((part, k) => {
    const piece = k < parts.length - 1 ? `${part},` : part;
    const next = line ? `${line} ${piece}` : piece;
    if (line && next.length > MISSING_SEATS_MAX_CHARS) {
      lines.push(line);
      line = piece;
    } else {
      line = next;
    }
  });
  lines.push(line);
  return lines;
}

/** The PDF marks a missing weight with a dash; the XLSX leaves the cell blank. */
const formatOptionalWeight = (weight: number | null) =>
  weight != null ? formatWeight(weight) : '—';

const withIncomplete = (label: string, totals: WeightTotals) =>
  totals.incomplete ? `${label} (incomplete)` : label;

const DesignationWeightSummaryReport = React.forwardRef<
  HTMLDivElement,
  DesignationWeightSummaryReportProps
>(
  (
    {
      groups,
      grandTotal,
      ltTownTable,
      scopeDescription,
      reportAuthor,
      committeesWithMissingWeights,
    },
    ref,
  ) => {
    const generationDate = formatGenerationDate(new Date());

    const headerTitle = `Designation Weight Summary — ${scopeDescription} — ${generationDate}`;

    /**
     * py-0.5 keeps 20 rows, the Subtotal, the Grand Total and the footer on
     * one page; the page math in chunkRows assumes single-line 25px rows.
     */
    const cell = 'border border-gray-400 px-2 py-0.5';

    const colHeader = (
      <tr className="bg-gray-100">
        <th className={`${cell} text-left`}>ED</th>
        <th className={`${cell} text-left`}>
          Total Seats
        </th>
        <th className={`${cell} text-left`}>
          Petitioned Seats
        </th>
        <th className={`${cell} text-left`}>
          Occupied Petitioned
        </th>
        <th className={`${cell} text-left`}>
          Vacant Petitioned
        </th>
        <th className={`${cell} text-left`}>
          Appointed
        </th>
        <th className={`${cell} text-left`}>
          LTED Weight
        </th>
        <th className={`${cell} text-left`}>
          Base Weight
        </th>
        <th className={`${cell} text-left`}>
          Designation Weight
        </th>
        <th className={`${cell} text-left`}>
          Missing Weights
        </th>
      </tr>
    );

    /**
     * Never wraps on its own: long lists break only where formatMissingSeats
     * says, so the row is as tall as weightSummaryRowPx counts.
     */
    const renderMissingSeats = (missingWeights: string) => {
      if (!missingWeights) return <td className={cell}>—</td>;
      const lines = formatMissingSeats(missingWeights);
      return (
        <td className={`${cell} whitespace-nowrap`}>
          {lines.map((line, k) => (
            <React.Fragment key={k}>
              {k > 0 && <br />}
              {line}
            </React.Fragment>
          ))}
        </td>
      );
    };

    const renderRow = (row: WeightSummaryRow) => (
      <tr key={`${row.cityTown}-${row.legDistrict}-${row.electionDistrict}`}>
        <td className={cell}>
          {row.electionDistrict.toString().padStart(3, '0')}
        </td>
        <td className={`${cell} text-right`}>
          {row.totalSeats}
        </td>
        <td className={`${cell} text-right`}>
          {row.petitionedSeats}
        </td>
        <td className={`${cell} text-right`}>
          {row.occupiedPetitioned}
        </td>
        <td className={`${cell} text-right`}>
          {row.vacantPetitioned}
        </td>
        <td className={`${cell} text-right`}>
          {row.appointed}
        </td>
        <td className={`${cell} text-right`}>
          {formatOptionalWeight(row.ltedWeight)}
        </td>
        <td className={`${cell} text-right`}>
          {formatOptionalWeight(row.baseWeight)}
        </td>
        <td className={`${cell} text-right`}>
          {formatWeight(row.designationWeight)}
        </td>
        {renderMissingSeats(row.missingWeights)}
      </tr>
    );

    const missingWeightsText =
      committeesWithMissingWeights.length > 0
        ? committeesWithMissingWeights
            .map(
              (c) =>
                `${c.cityTown} ${hasLegDistrict(c) ? `LD${c.legDistrict} ` : ''}ED${c.electionDistrict.toString().padStart(3, '0')}`,
            )
            .join('; ')
        : null;
    const pages = paginateWeightSummary(groups, missingWeightsText);
    const ltTownPages = ltTownTable ? paginateLtTownTable(ltTownTable) : [];
    const pageCount = ltTownPages.length + pages.length;

    const renderFooter = (pageNumber: number) => (
      <div className="mt-auto pt-4 flex w-full text-xs justify-between">
        <span>{generationDate}</span>
        <span>{reportAuthor}</span>
        <span>
          Page {pageNumber} of {pageCount}
        </span>
      </div>
    );

    const renderLtTownCells = ({ label, totals }: LtTownRow) => (
      <>
        <td className={cell}>{withIncomplete(label, totals)}</td>
        <td className={`${cell} text-right`}>
          {formatWeight(totals.baseWeight)}
        </td>
        <td className={`${cell} text-right`}>
          {formatWeight(totals.designationWeight)}
        </td>
      </>
    );

    const ltTownColWidths = (
      <colgroup>
        <col />
        <col className="w-[1.25in]" />
        <col className="w-[1.25in]" />
      </colgroup>
    );

    return (
      <div ref={ref}>
        {ltTownPages.map((columns, pageIdx) => (
          <div
            key={`lt-town-${pageIdx}`}
            className="w-[11in] h-[8.5in] p-8 font-sans bg-white mx-auto"
            style={{ fontFamily: 'Arial, sans-serif' }}
          >
            <div className="flex flex-col h-full">
              <div>
                <h2 className="text-center text-lg font-black pt-4">
                  Committee Weight by LT/Town — {generationDate}
                </h2>
                <h3 className="text-base font-semibold mt-4 mb-2">
                  {scopeDescription}
                </h3>
                <div className="flex gap-6 items-start">
                  {columns.map((rows, columnIdx) => (
                    <div key={columnIdx} className="flex-1">
                      <table className="w-full table-fixed text-sm border-collapse">
                        {ltTownColWidths}
                        <thead>
                          <tr className="bg-gray-100">
                            <th className={`${cell} text-left`}>LT/Town</th>
                            <th className={`${cell} text-right`}>
                              Base Weight
                            </th>
                            <th className={`${cell} text-right`}>
                              Current Weight
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row) => (
                            <tr key={row.label}>{renderLtTownCells(row)}</tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
                {pageIdx === ltTownPages.length - 1 && (
                  <>
                    <table className="mt-2 w-full table-fixed text-sm border-collapse">
                      {ltTownColWidths}
                      <tbody>
                        <tr className="bg-gray-50 font-semibold">
                          {renderLtTownCells({
                            label: 'Committee Grand Total',
                            totals: grandTotal,
                          })}
                        </tr>
                      </tbody>
                    </table>
                    {grandTotal.incomplete && (
                      <p className="mt-2 text-xs text-gray-600">
                        Incomplete totals leave out petitioned seats with no
                        weight. The last page lists their committees.
                      </p>
                    )}
                  </>
                )}
              </div>
              {renderFooter(pageIdx + 1)}
            </div>
            <div className="page-break" />
          </div>
        ))}
        {pages.map((page, pageIdx) => {
          const group = groups[page.groupIndex];
          // Rochester gets zero-padded LD (domain-specific). Matches CommitteeReport.tsx.
          // TODO: Extract shared helper if this pattern spreads to more report components.
          const groupLabel = !hasLegDistrict(group)
            ? `City/Town: ${group.cityTown}`
            : group.cityTown === 'ROCHESTER'
              ? `City/Town: ${group.cityTown}, Legislative District: ${group.legDistrict.toString().padStart(2, '0')}`
              : `City/Town: ${group.cityTown}, Legislative District: ${group.legDistrict}`;

          return (
            <div
              key={pageIdx}
              className="w-[11in] h-[8.5in] p-8 font-sans bg-white mx-auto"
              style={{ fontFamily: 'Arial, sans-serif' }}
            >
              <div className="flex flex-col h-full">
                <div>
                  <h2 className="text-center text-lg font-black pt-4">
                    {headerTitle}
                  </h2>
                  <h3 className="text-base font-semibold mt-4 mb-2">
                    {groupLabel}
                  </h3>
                  <table className="w-full text-sm border-collapse">
                    <thead>{colHeader}</thead>
                    <tbody>
                      {page.rows.map(renderRow)}
                      {page.isGroupEnd && (
                        <tr className="bg-gray-50 font-semibold">
                          <td colSpan={7} className={`${cell} text-right`}>
                            {withIncomplete('Subtotal', group.subtotal)}
                          </td>
                          <td className={`${cell} text-right`}>
                            {formatWeight(group.subtotal.baseWeight)}
                          </td>
                          <td className={`${cell} text-right`}>
                            {formatWeight(group.subtotal.designationWeight)}
                          </td>
                          <td className={cell} />
                        </tr>
                      )}
                    </tbody>
                  </table>
                  {page.isReportEnd && (
                    <div className="mt-2">
                      <div className="text-sm font-semibold">
                        {withIncomplete('Grand Total', grandTotal)}: Base Weight{' '}
                        {formatWeight(grandTotal.baseWeight)}, Designation
                        Weight {formatWeight(grandTotal.designationWeight)}
                      </div>
                      {missingWeightsText && (
                        <div className="mt-4 text-xs text-gray-600">
                          <p>
                            — indicates weight data not available for one or
                            more seats
                          </p>
                          <p className="mt-1">
                            Committees with missing weights:{' '}
                            {missingWeightsText}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                {renderFooter(ltTownPages.length + pageIdx + 1)}
              </div>
              <div className="page-break" />
            </div>
          );
        })}
      </div>
    );
  },
);

DesignationWeightSummaryReport.displayName = 'DesignationWeightSummaryReport';
export default DesignationWeightSummaryReport;
