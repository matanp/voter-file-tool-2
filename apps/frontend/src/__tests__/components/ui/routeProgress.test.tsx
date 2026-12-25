import React, { use, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  ProgressLink,
  RouteProgressProvider,
} from "~/components/ui/route-progress";

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));

// Next's Link needs its app router to call onNavigate; this keeps that contract.
jest.mock("next/link", () => ({
  __esModule: true,
  default: ({
    onNavigate,
    ...props
  }: React.ComponentProps<"a"> & {
    onNavigate?: (event: { preventDefault: () => void }) => void;
  }) => (
    <a
      {...props}
      onClick={(event) => {
        event.preventDefault();
        onNavigate?.({ preventDefault: () => undefined });
      }}
    />
  ),
}));

let showNextPage: () => void;

/** Suspends on push until the next page is ready, as the app router does. */
function Router() {
  const [page, setPage] = useState<Promise<string> | null>(null);
  const [menuOpen, setMenuOpen] = useState(true);
  mockPush.mockImplementation(() =>
    setPage(new Promise((resolve) => (showNextPage = () => resolve("Users")))),
  );
  return (
    <>
      {menuOpen && (
        <div onClick={() => setMenuOpen(false)}>
          <ProgressLink href="/admin/users">Users link</ProgressLink>
        </div>
      )}
      <p>{page ? use(page) : "Audit"}</p>
    </>
  );
}

it("shows the bar until the page opens, even after the clicked link unmounts", async () => {
  render(
    <RouteProgressProvider>
      <Router />
    </RouteProgressProvider>,
  );
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();

  await act(async () => {
    fireEvent.click(screen.getByRole("link", { name: "Users link" }));
    await Promise.resolve();
  });
  expect(mockPush).toHaveBeenCalledWith("/admin/users");
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(
    screen.getByRole("progressbar", { name: "Loading page" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Audit")).toBeInTheDocument();

  await act(async () => {
    showNextPage();
    await Promise.resolve();
  });
  expect(screen.getByText("Users")).toBeInTheDocument();
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
});
