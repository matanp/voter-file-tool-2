import { PRODUCT_NAME } from "~/lib/branding";
import { SignInButton } from "~/components/ui/signInButton";

/** What a signed-out visitor sees at `/`: the name, one sentence, and Sign in. */
export function SignedOutHero() {
  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center sm:py-24">
      <h1 className="text-2xl font-semibold text-foreground">{PRODUCT_NAME}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Voter lookup, committee rosters and reports for county committee
        Leaders and Admins.
      </p>
      <div className="mt-6 flex justify-center">
        <SignInButton />
      </div>
    </div>
  );
}
