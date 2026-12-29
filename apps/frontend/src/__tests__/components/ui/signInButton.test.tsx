import { fireEvent, render, screen } from "@testing-library/react";

const mockSignIn = jest.fn<Promise<undefined>, unknown[]>(() =>
  Promise.resolve(undefined),
);

jest.mock("next-auth/react", () => ({
  useSession: () => ({ data: null, status: "unauthenticated" }),
  signIn: (...args: unknown[]) => mockSignIn(...args),
  signOut: jest.fn(),
}));

import { SignInButton } from "~/components/ui/signInButton";

describe("SignInButton", () => {
  it("goes straight to Google, not to the Auth.js provider page", () => {
    render(<SignInButton />);

    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    expect(mockSignIn).toHaveBeenCalledTimes(1);
    expect(mockSignIn).toHaveBeenCalledWith("google", { callbackUrl: "/" });
  });
});
