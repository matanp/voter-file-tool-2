import { calendarDateFromDb } from './calendarDate';
import type { VoterRecordField } from './schemas/ldCommittees';
import type {
  VoterRecordAPI,
  PartialVoterRecordAPI,
} from './schemas/voterRecord';
import type { VoterRecord as PrismaVoterRecord } from '@voter-file-tool/shared-prisma';
import {
  formatCityStateZip,
  formatHalfAddress,
  formatVoterAddress,
  formatVoterName,
} from './voterFormat';

// Compound field configuration
export interface CompoundFieldConfig {
  name?: boolean;
  address?: boolean;
  mailingAddress?: boolean;
}

// Default compound field configuration
export const DEFAULT_COMPOUND_FIELD_CONFIG: Required<CompoundFieldConfig> = {
  name: true,
  address: true,
  mailingAddress: false,
};

/**
 * Converts a Prisma VoterRecord to VoterRecordAPI by converting Date fields to `YYYY-MM-DD`
 */
export function convertPrismaVoterRecordToAPI(
  prismaRecord: PrismaVoterRecord
): VoterRecordAPI {
  const day = (date: Date | null) => (date ? calendarDateFromDb(date) : null);
  return {
    ...prismaRecord,
    DOB: day(prismaRecord.DOB),
    lastUpdate: day(prismaRecord.lastUpdate),
    originalRegDate: day(prismaRecord.originalRegDate),
  };
}

// Interface for objects that can have compound fields applied
export interface EnrichedPartialVoterRecordAPI extends PartialVoterRecordAPI {
  name?: string;
  address?: string;
  mailingAddress?: string;
}

/** `formatVoterName` for a record that may carry only some fields. */
export function createCompoundNameField(record: PartialVoterRecordAPI): string {
  return formatVoterName({
    firstName: record.firstName,
    middleInitial: record.middleInitial,
    lastName: record.lastName,
    suffixName: record.suffixName,
  });
}

/** `formatVoterAddress` for a record that may carry only some fields. */
export function createCompoundAddressField(
  record: PartialVoterRecordAPI
): string {
  return formatVoterAddress({
    houseNum: record.houseNum,
    halfAddress: record.halfAddress,
    street: record.street,
    apartment: record.apartment,
    resAddrLine2: record.resAddrLine2,
    resAddrLine3: record.resAddrLine3,
    city: record.city,
    state: record.state,
    zipCode: record.zipCode,
    zipSuffix: record.zipSuffix,
  });
}

/**
 * Creates a compound mailing address field. Each mailingAddress1-4 line is a
 * whole address line; city/state/zip are appended like the residential address.
 * Foreign addresses usually have only lines (city/state/zip empty), so they come
 * out as the joined lines.
 */
export function createCompoundMailingAddressField(
  record: PartialVoterRecordAPI
): string {
  const lines = [
    record.mailingAddress1,
    record.mailingAddress2,
    record.mailingAddress3,
    record.mailingAddress4,
  ]
    .map((line) => (line ?? '').trim())
    .filter(Boolean);

  const cityStateZip = formatCityStateZip({
    city: record.mailingCity,
    state: record.mailingState,
    zip: record.mailingZip,
    zipSuffix: record.mailingZipSuffix,
  });

  return [...lines, cityStateZip].filter(Boolean).join(', ');
}

/**
 * Applies compound fields to a record based on configuration
 */
export function applyCompoundFields(
  record: PartialVoterRecordAPI,
  config: CompoundFieldConfig = DEFAULT_COMPOUND_FIELD_CONFIG
): EnrichedPartialVoterRecordAPI {
  const result: EnrichedPartialVoterRecordAPI = { ...record };

  if (config.name) {
    result.name = createCompoundNameField(record);
  }

  if (config.address) {
    result.address = createCompoundAddressField(record);
  }

  if (config.mailingAddress) {
    result.mailingAddress = createCompoundMailingAddressField(record);
  }

  return result;
}

/**
 * Determines which columns to include based on selected fields and compound field configuration
 */
export function determineColumnsToInclude(
  selectedFields: VoterRecordField[],
  includeCompoundFields: CompoundFieldConfig = DEFAULT_COMPOUND_FIELD_CONFIG,
  columnOrder: string[] = []
): string[] {
  const columns: string[] = [];

  // Add compound fields if requested
  if (includeCompoundFields.name) {
    columns.push('name');
  }
  if (includeCompoundFields.address) {
    columns.push('address');
  }
  if (includeCompoundFields.mailingAddress) {
    columns.push('mailingAddress');
  }

  selectedFields.forEach((field) => {
    if (!columns.includes(field)) {
      columns.push(field);
    }
  });

  if (columnOrder.length > 0) {
    const orderedColumns = columnOrder.filter((col) => columns.includes(col));
    const remainingColumns = columns.filter(
      (col) => !columnOrder.includes(col)
    );
    return [...orderedColumns, ...remainingColumns];
  }

  return columns;
}

/**
 * Extracts field value from a record, handling compound fields
 */
export function extractFieldValue(
  record: EnrichedPartialVoterRecordAPI,
  field: string
): string | number | Date | null | undefined | unknown {
  if (field === 'name') {
    return record.name || createCompoundNameField(record);
  }
  if (field === 'address') {
    return record.address || createCompoundAddressField(record);
  }
  if (field === 'mailingAddress') {
    return record.mailingAddress || createCompoundMailingAddressField(record);
  }
  if (field === 'halfAddress') {
    return formatHalfAddress(record.halfAddress);
  }

  const value = record[field as keyof EnrichedPartialVoterRecordAPI];
  return value !== undefined && value !== null ? value : '';
}
