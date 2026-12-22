import React from "react";
import AdminPageAccessDenied from "~/components/admin/AdminPageAccessDenied";
import { getAdminPageAccess } from "~/lib/getAdminPageAccess";
import prisma from "~/lib/prisma";
import { CitySpellings } from "./CitySpellings";

export const dynamic = "force-dynamic";

const CitySpellingsPage = async () => {
  const access = await getAdminPageAccess();
  if (!access.ok) {
    return <AdminPageAccessDenied />;
  }

  const [lists, counts, aliases] = await Promise.all([
    prisma.dropdownLists.findFirst({ select: { city: true } }),
    prisma.voterRecord.groupBy({ by: ["city"], _count: { _all: true } }),
    prisma.voterValueAlias.findMany({ where: { field: "city" } }),
  ]);
  const votersByCity = new Map(
    counts.map((row) => [row.city, row._count._all]),
  );
  const cities = (lists?.city ?? []).map((name) => ({
    name,
    voters: votersByCity.get(name) ?? 0,
  }));

  return (
    <div className="w-full p-6">
      <h1 className="primary-header mb-2">City Spellings</h1>
      <p className="mb-6 max-w-2xl text-sm text-muted-foreground">
        The voter file spells some cities more than one way. Group the spellings
        that mean the same place, and a search for the city finds voters under
        all of them. Voter records and reports keep the original spelling.
      </p>
      <CitySpellings cities={cities} initialAliases={aliases} />
    </div>
  );
};

export default CitySpellingsPage;
