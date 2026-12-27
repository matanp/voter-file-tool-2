import { calendarDateSchema } from '@voter-file-tool/shared-validators';
import React from 'react';
import ReactDOMServer from 'react-dom/server';
import { withClockAt } from '@voter-file-tool/shared-validators/testClock';
import type { DesignationWeightSummary } from '../committeeMappingHelpers';
import ChangesReport from '../components/ChangesReport';
import DesignationWeightSummaryReport, {
  buildLtTownTable,
  groupWeightSummaries,
} from '../components/DesignationWeightSummary';
import PetitionOutcomesReport from '../components/PetitionOutcomesReport';
import VacancyReport from '../components/VacancyReport';

// The report draws no page, so no date, without a committee.
const weightSummary: DesignationWeightSummary = {
  committeeListId: 1,
  cityTown: 'ROCHESTER',
  legDistrict: 17,
  electionDistrict: 1,
  ltedWeight: null,
  totalWeight: 0,
  totalContributingSeats: 0,
  seats: [],
  missingWeightSeatNumbers: [],
};

const weightGroups = groupWeightSummaries([weightSummary]);

const reports: [string, React.ReactElement][] = [
  ['Changes', <ChangesReport rows={[]} dateFrom={calendarDateSchema.parse('2026-03-01')} dateTo={calendarDateSchema.parse('2026-03-31')} reportAuthor="Tester" />],
  ['Vacancy', <VacancyReport rows={[]} reportAuthor="Tester" />],
  ['Petition Outcomes', <PetitionOutcomesReport rows={[]} reportAuthor="Tester" />],
  [
    'Weight Summary',
    <DesignationWeightSummaryReport
      groups={weightGroups}
      grandTotal={{ baseWeight: 0, designationWeight: 0, incomplete: false }}
      ltTownTable={buildLtTownTable(weightGroups)}
      committeesWithMissingWeights={[]}
      scopeDescription="Countywide"
      reportAuthor="Tester"
    />,
  ],
];

describe.each(reports)('%s report generation date', (_name, report) => {
  // Jest runs in Eastern, which would hide a missing zone, so dates formatted without one read as on a UTC server.
  beforeEach(() => {
    const original = Date.prototype.toLocaleDateString;
    jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (
      this: Date,
      locales?: Intl.LocalesArgument,
      options?: Intl.DateTimeFormatOptions,
    ) {
      return original.call(this, locales, { timeZone: 'UTC', ...options });
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['11:30pm in winter', '2026-01-16T04:30:00Z', 'Thursday, January 15, 2026'],
    ['11:30pm in summer', '2026-07-16T03:30:00Z', 'Wednesday, July 15, 2026'],
    ['12:30am', '2026-01-15T05:30:00Z', 'Thursday, January 15, 2026'],
  ])('is the Eastern day on a UTC server: %s', (_when, instant, expected) => {
    const html = withClockAt(instant, () => ReactDOMServer.renderToStaticMarkup(report));

    const stamps = html.match(/\w+day, \w+ \d+, \d{4}/g) ?? [];
    expect(stamps.length).toBeGreaterThan(0);
    expect(new Set(stamps)).toEqual(new Set([expected]));
  });
});
