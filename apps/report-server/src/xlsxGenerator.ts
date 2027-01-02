import * as XLSX from 'xlsx';
import {
  DATE_FIELDS,
  type EnrichedPartialVoterRecordAPI,
  type VoterRecordField,
  type LDCommitteesArrayWithFields,
  type PartialVoterRecordAPI,
  determineColumnsToInclude,
  extractFieldValue,
  applyCompoundFields,
  type CompoundFieldConfig,
  VILLAGE_WARD_LABEL,
  hasLegDistrict,
} from '@voter-file-tool/shared-validators';
import {
  uploadXLSXBuffer,
  createWorksheetWithFieldWidths,
  createWorksheet as createWorksheetFromUtils,
  generateXLSXBuffer,
  createWorkbook,
  calendarDateCell,
  addWorksheetToWorkbook,
} from './utils/xlsxUtils';
import { startStage } from './jobTimings';
import type { WorksheetData, WorksheetRow, WorksheetCell } from './types';
import type {
  DesignationWeightSummary,
  VacancyReportRow,
  ChangesReportRow,
  PetitionOutcomeRow,
} from './committeeMappingHelpers';
import {
  buildLtTownTable,
  formatWeight,
  groupWeightSummaries,
  totalWeights,
  type WeightTotals,
} from './components/DesignationWeightSummary';

type ColumnHeaders = Record<string, string>;
type FieldWidths = Record<string, number>;

// XLSX generation configuration
export interface XLSXGenerationConfig {
  // Fields to include from VoterRecord
  selectedFields?: VoterRecordField[];
  // Whether to include compound name and address fields
  includeCompoundFields?: CompoundFieldConfig;
  // Column order (if not specified, uses default order)
  columnOrder?: string[];
  // Custom column headers (if not specified, uses field names)
  columnHeaders?: ColumnHeaders;
}

// Default column order and headers
const DEFAULT_COLUMN_ORDER = [
  'electionDistrict',
  'name',
  'address',
  'mailingAddress',
  'VRCNUM',
  'firstName',
  'lastName',
  'middleInitial',
  'suffixName',
  'houseNum',
  'street',
  'apartment',
  'city',
  'state',
  'zipCode',
  'telephone',
  'email',
  'party',
  'gender',
  'DOB',
  'countyLegDistrict',
  'stateAssemblyDistrict',
  'stateSenateDistrict',
  'congressionalDistrict',
  'originalRegDate',
  'addressForCommittee',
];

const DEFAULT_COLUMN_HEADERS: Record<string, string> = {
  electionDistrict: 'Election District',
  name: 'Name',
  address: 'Address',
  mailingAddress: 'Mailing Address',
  VRCNUM: 'Voter Registration Number',
  firstName: 'First Name',
  lastName: 'Last Name',
  middleInitial: 'Middle Initial',
  suffixName: 'Suffix Name',
  houseNum: 'House Number',
  street: 'Street',
  apartment: 'Apartment',
  city: 'City',
  CC_WD_Village: VILLAGE_WARD_LABEL,
  state: 'State',
  zipCode: 'ZIP Code',
  telephone: 'Phone',
  email: 'Email',
  party: 'Political Party',
  gender: 'Gender',
  DOB: 'Date of Birth',
  countyLegDistrict: 'County Legislative District',
  stateAssmblyDistrict: 'State Assembly District',
  stateSenateDistrict: 'State Senate District',
  congressionalDistrict: 'Congressional District',
  originalRegDate: 'Original Registration Date',
  addressForCommittee: 'Address for Committee',
};

/**
 * Merges the leader's custom headers over the defaults, field by field. A
 * field the leader left blank keeps its default instead of the raw field name.
 */
export function resolveColumnHeaders(
  custom: ColumnHeaders = {}
): ColumnHeaders {
  const headers: ColumnHeaders = { ...DEFAULT_COLUMN_HEADERS };
  for (const [field, header] of Object.entries(custom)) {
    const trimmed = header.trim();
    if (trimmed) headers[field] = trimmed;
  }
  return headers;
}

