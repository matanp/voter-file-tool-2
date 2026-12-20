import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { warningText } from "./PendingSubmissionItem";

/** A submission's eligibility warnings, as the Requests and Meetings rows show them. */
export function EligibilityWarningsAlert({
  warnings,
}: {
  warnings: readonly unknown[];
}) {
  if (warnings.length === 0) return null;
  return (
    // Not the default role="alert": Meetings adds these rows after the page has
    // loaded, so each one would interrupt a screen reader.
    <Alert role="note" variant="warning" className="mt-1 p-3">
      <AlertTitle>Eligibility warnings</AlertTitle>
      <AlertDescription>
        <ul className="mt-1 list-inside list-disc text-sm">
          {warnings.map((w, i) => (
            <li key={i}>{warningText(w)}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
