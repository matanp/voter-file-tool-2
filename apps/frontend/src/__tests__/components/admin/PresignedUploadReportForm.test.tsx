import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  PresignedUploadReportForm,
  type PresignedUploadReportFormSpec,
} from "~/components/admin/PresignedUploadReportForm";

const mockSteps: string[] = [];
jest.mock("~/hooks/useGenerateReport", () => ({
  useGenerateReport: () => ({
    loading: false,
    markClicked: () => mockSteps.push("clicked"),
    mutate: async () => mockSteps.push("requested"),
  }),
}));
jest.mock("~/hooks/useFileUpload", () => ({
  useFileUpload: () => {
    const [file, setFile] = React.useState<File | null>(null);
    return {
      file,
      setFile,
      fileKey: null,
      error: null,
      reset: () => undefined,
      upload: async () => {
        mockSteps.push("uploaded");
        return "key";
      },
    };
  },
}));

const spec: PresignedUploadReportFormSpec = {
  title: "Upload",
  nameField: {
    id: "report-name",
    label: "Report name",
    placeholder: "Name",
    requiredError: "Name required",
  },
  fileField: {
    id: "upload-file",
    label: "File",
    accept: ".csv",
    chooseLabel: "Choose file",
    requiredError: "File required",
    readyMessage: "ready",
  },
  upload: { endpoint: "/api/upload", maxSize: 1024 },
  submit: {
    idleLabel: "Generate",
    generatingLabel: "Generating",
    successMessage: "Done",
  },
  buildPayload: ({ name, fileKey }) => ({ name, fileKey }),
};

describe("PresignedUploadReportForm", () => {
  // jsdom has no layout, so guard the class contract that caused the page
  // overflow: width/padding utilities on the sr-only input override its 1px
  // box, and without a positioned ancestor it spans the viewport.
  it("keeps the hidden file input visually contained", () => {
    render(<PresignedUploadReportForm spec={spec} />);

    const input = screen.getByLabelText("File");
    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveClass("sr-only");
    expect(input).not.toHaveClass("w-full");
    expect(input).not.toHaveClass("px-3");
    expect(input).not.toHaveClass("border");
    expect(input.parentElement).toHaveClass("relative");
  });

  it("labels the choose-file button, since the input is not a tab stop", () => {
    render(<PresignedUploadReportForm spec={spec} />);

    expect(screen.getByLabelText("File")).toHaveAttribute("tabindex", "-1");
    expect(
      screen.getByRole("button", { name: /Choose file/, description: "File" }),
    ).toBeInTheDocument();
  });

  it("reports a missing file itself instead of relying on native validation", () => {
    render(<PresignedUploadReportForm spec={spec} />);

    expect(screen.getByLabelText("File")).not.toBeRequired();
    fireEvent.change(screen.getByLabelText("Report name"), {
      target: { value: "My report" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));

    expect(screen.getByText("File required")).toBeInTheDocument();
  });

  it("starts the time to ready before the upload", async () => {
    render(<PresignedUploadReportForm spec={spec} />);
    fireEvent.change(screen.getByLabelText("Report name"), {
      target: { value: "My report" },
    });
    fireEvent.change(screen.getByLabelText("File"), {
      target: { files: [new File(["x"], "a.csv")] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Generate" }));
    await waitFor(() =>
      expect(mockSteps).toEqual(["clicked", "uploaded", "requested"]),
    );
  });
});
