"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { VoterValueAlias } from "@prisma/client";
import { Button } from "~/components/ui/button";
import { ComboboxDropdown } from "~/components/ui/ComboBox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { useToast } from "~/components/ui/use-toast";
import { useApiDelete, useApiMutation } from "~/hooks/useApiMutation";
import { readableErrorMessage } from "~/lib/apiError";

type City = { name: string; voters: number };
type Alias = Pick<VoterValueAlias, "id" | "variant" | "preferred">;

interface CitySpellingsProps {
  cities: City[];
  initialAliases: Alias[];
}

const byName = (a: City, b: City) => a.name.localeCompare(b.name);

const toItem = ({ name, voters }: City) => ({
  value: name,
  label: `${name} (${voters.toLocaleString("en-US")})`,
});

export function CitySpellings({ cities, initialAliases }: CitySpellingsProps) {
  const { toast } = useToast();
  const router = useRouter();
  const [aliases, setAliases] = useState<Alias[]>(initialAliases);
  const [variant, setVariant] = useState("");
  const [preferred, setPreferred] = useState("");

  const addAlias = useApiMutation<
    Alias,
    { field: "city"; variant: string; preferred: string }
  >("/api/admin/valueAliases", "POST", {
    onSuccess: (created) => {
      setAliases((prev) => [...prev, created]);
      setVariant("");
      setPreferred("");
      toast({ title: "Spelling grouped", variant: "success" });
      // The sidebar prefetches this page, so leaving and coming back could
      // otherwise show the groups as they were before the change.
      router.refresh();
    },
    onError: (error) =>
      toast({
        title: "Couldn't group the spellings",
        description: readableErrorMessage(error),
        variant: "destructive",
      }),
  });

  const removeAlias = useApiDelete<{ id: number }>("/api/admin/valueAliases", {
    onSuccess: ({ id }) => {
      setAliases((prev) => prev.filter((alias) => alias.id !== id));
      toast({ title: "Spelling separated", variant: "success" });
      router.refresh();
    },
    onError: (error) =>
      toast({
        title: "Couldn't separate the spelling",
        description: readableErrorMessage(error),
        variant: "destructive",
      }),
  });

  const sorted = [...cities].sort(byName);
  const aliasByVariant = new Map(aliases.map((a) => [a.variant, a]));
  const preferredNames = new Set(aliases.map((a) => a.preferred));
  const mainCities = sorted.filter((c) => !aliasByVariant.has(c.name));
  // A spelling that already heads a group can't join another one.
  const variantItems = mainCities
    .filter((c) => !preferredNames.has(c.name) && c.name !== preferred)
    .map(toItem);
  const preferredItems = mainCities
    .filter((c) => c.name !== variant)
    .map(toItem);
  const busy = addAlias.loading || removeAlias.loading;

  // The hook's onError has already told the user.
  const handleAdd = () =>
    addAlias
      .mutate({ field: "city", variant, preferred })
      .catch(() => undefined);
  const handleRemove = (id: number) =>
    removeAlias
      .mutate(undefined, `/api/admin/valueAliases/${id}`)
      .catch(() => undefined);

  return (
    <div className="max-w-2xl space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <ComboboxDropdown
          items={variantItems}
          initialValue={variant}
          displayLabel="Select spelling"
          onSelect={setVariant}
          ariaLabel="Spelling to group"
        />
        <span className="text-sm">means the same as</span>
        <ComboboxDropdown
          items={preferredItems}
          initialValue={preferred}
          displayLabel="Select city"
          onSelect={setPreferred}
          ariaLabel="City it means"
        />
        <Button
          type="button"
          onClick={handleAdd}
          disabled={!variant || !preferred || busy}
          aria-busy={addAlias.loading}
        >
          Group
        </Button>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>City</TableHead>
            <TableHead className="text-right">Voters</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {mainCities.flatMap((city) => [
            <TableRow key={city.name}>
              <TableCell className="whitespace-pre-wrap font-medium">
                {city.name}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {city.voters.toLocaleString("en-US")}
              </TableCell>
              <TableCell />
            </TableRow>,
            ...sorted.flatMap((spelling) => {
              const alias = aliasByVariant.get(spelling.name);
              if (alias?.preferred !== city.name) return [];
              return [
                <TableRow key={spelling.name}>
                  <TableCell className="pl-8 text-muted-foreground">
                    also{" "}
                    <span className="whitespace-pre-wrap">{spelling.name}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {spelling.voters.toLocaleString("en-US")}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleRemove(alias.id)}
                      aria-label={`Separate ${spelling.name} from ${city.name}`}
                    >
                      Separate
                    </Button>
                  </TableCell>
                </TableRow>,
              ];
            }),
          ])}
        </TableBody>
      </Table>
    </div>
  );
}
