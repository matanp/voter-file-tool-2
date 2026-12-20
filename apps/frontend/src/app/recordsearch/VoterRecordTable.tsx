import { type VoterRecord } from "@prisma/client";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "~/components/ui/popover";
import { Button } from "~/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { VoterCard } from "./VoterCard";
import { EllipsisVertical } from "~/components/icons/ellipsisVertical";
import { fields, type FieldName } from "./fieldsConfig";
import { formatCalendarDateNumeric } from "~/lib/dateUtils";
import { fullName } from "~/lib/voterSummary";
import { currentPage, track } from "~/lib/analytics";

interface VoterRecordTableProps {
  records: VoterRecord[];
  fieldsList: FieldName[];
  fullWidth?: boolean;
  compactView?: boolean;
  extraHeaders?: Array<string>;
  seeMoreDetailsText?: string;
  extraContent?: (record: VoterRecord) => React.ReactNode;
}

/** The details button's accessible name, distinct for voters who share a name. */
function detailsLabel(record: VoterRecord, text: string): string {
  const born = record.DOB
    ? `, born ${formatCalendarDateNumeric(record.DOB)}`
    : "";
  return `${text} for ${fullName(record)}${born}`;
}

/**
 * Voters as table rows with a column of the caller's own controls
 * (`extraContent`). For a plain list of voters use `VoterResultList`.
 */
export const VoterRecordTable: React.FC<VoterRecordTableProps> = ({
  records,
  extraContent,
  fieldsList,
  fullWidth,
  compactView,
  extraHeaders,
  seeMoreDetailsText = "See more details",
}) => {
  return (
    <div>
      <Table
        id="voter-record-table"
        className={`${!fullWidth && "max-w-[80vw]  table-fixed"}`}
      >
        <TableHeader>
          <TableRow>
            <TableHead className="w-[24ch]">Name</TableHead>
            {fieldsList.map((fieldName: FieldName) => {
              const field = fields.find((field) => field.name === fieldName);
              if (!field) {
                return null;
              }
              return (
                <TableHead key={field.name} className={field.size}>
                  {field.head}
                </TableHead>
              );
            })}
            {extraHeaders?.map((header: string) => (
              <TableHead key={header}>{header}</TableHead>
            ))}
            <TableHead className="text-right"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.map((record) => {
            return (
              <TableRow key={record.VRCNUM}>
                <TableCell className="font-medium">
                  {`${record.firstName} ${record.lastName}`}
                </TableCell>
                {fieldsList.map((fieldName: FieldName) => {
                  const field = fields.find(
                    (field) => field.name === fieldName,
                  );
                  if (!field) {
                    return null;
                  }
                  return (
                    <TableCell key={field.name}>
                      {field.value(record)}
                    </TableCell>
                  );
                })}
                {extraContent && <TableCell>{extraContent(record)}</TableCell>}
                <TableCell className="text-right">
                  <Popover
                    onOpenChange={(open) => {
                      if (open) {
                        track("voter_details_opened", { from: currentPage() });
                      }
                    }}
                  >
                    <PopoverTrigger asChild>
                      {compactView ? (
                        <Button
                          variant="outline"
                          aria-label={detailsLabel(record, seeMoreDetailsText)}
                        >
                          <EllipsisVertical />
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          className="font-light"
                          aria-label={detailsLabel(record, seeMoreDetailsText)}
                        >
                          {seeMoreDetailsText}
                        </Button>
                      )}
                    </PopoverTrigger>
                    <PopoverContent
                      aria-label={`Details for ${fullName(record)}`}
                      className="mr-2 max-h-[var(--radix-popover-content-available-height)] w-96 max-w-[calc(100vw-1rem)] overflow-y-auto p-0 shadow-lg"
                    >
                      <VoterCard record={record} />
                    </PopoverContent>
                  </Popover>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
};
