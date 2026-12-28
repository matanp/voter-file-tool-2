import ReactDOMServer from 'react-dom/server';
import VacancyReport from '../components/VacancyReport';
import type { VacancyReportRow } from '../committeeMappingHelpers';

const row = (
  cityTown: string,
  legDistrict: number,
  electionDistrict: number,
  [totalSeats, filledSeats, vacantSeats, petitionedSeats, vacantPetitionedSeats, nonPetitionedSeats]: number[],
): VacancyReportRow => ({
  cityTown,
  legDistrict,
  electionDistrict,
  totalSeats: totalSeats!,
  filledSeats: filledSeats!,
  vacantSeats: vacantSeats!,
  petitionedSeats: petitionedSeats!,
  vacantPetitionedSeats: vacantPetitionedSeats!,
  nonPetitionedSeats: nonPetitionedSeats!,
});

/** Each table row's cell texts, header included. */
const tableRows = (html: string): string[][] =>
  [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(([, cells]) =>
    [...cells!.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, text]) => text!),
  );

it('sorts groups by town and district, and adds up each group and the whole report', () => {
  const html = ReactDOMServer.renderToStaticMarkup(
    <VacancyReport
      rows={[
        row('ROCHESTER', 22, 7, [40, 21, 19, 13, 5, 27]),
        row('BRIGHTON', 16, 1, [4, 3, 1, 2, 1, 2]),
        row('ROCHESTER', 22, 5, [50, 30, 20, 17, 6, 33]),
      ]}
      reportAuthor="Tester"
    />,
  );

  expect(tableRows(html)).toEqual([
    ['ED', 'Total Seats', 'Filled', 'Vacant', 'Petitioned (Filled)', 'Petitioned (Vacant)', 'Non-Petitioned'],
    ['BRIGHTON, LD 16'],
    ['1', '4', '3', '1', '1', '1', '2'],
    ['Subtotal', '4', '3', '1', '1', '1', '2'],
    ['ROCHESTER, LD 22'],
    ['7', '40', '21', '19', '8', '5', '27'],
    ['5', '50', '30', '20', '11', '6', '33'],
    ['Subtotal', '90', '51', '39', '19', '11', '60'],
    ['Grand Total', '94', '54', '40', '20', '12', '62'],
  ]);
});
