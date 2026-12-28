import { calendarDateSchema } from '@voter-file-tool/shared-validators';
import React from 'react';
import ReactDOMServer from 'react-dom/server';
import ChangesReport from '../components/ChangesReport';
import type { ChangesReportRow } from '../committeeMappingHelpers';

const row: ChangesReportRow = {
  memberName: 'Jane Doe',
  cityTown: 'ROCHESTER',
  legDistrict: 17,
  electionDistrict: 3,
  changeType: 'Added',
  changeDate: calendarDateSchema.parse('2026-03-05'),
  details: '',
};

describe('ChangesReport dates', () => {
  it('environment check: jest runs west of UTC, where a UTC-midnight date reads a day early', () => {
    expect(new Date('2026-03-05').getDate()).toBe(4);
  });

  it('shows the range and row dates on their own calendar day', () => {
    const html = ReactDOMServer.renderToStaticMarkup(
      <ChangesReport rows={[row]} dateFrom={calendarDateSchema.parse('2026-03-01')} dateTo={calendarDateSchema.parse('2026-03-31')} reportAuthor="Tester" />,
    );
    expect(html).toContain('Mar 1, 2026');
    expect(html).toContain('Mar 31, 2026');
    expect(html).toContain('Mar 5, 2026');
    expect(html).not.toContain('Feb 28, 2026');
    expect(html).not.toContain('Mar 4, 2026');
  });
});

it('lists the newest date first, then change type, then member name', () => {
  const change = (changeDate: string, changeType: ChangesReportRow['changeType'], memberName: string): ChangesReportRow => ({
    ...row,
    changeDate: calendarDateSchema.parse(changeDate),
    changeType,
    memberName,
  });
  const html = ReactDOMServer.renderToStaticMarkup(
    <ChangesReport
      rows={[
        change('2026-03-05', 'Resigned', 'Name A'),
        change('2026-03-20', 'Removed', 'Name B'),
        change('2026-03-05', 'Added', 'Name D'),
        change('2026-03-20', 'Added', 'Name E'),
        change('2026-03-05', 'Added', 'Name C'),
      ]}
      dateFrom={calendarDateSchema.parse('2026-03-01')}
      dateTo={calendarDateSchema.parse('2026-03-31')}
      reportAuthor="Tester"
    />,
  );
  expect(html.match(/Name [A-E]/g)).toEqual(['Name E', 'Name B', 'Name C', 'Name D', 'Name A']);
});

describe('ChangesReport page geometry', () => {
  const html = ReactDOMServer.renderToStaticMarkup(
    <ChangesReport rows={[row]} dateFrom={calendarDateSchema.parse('2026-03-01')} dateTo={calendarDateSchema.parse('2026-03-31')} reportAuthor="Tester" />,
  );
  const containerClasses = (/^<div class="([^"]*)"/.exec(html)?.[1] ?? '').split(' ');

  it('fills the printable width and sets no fixed or minimum height', () => {
    expect(containerClasses).toContain('w-full');
    expect(containerClasses.filter((c) => /^(min-)?[wh]-\[/.test(c) || /^(min-)?h-/.test(c))).toEqual([]);
  });

  it('keeps the Date header and cells on one line', () => {
    expect(html).toMatch(/<th class="[^"]*whitespace-nowrap[^"]*">Date<\/th>/);
    expect(html).toMatch(/<td class="[^"]*whitespace-nowrap[^"]*">Mar 5, 2026<\/td>/);
  });

  it('lets long unbroken Details wrap, but not Member Name', () => {
    const longDetail = 'X'.repeat(400);
    const longHtml = ReactDOMServer.renderToStaticMarkup(
      <ChangesReport
        rows={[{ ...row, details: longDetail }]}
        dateFrom={calendarDateSchema.parse('2026-03-01')}
        dateTo={calendarDateSchema.parse('2026-03-31')}
        reportAuthor="Tester"
      />,
    );
    expect(longHtml).toMatch(new RegExp(`<td class="[^"]*\\[overflow-wrap:anywhere\\][^"]*">${longDetail}</td>`));
    const nameCell = /<td class="([^"]*)">Jane Doe<\/td>/.exec(longHtml);
    expect(nameCell).not.toBeNull();
    expect(nameCell![1]).not.toContain('overflow-wrap');
  });
});
