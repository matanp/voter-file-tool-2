import { RecordsList } from "./RecordsList";
import prisma from "~/lib/prisma";
import { VoterDataNotLoaded } from "~/components/ui/VoterDataNotLoaded";

export const dynamic = "force-dynamic";

const RecordSearch: React.FC = async () => {
  const dropdownList = await prisma.dropdownLists.findFirst();

  if (!dropdownList) {
    return <VoterDataNotLoaded />;
  }

  return (
    <div className="w-full">
      <RecordsList dropdownList={dropdownList} />
    </div>
  );
};

export default RecordSearch;