// Field width configuration
const FIELD_WIDTHS: FieldWidths = {
  electionDistrict: 15,
  name: 25,
  address: 30,
  mailingAddress: 40,
  VRCNUM: 20,
  firstName: 20,
  lastName: 20,
  middleInitial: 5,
  suffixName: 10,
  houseNum: 10,
  street: 25,
  apartment: 15,
  city: 20,
  state: 8,
  zipCode: 10,
  telephone: 15,
  email: 30,
  party: 15,
  gender: 8,
  DOB: 12,
  countyLegDistrict: 20,
  stateAssmblyDistrict: 20,
  stateSenateDistrict: 20,
  congressionalDistrict: 20,
  originalRegDate: 12,
  addressForCommittee: 30,
};

/**
 * Creates a worksheet with headers and data
 * @param data - Array of data rows
 * @param columnsToInclude - Array of column names to include
 * @returns XLSX worksheet object
 */
function createWorksheet(
  data: WorksheetData,
  columnsToInclude: string[]
): XLSX.WorkSheet {
  return createWorksheetWithFieldWidths(data, columnsToInclude, FIELD_WIDTHS);
}

function voterFieldCell(
  record: EnrichedPartialVoterRecordAPI,
  field: string
): WorksheetCell {
  const dateField = DATE_FIELDS.find((name) => name === field);
  if (dateField) {
    const day = record[dateField];
    return day ? calendarDateCell(day) : '';
  }
  return extractFieldValue(record, field) as WorksheetCell;
}

/**
 * Unified XLSX generation function that handles both LD committees and voter lists
 * @param data - The data to process (either LDCommitteesArrayWithFields or PartialVoterRecordAPI[])
 * @param fileName - The filename for the generated XLSX
 * @param config - XLSX generation configuration
 * @param dataType - Type of data being processed ('ldCommittees' or 'voterList')
 * @returns Promise<void>
 */
export async function generateUnifiedXLSXAndUpload(
  data: LDCommitteesArrayWithFields | PartialVoterRecordAPI[],
  fileName: string,
  config: XLSXGenerationConfig = {},
  dataType: 'ldCommittees' | 'voterList'
): Promise<void> {
  const endBuild = startStage('build');
  console.log(`generating ${dataType} xlsx with config:`, config);

  const {
    selectedFields = [],
    includeCompoundFields = { name: true, address: true },
    columnOrder = DEFAULT_COLUMN_ORDER,
    columnHeaders: customColumnHeaders,
  } = config;
  const columnHeaders = resolveColumnHeaders(customColumnHeaders);

  const workbook = createWorkbook();

  if (dataType === 'ldCommittees') {
    // Process LD committees data
    const groupedCommittees = data as LDCommitteesArrayWithFields;

    for (const ld of groupedCommittees) {
      const worksheetData: WorksheetData = [];

      const columnsToInclude = determineColumnsToInclude(
        selectedFields,
        includeCompoundFields,
        columnOrder
      );

      const headers = columnsToInclude.map(
        (field) => columnHeaders[field] || field
      );
      worksheetData.push(headers);

      for (const [electionDistrict, members] of Object.entries(ld.committees)) {
        for (const member of members) {
          const rowData: WorksheetRow = columnsToInclude.map((field) => {
            if (field === 'electionDistrict') {
              return electionDistrict.padStart(3, '0');
            }
            return voterFieldCell(member, field);
          });
          worksheetData.push(rowData);
        }
      }

      const worksheet = createWorksheet(worksheetData, columnsToInclude);

      const sheetName =
        ld.cityTown === 'ROCHESTER'
          ? `LD ${ld.legDistrict.toString().padStart(2, '0')}`
          : ld.cityTown;
      addWorksheetToWorkbook(workbook, worksheet, sheetName);
    }
  } else {
    // Process voter list data
    const voterRecords = data as PartialVoterRecordAPI[];
    const worksheetData: WorksheetData = [];

    const columnsToInclude = determineColumnsToInclude(
      selectedFields,
      includeCompoundFields,
      columnOrder
    );

    const headers = columnsToInclude.map(
      (field) => columnHeaders[field] || field
    );
    worksheetData.push(headers);

    for (const record of voterRecords) {
      const recordWithCompoundFields = applyCompoundFields(
        record,
        includeCompoundFields
      );

      const rowData: WorksheetRow = columnsToInclude.map((field) => {
        return voterFieldCell(recordWithCompoundFields, field);
      });
      worksheetData.push(rowData);
    }

    const worksheet = createWorksheet(worksheetData, columnsToInclude);
    addWorksheetToWorkbook(workbook, worksheet, 'Voter List');
  }

  const xlsxBuffer = generateXLSXBuffer(workbook);
  endBuild();
  await uploadXLSXBuffer(xlsxBuffer, fileName);
}

