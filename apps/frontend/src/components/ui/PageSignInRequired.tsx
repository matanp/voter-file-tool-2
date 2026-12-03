"use client";

import { LogIn } from "lucide-react";

import { SignInButton } from "./signInButton";
import { StatusPanel } from "./status-panel";

/** Client sign-in prompt for server pages that gate data before rendering. */
export default function PageSignInRequired() {
  return (
    <StatusPanel
      icon={LogIn}
      title="Sign in to continue"
      action={<SignInButton />}
    >
      You need to be signed in to see this page.
    </StatusPanel>
  );
}
