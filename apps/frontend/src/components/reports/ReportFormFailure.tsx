import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { reportFailureTitle } from "./unstartedReports";

/** In a full-page report form: why its report couldn't be generated. */
export function ReportFormFailure({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{reportFailureTitle(message)}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
