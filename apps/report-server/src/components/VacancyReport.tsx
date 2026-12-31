import React from 'react';
import { hasLegDistrict } from '@voter-file-tool/shared-validators';
import type { VacancyReportRow } from '../committeeMappingHelpers';
import { formatGenerationDate } from '../generationDate';

interface VacancyReportProps {
  rows: VacancyReportRow[];
  reportAuthor: string;
}

/** Groups vacancy rows by cityTown + legDistrict for subtotals */
function groupByCityLd(
  rows: VacancyReportRow[],
): { cityTown: string; legDistrict: number; rows: VacancyReportRow[] }[] {
  const map = new Map<string, { cityTown: string; legDistrict: number; rows: VacancyReportRow[] }>();
  for (const r of rows) {
    const key = `${r.cityTown}|${r.legDistrict}`;
    const existing = map.get(key);
    if (existing) {
      existing.rows.push(r);
    } else {
      map.set(key, { cityTown: r.cityTown, legDistrict: r.legDistrict, rows: [r] });
    }
  }
  return Array.from(map.values()).sort(
    (a, b) =>
      a.cityTown.localeCompare(b.cityTown) || a.legDistrict - b.legDistrict,
  );
}

/** The six count cells, summed over `rows`: one committee, a group or the whole report. */
function countCells(rows: VacancyReportRow[]) {
  const sum = (count: (r: VacancyReportRow) => number) =>
    rows.reduce((total, r) => total + count(r), 0);
  return [
    sum((r) => r.totalSeats),
    sum((r) => r.filledSeats),
    sum((r) => r.vacantSeats),
    sum((r) => r.petitionedSeats - r.vacantPetitionedSeats),
    sum((r) => r.vacantPetitionedSeats),
    sum((r) => r.nonPetitionedSeats),
  ].map((count, i) => (
    <td key={i} className="border border-gray-400 px-2 py-1 text-right">{count}</td>
  ));
}

/**
 * Vacancy report PDF — landscape table grouped by city/LD with subtotals and grand total.
 */
function VacancyReport({ rows, reportAuthor }: VacancyReportProps) {
    const groups = groupByCityLd(rows);
    const generationDate = formatGenerationDate(new Date());

    return (
      <div className="w-[11in] p-6 font-sans bg-white" style={{ fontFamily: 'Arial, sans-serif' }}>
        <h1 className="text-xl font-bold mb-4">Vacancy Report</h1>
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="bg-gray-100">
              <th className="border border-gray-400 px-2 py-1 text-left">ED</th>
              <th className="border border-gray-400 px-2 py-1 text-right">Total Seats</th>
              <th className="border border-gray-400 px-2 py-1 text-right">Filled</th>
              <th className="border border-gray-400 px-2 py-1 text-right">Vacant</th>
              <th className="border border-gray-400 px-2 py-1 text-right">Petitioned (Filled)</th>
              <th className="border border-gray-400 px-2 py-1 text-right">Petitioned (Vacant)</th>
              <th className="border border-gray-400 px-2 py-1 text-right">Non-Petitioned</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <React.Fragment key={`${g.cityTown}-${g.legDistrict}`}>
                <tr className="bg-gray-50 font-medium print-keep-with-next">
                  <td colSpan={7} className="border border-gray-400 px-2 py-1">
                    {g.cityTown}{hasLegDistrict(g) && <>, LD {g.legDistrict}</>}
                  </td>
                </tr>
                {g.rows.map((r) => (
                  <tr key={`${r.cityTown}-${r.legDistrict}-${r.electionDistrict}`}>
                    <td className="border border-gray-400 px-2 py-1">{r.electionDistrict}</td>
                    {countCells([r])}
                  </tr>
                ))}
                <tr className="bg-gray-100 font-medium print-keep-with-previous">
                  <td className="border border-gray-400 px-2 py-1">Subtotal</td>
                  {countCells(g.rows)}
                </tr>
              </React.Fragment>
            ))}
            <tr className="bg-gray-200 font-bold print-keep-with-previous">
              <td className="border border-gray-400 px-2 py-1">Grand Total</td>
              {countCells(rows)}
            </tr>
          </tbody>
        </table>
        <div className="mt-4 flex justify-between text-xs print-keep-with-previous">
          <span>{generationDate}</span>
          <span>{reportAuthor}</span>
        </div>
      </div>
    );
}

VacancyReport.displayName = 'VacancyReport';
export default VacancyReport;
