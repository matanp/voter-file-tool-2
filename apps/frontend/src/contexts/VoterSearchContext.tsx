"use client";
import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
} from "react";
import type { SearchField } from "~/types/searchFields";
import { extractFieldNamesFromSearchQuery } from "~/lib/searchFieldUtils";
import type { FieldName } from "~/app/recordsearch/fieldsConfig";
import type { SearchQueryField } from "@voter-file-tool/shared-validators";

interface VoterSearchContextType {
  flattenedSearchQuery: SearchQueryField[];
  fieldsList: FieldName[];
  setSearchQuery: (
    query: SearchField[],
    flattenedQuery: SearchQueryField[],
  ) => void;
  clearSearchQuery: () => void;
}

const VoterSearchContext = createContext<VoterSearchContextType | undefined>(
  undefined,
);

export const useVoterSearch = () => {
  const context = useContext(VoterSearchContext);
  if (context === undefined) {
    throw new Error("useVoterSearch must be used within a VoterSearchProvider");
  }
  return context;
};

interface VoterSearchProviderProps {
  children: React.ReactNode;
}

export const VoterSearchProvider: React.FC<VoterSearchProviderProps> = ({
  children,
}) => {
  const [flattenedSearchQuery, setFlattenedSearchQuery] = useState<
    SearchQueryField[]
  >([]);
  const [fieldsList, setFieldsList] = useState<FieldName[]>([]);

  const setSearchQuery = useCallback(
    (query: SearchField[], flattenedQuery: SearchQueryField[]) => {
      setFlattenedSearchQuery(flattenedQuery);
      const extractedFields = extractFieldNamesFromSearchQuery(query);
      setFieldsList(extractedFields);
    },
    [],
  );

  const clearSearchQuery = useCallback(() => {
    setFlattenedSearchQuery([]);
    setFieldsList([]);
  }, []);

  const value = useMemo(
    () => ({
      flattenedSearchQuery,
      fieldsList,
      setSearchQuery,
      clearSearchQuery,
    }),
    [
      clearSearchQuery,
      flattenedSearchQuery,
      setSearchQuery,
      fieldsList,
    ],
  );

  return (
    <VoterSearchContext.Provider value={value}>
      {children}
    </VoterSearchContext.Provider>
  );
};
