import { defineLayout } from './defineLayout';

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * The two numbers Excel took for a date: "2-Jan" was typed as 1/2 or 1-2, and "Dec-32"
 * as 12/32 or 12-32. Null for anything else.
 */
function numbersExcelMadeADate(value: string): [string, string] | null {
  const match = /^(?:(\d{1,2})-([A-Z][a-z]{2})|([A-Z][a-z]{2})-(\d{2}))$/.exec(value);
  if (!match) return null;
  const month = MONTHS.indexOf(match[2] ?? match[3]) + 1;
  return month === 0 ? null : [String(month), match[1] ?? match[4]];
}

/**
 * "123B" and "123 1/2": the app stores a house number as a number. Nine digits is the most that
 * always fits the database's 32-bit integer column.
 */
const HOUSE_NUMBER = /^(\d{1,9})(?:([A-Z])| (\d\/\d))?$/;

const pad = (value: string, length: number) =>
  value.trim() && value.trim().padStart(length, '0');

/** Where every ZIP starts with one zero, military mail to Europe included. */
const ONE_ZERO_STATES = ['AE', 'CT', 'MA', 'ME', 'NH', 'NJ', 'RI', 'VT'];
const TWO_ZERO_STATES = ['PR', 'VI'];

const isNone = (value: string) => /^0*$/.test(value.trim());

/**
 * The Onondaga County Board of Elections' export, as sent on 2025-09-16. The file had been
 * through Excel, which dropped leading zeros and turned some text into dates.
 */
