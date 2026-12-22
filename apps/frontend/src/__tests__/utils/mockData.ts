import { EMPTY_FIELD } from "~/lib/searchHelpers";
import {
  findBaseSearchFieldByName,
  findBaseSearchFieldInCompound,
  findCompoundSearchFieldByName,
} from "./searchTestUtils";

// Mock search field data using real SEARCH_FIELDS definitions
export const mockSearchFields = {
  // Basic string fields
  firstName: {
    ...findBaseSearchFieldInCompound("name", "firstName")!,
    value: "John",
    id: "mock-firstname-1",
    allowMultiple: false, // Override for test
  },
  lastName: {
    ...findBaseSearchFieldInCompound("name", "lastName")!,
    value: "Doe",
    id: "mock-lastname-1",
    allowMultiple: false, // Override for test
  },
  VRCNUM: {
    ...findBaseSearchFieldByName("VRCNUM")!,
    value: "123456789",
    id: "mock-vrcnum-1",
  },

  // Number fields
  houseNum: {
    ...findBaseSearchFieldInCompound("address", "houseNum")!,
    value: 123,
    id: "mock-housenum-1",
  },
  electionDistrict: {
    ...findBaseSearchFieldInCompound("district", "electionDistrict")!,
    value: 1,
    id: "mock-electiondistrict-1",
  },

  // Dropdown fields
  party: {
    ...findBaseSearchFieldByName("party")!,
    value: "DEM",
    id: "mock-party-1",
    allowMultiple: false, // Override for test
  },
  zipCode: {
    ...findBaseSearchFieldByName("zipCode")!,
    value: "10001",
    id: "mock-zipcode-1",
  },
  countyLegDistrict: {
    ...findBaseSearchFieldInCompound("district", "countyLegDistrict")!,
    value: "1",
    id: "mock-countylegdistrict-1",
  },

  // Date fields
  DOB: {
    ...findBaseSearchFieldByName("DOB")!,
    value: new Date("1990-01-01"),
    id: "mock-dob-1",
  },

  // Boolean fields
  hasEmail: {
    ...findBaseSearchFieldInCompound("additionalCriteria", "hasEmail")!,
    value: true,
    id: "mock-hasemail-1",
  },
  hasPhone: {
    ...findBaseSearchFieldInCompound("additionalCriteria", "hasPhone")!,
    value: false,
    id: "mock-hasphone-1",
  },

  // Street fields
  street: {
    ...findBaseSearchFieldInCompound("address", "street")!,
    value: "Main St",
    id: "mock-street-1",
    allowMultiple: false, // Override for test
  },

  // City/Town fields
  city: {
    ...findBaseSearchFieldInCompound("cityTown", "city")!,
    value: "New York",
    id: "mock-city-1",
  },

  // Empty field
  empty: {
    ...EMPTY_FIELD,
    value: "",
    id: "mock-empty-1",
  },
};

// Compound field mocks using real SEARCH_FIELDS definitions
export const mockCompoundFields = {
  name: {
    ...findCompoundSearchFieldByName("name")!,
    fields: [mockSearchFields.firstName, mockSearchFields.lastName],
    id: "mock-compound-name-1",
  },
  address: {
    ...findCompoundSearchFieldByName("address")!,
    fields: [mockSearchFields.houseNum, mockSearchFields.street],
    id: "mock-compound-address-1",
  },
  cityTown: {
    ...findCompoundSearchFieldByName("cityTown")!,
    fields: [mockSearchFields.city],
    id: "mock-compound-citytown-1",
  },
  district: {
    ...findCompoundSearchFieldByName("district")!,
    fields: [
      mockSearchFields.countyLegDistrict,
      {
        ...findBaseSearchFieldInCompound("district", "stateAssmblyDistrict")!,
        value: "1",
        id: "mock-stateassemblydistrict-1",
      },
      {
        ...findBaseSearchFieldInCompound("district", "stateSenateDistrict")!,
        value: "1",
        id: "mock-statesenatedistrict-1",
      },
      mockSearchFields.electionDistrict,
    ],
    id: "mock-compound-district-1",
  },
  additionalCriteria: {
    ...findCompoundSearchFieldByName("additionalCriteria")!,
    fields: [
      mockSearchFields.hasEmail,
      {
        ...findBaseSearchFieldInCompound(
          "additionalCriteria",
          "hasInvalidEmail",
        )!,
        value: false,
        id: "mock-hasinvalidemail-1",
      },
      mockSearchFields.hasPhone,
    ],
    id: "mock-compound-additionalcriteria-1",
  },
};
