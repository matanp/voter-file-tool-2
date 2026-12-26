import React from 'react';
import { DEFAULT_APP_TIME_ZONE } from '@voter-file-tool/shared-validators';
import {
  COMMITTEE_ROSTER_COLUMN_ORDER,
  type CommitteeRosterColumn,
} from '../committeeRosterConfig';

export type CommitteeMember = {
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  mailingAddress?: string;
  email?: string;
};

const ROSTER_COLUMN_HEADERS: Record<CommitteeRosterColumn, string> = {
  name: 'Name',
  address: 'Address',
  mailingAddress: 'Mailing Address',
  telephone: 'Phone',
  email: 'Email',
};

/** Serve ED gets a fixed width so its header never truncates. */
const ED_COLUMN_WIDTH = '80px';
/**
 * Phone gets a fixed width so a formatted number like `(585)247-0123`
 * (~92px at text-sm Arial, plus cell padding) never truncates.
 */
const PHONE_COLUMN_WIDTH = '110px';
/**
 * Relative widths of the other columns; normalized over the selection, they
 * share whatever width Serve ED and Phone leave.
 */
const ROSTER_COLUMN_WEIGHTS: Record<
  Exclude<CommitteeRosterColumn, 'telephone'>,
  number
> = {
  name: 18,
  address: 30,
  mailingAddress: 30,
  email: 22,
};

/** The `<col>` width for one roster column: fixed, or its share of the weight. */
function rosterColumnWidth(
  column: CommitteeRosterColumn,
  totalWeight: number,
): string {
  if (column === 'telephone') return PHONE_COLUMN_WIDTH;
  return `${((ROSTER_COLUMN_WEIGHTS[column] / totalWeight) * 100).toFixed(2)}%`;
}

/** The text a member shows in one roster column; missing values are blank. */
function rosterCellValue(
  member: CommitteeMember,
  column: CommitteeRosterColumn,
): string {
  switch (column) {
    case 'name':
      return member.name;
    case 'address':
      return member.address;
    case 'mailingAddress':
      return member.mailingAddress ?? '';
    case 'telephone':
      return member.phone;
    case 'email':
      return member.email ?? '';
  }
}

type CommitteeGroup = {
  electionDistrict: string;
  members: CommitteeMember[];
};

type Page = {
  cityTown: string;
  legDistrict: number;
  groups: CommitteeGroup[];
  lastPage: boolean;
  totalRecords?: number;
};

type LDCommitteesArray = {
  cityTown: string;
  legDistrict: number;
  committees: Record<string, CommitteeMember[]>;
}[];

interface CommitteeReportProps {
  groupedCommittees: LDCommitteesArray;
  /** Dates the title and footer. Every slice of one report needs the same value. */
  generatedAt: Date;
  /**
   * Committee Roster columns after Serve ED. When set, the table uses a fixed
   * layout and every cell is one truncated line so pagination stays correct.
   * When omitted (ldCommittees), the legacy columns render unchanged.
   */
  columns?: CommitteeRosterColumn[];
  /**
   * Render only pages [start, end) of the paginated report, still numbered
   * "Page N of M" against the whole report. Lets a large report be printed in
   * several smaller PDFs (see generateCommitteeReportHTMLChunks).
   */
  pageRange?: { start: number; end: number };
}