export const onondagaLayout = defineLayout({
  columns: [
    'Voter Id',
    'First Name',
    'Middle Name',
    'Last Name',
    'Suffix',
    'Street Number',
    'Half Code',
    'Street Name',
    'Apartment',
    'Residence Address',
    'Address Line 2',
    'City',
    'State',
    'Zip',
    'Create Date',
    'Date of Birth',
    'Birth Year',
    'Gender',
    'Area Code',
    'Phone',
    'Voter Phone Number',
    'Registration Date',
    'Registration Source',
    'Party',
    // Each of these three is a number, then a name.
    'Town',
    'Town',
    'Ward',
    'Ward',
    'District',
    'District',
    'Town/Ward/District',
    'Cong',
    'Senate',
    'Assembly',
    'School',
    'School Board District',
    'Council',
    'City Council District',
    'County Leg',
    'County Legislative District',
    'Village',
    'Village District',
    'Other_4',
    'Other4',
    'Status',
    'Status Reason',
    'Ballot Request Type',
    'Mailing Address 1',
    'Mailing Address 2',
    'Mailing Address 3',
    'Mailing Address 4',
    'Mailing City',
    'Mailing State',
    'Mailing Zip',
    'Mailing Zip+4',
    'Has Mailing Address',
    'Mail to Address 1',
    'Mail to Address 2',
    'Mail to Address 3',
    'Mail to Address 4',
    'Mail to Address 5',
    'Ballot Request Election',
    'Absentee Type Code',
    'Ballot Request Eligible',
    'Ballot Request Ineligibility Reason',
    'Ballot Request Address 1',
    'Ballot Request Address 2',
    'Ballot Request Address 3',
    'Ballot Request Address 4',
    'Ballot Request City',
    'Ballot Request State',
    'Ballot Request Zip',
    'Ballot Last Issued Date',
    'Ballot Last Received Date',
    'Ballot Request Expiration Date',
    'Polling Place Name 1',
    'Polling Place Name 2',
    'Polling Place Address 1',
    'Polling Place Address 2',
    'Polling Place City',
    'Polling Place State',
    'Polling Place Zip',
    'Polling Place Handicap Accessible',
    'Polling Place Parking Available',
    'Polling Place Early Voting Site',
    'Polling Place Election Day Voting Site',
    'Voter State Id',
    'Poll Worker Record',
    'Assist the Voter',
  ],
  hasHeader: true,
  fields: {
    VRCNUM: 'Voter Id',
    lastName: 'Last Name',
    firstName: 'First Name',
    middleInitial: 'Middle Name',
    suffixName: 'Suffix',
    houseNum: (get, note) => {
      const value = get('Street Number').trim();
      if (value === '') return '';
      const match = HOUSE_NUMBER.exec(value);
      if (!match) {
        note("House numbers left blank because they aren't a single number");
        return '';
      }
      if (match[2] || match[3]) {
        note('House number letters and fractions moved to the half address');
      }
      return match[1];
    },
    street: 'Street Name',
    apartment: (get, note) => {
      const value = get('Apartment').trim();
      const numbers = numbersExcelMadeADate(value);
      if (!numbers) return value;
      note('Apartments that Excel had turned into dates, changed back');
      // The file's full address keeps these as typed, and nearly all have a hyphen.
      return numbers.join('-');
    },
    halfAddress: (get, note) => {
      const house = HOUSE_NUMBER.exec(get('Street Number').trim());
      let half = get('Half Code').trim();
      const numbers = numbersExcelMadeADate(half);
      if (numbers) {
        note('Half addresses that Excel had turned into dates, changed back');
        half = numbers.join('/');
      }
      // Both columns can hold the same fraction.
      return [...new Set([house?.[2] ?? house?.[3], half])]
        .filter(Boolean)
        .join(' ');
    },
    resAddrLine2: 'Address Line 2',
    resAddrLine3: null,
    city: 'City',
    state: 'State',
    zipCode: (get) => get('Zip').trim().split('-')[0],
    zipSuffix: (get, note) => {
      const suffix = get('Zip').trim().split('-')[1] ?? '';
      if (suffix === '' || /^\d{4}$/.test(suffix)) return suffix;
      note('Incomplete ZIP+4 endings left blank');
      return '';
    },
    telephone: 'Voter Phone Number',
    email: null,
    mailingAddress1: 'Mailing Address 1',
    mailingAddress2: 'Mailing Address 2',
    mailingAddress3: 'Mailing Address 3',
    mailingAddress4: 'Mailing Address 4',
    mailingCity: 'Mailing City',
    mailingState: 'Mailing State',
    mailingZip: (get, note) => {
      const zip = get('Mailing Zip').trim();
      // Elsewhere a short one is nearly always a typo or another country's postal code.
      const state = get('Mailing State').trim();
      const lostZeros =
        (/^\d{4}$/.test(zip) && ONE_ZERO_STATES.includes(state)) ||
        (/^\d{3}$/.test(zip) && TWO_ZERO_STATES.includes(state));
      if (!lostZeros) return zip;
      note('Mailing ZIP codes given back their leading zeros');
      return pad(zip, 5);
    },
    mailingZipSuffix: (get, note) => {
      const suffix = get('Mailing Zip+4').trim();
      if (suffix === '0') {
        note('Mailing ZIP+4 endings of 0 left blank');
        return '';
      }
      if (!/^\d{1,3}$/.test(suffix)) return suffix;
      note('Mailing ZIP+4 endings given back their leading zeros');
      return pad(suffix, 4);
    },
    party: 'Party',
    gender: 'Gender',
    DOB: 'Date of Birth',
    L_T: (get) => pad(get('Ward', 1), 3),
    electionDistrict: (get, note) => {
      const district = get('District', 1);
      // More than nine digits may not fit the database's 32-bit integer column.
      if (district.trim() && !/^\d{1,9}$/.test(district.trim())) {
        note("Election districts left blank because they aren't a number");
        return '';
      }
      return district;
    },
    countyLegDistrict: (get) => pad(get('County Leg'), 2),
    stateAssmblyDistrict: 'Assembly',
    stateSenateDistrict: 'Senate',
    congressionalDistrict: 'Cong',
    // Monroe's file gives a city voter's quadrant and anyone else's village in one column. The
    // council district is written out, so its number can't be taken for a village's.
    CC_WD_Village: (get, note) => {
      const council = get('Council');
      const village = get('Village');
      if (isNone(council)) return isNone(village) ? '' : get('Village District');
      if (!isNone(village)) {
        note('Villages left out for voters who also have a city council district');
      }
      return `COUNCIL ${council.trim()}`;
    },
    townCode: (get) => pad(get('Town', 1), 3),
    lastUpdate: null,
    originalRegDate: 'Registration Date',
    statevid: 'Voter State Id',
  },
  voterId: /^(?:\d{3,7}|[A-Z]\d{5})$/,
  blankDates: ['DOB'],
  blankWardIsNoDistrict: false,
  // The import doesn't save a status, so any other one would load looking active.
  status: { column: 'Status', accepted: ['A'] },
});
