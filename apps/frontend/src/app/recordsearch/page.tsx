import { RecordsList } from "./RecordsList";
import prisma from "~/lib/prisma";
import { VoterDataNotLoaded } from "~/components/ui/VoterDataNotLoaded";

export const dynamic = "force-dynamic";

const RecordSearch: React.FC = async () => {
  const [dropdownList, cityAliases] = await Promise.all([
    prisma.dropdownLists.findFirst(),
    prisma.voterValueAlias.findMany({
      where: { field: "city" },
      select: { variant: true },
    }),
  ]);

  if (!dropdownList) {
    return <VoterDataNotLoaded />;
  }

  // Searching the preferred spelling finds its variants, so they aren't offered.
  const variants = new Set(cityAliases.map((alias) => alias.variant));
  const city = dropdownList.city.filter((value) => !variants.has(value));

  return (
    <div className="w-full">
      <RecordsList dropdownList={{ ...dropdownList, city }} />
    </div>
  );
};

export default RecordSearch;
