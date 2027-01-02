"use client";

import React, { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Loader2 } from "lucide-react";
import { useFileUpload } from "~/hooks/useFileUpload";
import { useGenerateReport } from "~/hooks/useGenerateReport";

export type PresignedUploadReportFormSpec = {
  title: string;
  nameField: {
    id: string;
    label: string;
    placeholder: string;
    requiredError: string;
  };
  fileField: {
    id: string;
    label: string;
    accept: string;
    chooseLabel: string;
    requiredError: string;
    readyMessage: string;
  };
  upload: { endpoint: string; maxSize: number };
  submit: {
    idleLabel: string;
    generatingLabel: string;
    successMessage: string;
  };
  buildPayload: (ctx: {
    name: string;
    fileKey: string;
    fileName: string;
  }) => Record<string, unknown>;
};

type PresignedUploadReportFormProps = {
  spec: PresignedUploadReportFormSpec;
  renderExtraFields?: () => React.ReactNode;
  validateExtra?: () => string | null;
  extendPayload?: (base: Record<string, unknown>) => Record<string, unknown>;
  onSuccessReset?: () => void;
  /** Called when /api/generateReport refuses or fails; the form shows the error itself. */
  onSubmitError?: () => void;
};

/** Shared admin form for presigned S3 upload followed by /api/generateReport. */
export function PresignedUploadReportForm({
  spec,
  renderExtraFields,
  validateExtra,
  extendPayload,
  onSuccessReset,
  onSubmitError,
}: PresignedUploadReportFormProps) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fileUpload = useFileUpload({
    endpoint: spec.upload.endpoint,
    maxSize: spec.upload.maxSize,
  });

  const generateReportMutation = useGenerateReport<
    Record<string, unknown>,
    { reportId?: string }
  >({
    onSuccess: () => {
      setSuccess(spec.submit.successMessage);
      setName("");
      onSuccessReset?.();
      fileUpload.reset();
    },
    onError: (err) => {
      setError(err.message);
      onSubmitError?.();
    },
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    fileUpload.setFile(e.target.files?.[0] ?? null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!name.trim()) {
      setError(spec.nameField.requiredError);
      return;
    }
    if (!fileUpload.file) {
      setError(spec.fileField.requiredError);
      return;
    }

    const extraError = validateExtra?.();
    if (extraError) {
      setError(extraError);
      return;
    }

    generateReportMutation.markClicked();
    try {
      const fileKey = fileUpload.fileKey ?? (await fileUpload.upload());
      const basePayload = spec.buildPayload({
        name,
        fileKey,
        fileName: fileUpload.file.name,
      });
      const payload = extendPayload ? extendPayload(basePayload) : basePayload;
      await generateReportMutation.mutate(payload);
    } catch {
      // Error already set in onError or useFileUpload
    }
  };

  const displayError = error ?? fileUpload.error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{spec.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor={spec.nameField.id}>{spec.nameField.label}</Label>
            <Input
              id={spec.nameField.id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={spec.nameField.placeholder}
              required
            />
          </div>

          {renderExtraFields?.()}

          <div className="space-y-2">
            <Label
              id={`${spec.fileField.id}-label`}
              htmlFor={spec.fileField.id}
            >
              {spec.fileField.label}
            </Label>
            <div className="relative space-y-2">
              {/* A plain <input>, not <Input>: Input's w-full/px/border classes
                  beat sr-only's 1px box, and the absolute input then spans the
                  viewport and overflows the page. `relative` keeps it inside.
                  Not `required`: the browser would focus this hidden input and
                  show its bubble there; handleSubmit reports a missing file. */}
              <input
                ref={fileInputRef}
                id={spec.fileField.id}
                type="file"
                accept={spec.fileField.accept}
                onChange={handleFileChange}
                disabled={fileUpload.isUploading}
                // The button opens it; one tab stop, not two.
                tabIndex={-1}
                className="sr-only"
              />
              <Button
                type="button"
                variant="outline"
                className="w-full justify-center"
                disabled={fileUpload.isUploading}
                // The input isn't a tab stop, so the button carries its label.
                aria-describedby={`${spec.fileField.id}-label`}
                onClick={() => fileInputRef.current?.click()}
              >
                {fileUpload.isUploading ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Uploading {fileUpload.file?.name}...
                  </>
                ) : fileUpload.fileKey ? (
                  <>
                    <span className="mr-2">✅</span>
                    {fileUpload.file?.name} (Uploaded)
                  </>
                ) : fileUpload.file ? (
                  <>
                    <span className="mr-2">📄</span>
                    {fileUpload.file.name}
                  </>
                ) : (
                  <>
                    <span className="mr-2">📁</span>
                    {spec.fileField.chooseLabel}
                  </>
                )}
              </Button>
            </div>
            {fileUpload.file &&
              !fileUpload.fileKey &&
              !fileUpload.isUploading && (
                <p className="text-sm text-muted-foreground">
                  File size:{" "}
                  {(fileUpload.file.size / 1024 / 1024).toFixed(2)} MB
                </p>
              )}
            {fileUpload.isUploading && (
              <p className="text-sm text-blue-600">Uploading file...</p>
            )}
            {fileUpload.fileKey && (
              <p className="text-sm text-green-600">
                ✓ File uploaded successfully and {spec.fileField.readyMessage}
              </p>
            )}
          </div>

          {displayError ? (
            <Alert variant="destructive">
              <AlertDescription>{displayError}</AlertDescription>
            </Alert>
          ) : null}

          {success && (
            <Alert>
              <AlertDescription>{success}</AlertDescription>
            </Alert>
          )}

          <Button
            type="submit"
            disabled={generateReportMutation.loading || fileUpload.isUploading}
            className="w-full"
          >
            {fileUpload.isUploading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Uploading...
              </>
            ) : generateReportMutation.loading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {spec.submit.generatingLabel}
              </>
            ) : (
              spec.submit.idleLabel
            )}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