const CommitteeReport = React.forwardRef<HTMLDivElement, CommitteeReportProps>(
  ({ groupedCommittees, generatedAt, columns, pageRange }, ref) => {
    const titleDate = generatedAt.toLocaleDateString('en-US', {
      timeZone: DEFAULT_APP_TIME_ZONE,
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    const footerDate = generatedAt.toLocaleDateString('en-US', {
      timeZone: DEFAULT_APP_TIME_ZONE,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    const pages = paginateCommittees(groupedCommittees);
    const rosterColumns = columns
      ? COMMITTEE_ROSTER_COLUMN_ORDER.filter((column) => columns.includes(column))
      : undefined;
    const totalWeight = rosterColumns
      ? rosterColumns.reduce(
          (sum, column) =>
            column === 'telephone' ? sum : sum + ROSTER_COLUMN_WEIGHTS[column],
          0,
        )
      : 0;
    /**
     * Layout-verification hooks, roster only so the ldCommittees markup stays
     * unchanged.
     */
    const hook = (name: string) =>
      rosterColumns ? { [`data-committee-${name}`]: '' } : {};

    const numPages = pages.length;
    const firstPage = pageRange?.start ?? 0;
    const shownPages = pageRange
      ? pages.slice(pageRange.start, pageRange.end)
      : pages;

    return (
      <div ref={ref}>
        {shownPages.map((page, i) => (
          <div
            key={firstPage + i}
            {...hook('page')}
            className={`w-[11in] h-[8.5in] p-8 font-sans bg-white mx-auto${
              rosterColumns ? ' overflow-hidden break-after-page' : ''
            }`}
            style={{ fontFamily: 'Arial, sans-serif' }}
          >
            <div className="flex flex-col h-full">
              <div>
                <h2
                  {...hook('title')}
                  className={`text-center text-xl font-black${rosterColumns ? '' : ' pt-4'}`}
                >
                  Monroe County Democratic Committee List as of {titleDate}
                </h2>

                <h3 className="text-lg font-semibold mt-6 mb-1 ml-2">
                  {page.cityTown === 'ROCHESTER'
                    ? `LD ${page.legDistrict.toString().padStart(2, '0')}`
                    : page.cityTown}
                </h3>

                {rosterColumns ? (
                  <table
                    data-committee-table=""
                    className="w-full text-sm table-fixed"
                  >
                    <colgroup>
                      <col style={{ width: ED_COLUMN_WIDTH }} />
                      {rosterColumns.map((column) => (
                        <col
                          key={column}
                          style={{ width: rosterColumnWidth(column, totalWeight) }}
                        />
                      ))}
                    </colgroup>
                    <thead>
                      <tr data-committee-header="">
                        <th className="border border-gray-400 px-2 py-1 text-left truncate">
                          Serve ED
                        </th>
                        {rosterColumns.map((column) => (
                          <th
                            key={column}
                            className="border border-gray-400 px-2 py-1 text-left truncate"
                          >
                            {ROSTER_COLUMN_HEADERS[column]}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {page.groups.map((group, groupIndex) => (
                        <React.Fragment key={groupIndex}>
                          {group.members.map((member, memberIndex) => (
                            <tr
                              key={memberIndex}
                              data-committee-row=""
                              className="align-top"
                            >
                              <td className="pl-2 py-0 h-5 leading-5 truncate">
                                {group.electionDistrict
                                  .toString()
                                  .padStart(3, '0')}
                              </td>
                              {rosterColumns.map((column) => (
                                <td
                                  key={column}
                                  className="pl-2 py-0 h-5 leading-5 truncate"
                                >
                                  {rosterCellValue(member, column)}
                                </td>
                              ))}
                            </tr>
                          ))}
                          <tr className="h-2"></tr>
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="">
                        <th className="border border-gray-400 px-2 py-1 text-left">
                          Serve ED
                        </th>
                        <th className="border border-gray-400 px-2 py-1 text-left">
                          Name
                        </th>
                        <th className="border border-gray-400 px-2 py-1 text-left">
                          Address
                        </th>
                        <th className="border border-gray-400 px-2 py-1 text-left">
                          City
                        </th>
                        <th className="border border-gray-400 px-2 py-1 text-left">
                          State
                        </th>
                        <th className="border border-gray-400 px-2 py-1 text-left">
                          Zip
                        </th>
                        <th className="border border-gray-400 px-2 py-1 text-left">
                          Phone
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.groups.map((group, groupIndex) => (
                        <React.Fragment key={groupIndex}>
                          {group.members.map((member, memberIndex) => (
                            <tr key={memberIndex} className="align-top">
                              <td className="pl-2">
                                {group.electionDistrict
                                  .toString()
                                  .padStart(3, '0')}
                              </td>
                              <td className="pl-2">{member.name}</td>
                              <td className="pl-2">{member.address}</td>
                              <td className="pl-2">{member.city}</td>
                              <td className="pl-2">{member.state}</td>
                              <td className="pl-2">{member.zip}</td>
                              <td className="pl-2">{member.phone}</td>
                            </tr>
                          ))}
                          <tr className="h-2"></tr>
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                )}
                {page.lastPage && (
                  <div className="ml-6 font-lg font-semibold">
                    Committee Subtotal: {page.totalRecords}
                  </div>
                )}
              </div>
              <div
                {...hook('footer')}
                className="mt-auto mb-4 flex w-full text-sm"
              >
                <p {...hook('footer-text')} className="ml-4">
                  {footerDate}
                </p>
                <p {...hook('page-number')} className="ml-auto mr-4">
                  Page {firstPage + i + 1} of {numPages}
                </p>
              </div>
            </div>
            <div className="page-break" />
          </div>
        ))}
      </div>
    );
  }
);

CommitteeReport.displayName = 'CommitteeReport';

export default CommitteeReport;

export function paginateCommittees(
  groupedCommittees: LDCommitteesArray,
  pageSize = 30
): Page[] {
  const pages: Page[] = [];

  for (const ld of groupedCommittees) {
    // Track the starting page index for this LD
    const ldStartPageIndex = pages.length;
    let currentGroups: CommitteeGroup[] = [];
    let memberCount = 0;
    let currentCount = 0; // members + groups headers cost

    for (const [electionDistrict, members] of Object.entries(ld.committees)) {
      const costToAdd = members.length + 1; // +1 for header
      memberCount += members.length;

      // Check if this group would overflow the page
      if (currentCount + costToAdd > pageSize && currentGroups.length > 0) {
        // Finish current page
        pages.push({
          cityTown: ld.cityTown,
          legDistrict: ld.legDistrict,
          groups: currentGroups,
          lastPage: false,
        });

        // Reset
        currentGroups = [];
        currentCount = 0;
      }

      // Check if this single group is too large for a page
      if (costToAdd > pageSize) {
        // If there are existing groups, finish the current page first
        if (currentGroups.length > 0) {
          pages.push({
            cityTown: ld.cityTown,
            legDistrict: ld.legDistrict,
            groups: currentGroups,
            lastPage: false,
          });
          currentGroups = [];
          currentCount = 0;
        }

        // Split the oversized group into chunks
        const maxMembersPerChunk = pageSize - 1; // -1 for header
        for (let i = 0; i < members.length; i += maxMembersPerChunk) {
          const chunk = members.slice(i, i + maxMembersPerChunk);
          const chunkGroup = { electionDistrict, members: chunk };

          pages.push({
            cityTown: ld.cityTown,
            legDistrict: ld.legDistrict,
            groups: [chunkGroup],
            lastPage: false,
          });
        }
      } else {
        // Group fits on current page
        currentGroups.push({ electionDistrict, members });
        currentCount += costToAdd;
      }
    }

    // Handle remaining groups or ensure final page is marked correctly
    if (currentGroups.length > 0) {
      pages.push({
        cityTown: ld.cityTown,
        legDistrict: ld.legDistrict,
        groups: currentGroups,
        lastPage: true,
        totalRecords: memberCount,
      });
    } else {
      // All groups were chunked, need to mark the final page for this LD
      const ldEndPageIndex = pages.length;
      if (ldEndPageIndex > ldStartPageIndex) {
        // Mark the last page for this LD as the final page with subtotal
        const lastPageIndex = ldEndPageIndex - 1;
        if (memberCount > 0) {
          pages[lastPageIndex] = {
            ...pages[lastPageIndex],
            lastPage: true,
            totalRecords: memberCount,
          };
        }
      }
    }
  }

  return pages;
}