const WEIGHT_SUMMARY_COLUMN_WIDTHS = [15, 12, 12, 12, 12, 18, 18, 12, 18, 18, 18, 25];

const incompleteNote = (totals: WeightTotals) =>
  totals.incomplete ? 'Incomplete: some petitioned seats have no weight' : '';

/**
 * Generates and uploads the Designation Weight Summary XLSX report. A
 * countywide one opens on a sheet with one row per LD or town.
 */
export async function generateDesignationWeightSummaryXLSXAndUpload(
  summaries: DesignationWeightSummary[],
  scope: 'jurisdiction' | 'countywide',
  fileName: string,
): Promise<void> {
  const endBuild = startStage('build');
  const workbook = createWorkbook();
  const groups = groupWeightSummaries(summaries);
  const grandTotal = totalWeights(groups.flatMap((g) => g.rows));

  if (scope === 'countywide') {
    const { lds, towns } = buildLtTownTable(groups);
    const ltTownData: WorksheetData = [
      ['LT/Town', 'Base Weight', 'Current Weight', 'Notes'],
      ...[
        ...lds,
        ...towns,
        { label: 'Committee Grand Total', totals: grandTotal },
      ].map(({ label, totals }) => [
        label,
        formatWeight(totals.baseWeight),
        formatWeight(totals.designationWeight),
        incompleteNote(totals),
      ]),
    ];
    addWorksheetToWorkbook(
      workbook,
      createWorksheetFromUtils(ltTownData, [24, 18, 18, 48]),
      'Weight by LT-Town',
    );
  }

  const headers: WorksheetRow = [
    'City/Town',
    'Leg District',
    'Election District',
    'Total Seats',
    'Petitioned Seats',
    'Occupied Petitioned',
    'Vacant Petitioned',
    'Appointed',
    'LTED Weight',
    'Base Weight',
    'Designation Weight',
    'Notes',
  ];
  const worksheetData: WorksheetData = [headers];

  for (const group of groups) {
    for (const row of group.rows) {
      worksheetData.push([
        row.cityTown,
        hasLegDistrict(row) ? row.legDistrict : '',
        row.electionDistrict.toString().padStart(3, '0'),
        row.totalSeats,
        row.petitionedSeats,
        row.occupiedPetitioned,
        row.vacantPetitioned,
        row.appointed,
        // A missing weight is a blank cell here; the PDF shows a dash.
        row.ltedWeight != null ? formatWeight(row.ltedWeight) : '',
        row.baseWeight != null ? formatWeight(row.baseWeight) : '',
        formatWeight(row.designationWeight),
        row.missingWeights || '',
      ]);
    }
    worksheetData.push([
      'Subtotal',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      formatWeight(group.subtotal.baseWeight),
      formatWeight(group.subtotal.designationWeight),
      incompleteNote(group.subtotal),
    ]);
  }
  worksheetData.push([
    'Grand Total',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    formatWeight(grandTotal.baseWeight),
    formatWeight(grandTotal.designationWeight),
    incompleteNote(grandTotal),
  ]);

  const worksheet = createWorksheetFromUtils(
    worksheetData,
    WEIGHT_SUMMARY_COLUMN_WIDTHS,
  );
  addWorksheetToWorkbook(workbook, worksheet, 'Weight Summary');
  const buffer = generateXLSXBuffer(workbook);
  endBuild();
  await uploadXLSXBuffer(buffer, fileName);
}

