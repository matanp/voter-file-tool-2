"use client";

import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  RECORD_SEARCH_FIRST_NAME_PARAM,
  RECORD_SEARCH_LAST_NAME_PARAM,
} from "~/lib/recordSearchUrl";

/**
 * "Find a voter": a GET form into Voters, which reads the names from the URL
 * and runs the search. Works without client JavaScript; with it, blank names
 * stay out of the URL, so an empty submit just opens Voters.
 */
export function VoterQuickSearch() {
  const router = useRouter();
  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === "string" && value.trim() !== "") {
        params.set(key, value.trim());
      }
    }
    const query = params.toString();
    router.push(query ? `/recordsearch?${query}` : "/recordsearch");
  };
  return (
    <form
      action="/recordsearch"
      method="get"
      onSubmit={handleSubmit}
      role="search"
      aria-label="Find a voter"
      className="flex gap-2"
    >
      <label className="sr-only" htmlFor="home-first-name">
        First name
      </label>
      <Input
        id="home-first-name"
        name={RECORD_SEARCH_FIRST_NAME_PARAM}
        placeholder="First name"
        autoComplete="off"
        className="min-w-0 flex-1"
      />
      <label className="sr-only" htmlFor="home-last-name">
        Last name
      </label>
      <Input
        id="home-last-name"
        name={RECORD_SEARCH_LAST_NAME_PARAM}
        placeholder="Last name"
        autoComplete="off"
        className="min-w-0 flex-1"
      />
      <Button type="submit" className="shrink-0 gap-1.5 px-3">
        <Search className="h-4 w-4" aria-hidden />
        <span className="sr-only sm:not-sr-only">Find voter</span>
      </Button>
    </form>
  );
}
