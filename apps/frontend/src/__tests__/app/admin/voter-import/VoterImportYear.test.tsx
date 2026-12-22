import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { VoterImport } from "~/app/admin/voter-import/VoterImport";

const mockUpload = jest.fn();
jest.mock("~/hooks/useFileUpload", () => ({
  useFileUpload: () => ({
    file: new File(["x"], "voters.txt"),
    fileKey: null,
    isUploading: false,
    error: null,
    setFile: jest.fn(),
    upload: mockUpload,
    reset: jest.fn(),
  }),
}));

it.each([-2, 2])(
  "refuses a year %i away from this one before the upload",
  (offset) => {
    render(<VoterImport />);
    fireEvent.change(screen.getByLabelText("Import Name"), {
      target: { value: "Test import" },
    });
    fireEvent.change(screen.getByLabelText("Year"), {
      target: { value: String(new Date().getFullYear() + offset) },
    });
    const form = screen
      .getByRole("button", { name: /Upload and Import/ })
      .closest("form")!;
    // Skips the browser's own min and max check, which would stop a click first.
    fireEvent.submit(form);

    expect(
      screen.getByText("Year must be last year, this year or next year"),
    ).toBeInTheDocument();
    expect(mockUpload).not.toHaveBeenCalled();
  },
);
