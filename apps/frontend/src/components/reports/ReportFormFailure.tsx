import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";

/** In a full-page report form: why its report couldn't be generated. */
export function ReportFormFailure({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>Couldn&apos;t generate the report</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
