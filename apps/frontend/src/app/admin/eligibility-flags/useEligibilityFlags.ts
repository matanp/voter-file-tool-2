"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useToast } from "~/components/ui/use-toast";
import type { EligibilityFlagsResponse } from "./eligibilityFlagModel";

/**
 * Loads the first `limit` flags for a filter query string, and again on
 * `reload`. While a new query loads, `data` is still the last answer; only the
 * latest request's answer is used, so a slow one can't replace a newer one.
 */
export function useEligibilityFlags(
  filterQuery: string,
  limit: number,
): {
  /** Null until a request has succeeded. */
  data: EligibilityFlagsResponse | null;
  loading: boolean;
  /** The latest request failed. */
  failed: boolean;
  /** `data` answers these filters, not earlier ones. */
  dataIsCurrent: boolean;
  reload: () => void;
} {
  const { toast } = useToast();
  const [answer, setAnswer] = useState<{
    filterQuery: string;
    data: EligibilityFlagsResponse;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const latestRequest = useRef(0);

  const [generation, setGeneration] = useState(0);
  // Not a direct load: a caller holding an old `reload` still gets this query.
  const reload = useCallback(() => setGeneration((n) => n + 1), []);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    try {
      const response = await fetch(
        `/api/admin/eligibility-flags?${filterQuery}&limit=${limit}`,
      );
      if (!response.ok) {
        throw new Error(`Failed to fetch flags (${response.status})`);
      }
      const data = (await response.json()) as EligibilityFlagsResponse;
      if (request !== latestRequest.current) return;
      setAnswer({ filterQuery, data });
      setFailed(false);
    } catch (error) {
      if (request !== latestRequest.current) return;
      setFailed(true);
      toast({
        title: "Couldn't load eligibility flags",
        description:
          error instanceof Error ? error.message : "Failed to fetch flags",
        variant: "destructive",
      });
    }
    setLoading(false);
  }, [filterQuery, limit, toast]);

  useEffect(() => {
    void load();
    const requests = latestRequest;
    return () => {
      // Drops the answer if the page has gone or the query has changed.
      requests.current++;
    };
  }, [load, generation]);

  return {
    data: answer?.data ?? null,
    loading,
    failed,
    dataIsCurrent: answer?.filterQuery === filterQuery,
    reload,
  };
}