/**
 * Generates and uploads vacancy report XLSX.
 */
export async function generateVacancyReportXLSXAndUpload(
  rows: VacancyReportRow[],
  fileName: string,
): Promise<void> {
  const endBuild = startStage('build');
  const headers = [
    'ED',
    'Total Seats',
    'Filled',
    'Vacant',
    'Petitioned (Filled)',
    'Petitioned (Vacant)',
    'Non-Petitioned',
  ];
  const data: WorksheetData = [headers];
  for (const r of rows) {
    data.push([
      r.electionDistrict,
      r.totalSeats,
      r.filledSeats,
      r.vacantSeats,
      r.petitionedSeats - r.vacantPetitionedSeats,
      r.vacantPetitionedSeats,
      r.nonPetitionedSeats,
    ]);
  }
  const worksheet = XLSX.utils.aoa_to_sheet(data, { dense: true });
  worksheet['!cols'] = headers.map(() => ({ wch: 18 }));
  const workbook = createWorkbook();
  addWorksheetToWorkbook(workbook, worksheet, 'Vacancy Report');
  const buffer = generateXLSXBuffer(workbook);
  endBuild();
  await uploadXLSXBuffer(buffer, fileName);
}

/**
 * Generates and uploads changes report XLSX.
 */
export async function generateChangesReportXLSXAndUpload(
  rows: ChangesReportRow[],
  fileName: string,
): Promise<void> {
  const endBuild = startStage('build');
  const headers = ['Date', 'Member Name', 'City/Town', 'LD', 'ED', 'Change Type', 'Details'];
  const data: WorksheetData = [headers];
  for (const r of rows) {
    data.push([
      r.changeDate,
      r.memberName,
      r.cityTown,
      hasLegDistrict(r) ? r.legDistrict : '',
      r.electionDistrict,
      r.changeType,
      r.details,
    ]);
  }
  const worksheet = XLSX.utils.aoa_to_sheet(data, { dense: true });
  worksheet['!cols'] = headers.map((_, i) => ({ wch: i === 1 || i === 6 ? 25 : 15 }));
  const workbook = createWorkbook();
  addWorksheetToWorkbook(workbook, worksheet, 'Changes');
  const buffer = generateXLSXBuffer(workbook);
  endBuild();
  await uploadXLSXBuffer(buffer, fileName);
}

/**
 * Generates and uploads petition outcomes report XLSX.
 */
export async function generatePetitionOutcomesReportXLSXAndUpload(
  rows: PetitionOutcomeRow[],
  fileName: string,
): Promise<void> {
  const endBuild = startStage('build');
  const headers = ['City/Town', 'LD', 'ED', 'Seat #', 'Candidate Name', 'Vote Count', 'Outcome', 'Primary Date'];
  const data: WorksheetData = [headers];
  for (const r of rows) {
    data.push([
      r.cityTown,
      hasLegDistrict(r) ? r.legDistrict : '',
      r.electionDistrict,
      r.seatNumber ?? '',
      r.candidateName,
      r.voteCount ?? '',
      r.outcome,
      r.primaryDate ?? '',
    ]);
  }
  const worksheet = XLSX.utils.aoa_to_sheet(data, { dense: true });
  worksheet['!cols'] = headers.map((_, i) => ({ wch: i === 4 ? 25 : 15 }));
  const workbook = createWorkbook();
  addWorksheetToWorkbook(workbook, worksheet, 'Petition Outcomes');
  const buffer = generateXLSXBuffer(workbook);
  endBuild();
  await uploadXLSXBuffer(buffer, fileName);
}
