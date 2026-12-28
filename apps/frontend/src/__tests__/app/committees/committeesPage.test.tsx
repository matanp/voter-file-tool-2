/**
 * @jest-environment node
 *
 * `/committees` inside its route loading screen, streamed the way Next.js
 * serves it: `loading.tsx` is the fallback of a boundary around the page.
 */
import { Writable } from "node:stream";
import { Suspense } from "react";
import { renderToPipeableStream } from "react-dom/server";
import { PrivilegeLevel } from "@prisma/client";

import CommitteesLoading from "~/app/committees/loading";
import CommitteesPage from "~/app/committees/page";
import { loadWorkspaceSeed } from "~/app/committees/workspace/loadWorkspaceSeed";
import type { CommitteeWorkspaceSeed } from "~/app/committees/workspace/workspaceSeed";
import { mockAuthSession, prismaMock } from "../../utils/mocks";
import { createMockCommitteeTerm, createMockSession } from "../../utils/testUtils";

jest.mock("~/app/committees/workspace/loadWorkspaceSeed", () => ({
  loadWorkspaceSeed: jest.fn(),
}));
jest.mock("~/app/committees/workspace/CommitteeWorkspace", () => ({
  CommitteeWorkspace: ({ termLabel, seed }: { termLabel: string; seed: unknown }) => (
    <main>{`Workspace for ${termLabel}, ${seed ? "seeded" : "no seed"}`}</main>
  ),
}));

const count = (html: string, text: string) => html.split(text).length - 1;

it("shows the loading screen once, then the workspace with its seed", async () => {
  mockAuthSession(
    createMockSession({ user: { privilegeLevel: PrivilegeLevel.Admin } }),
  );
  prismaMock.committeeTerm.findFirst.mockResolvedValue(
    createMockCommitteeTerm({ label: "2024–2026" }),
  );
  let sendSeed: (seed: CommitteeWorkspaceSeed) => void = () => undefined;
  jest.mocked(loadWorkspaceSeed).mockReturnValue(
    new Promise((resolve) => {
      sendSeed = resolve;
    }),
  );

  let html = "";
  let sent: () => void = () => undefined;
  const firstChunk = new Promise<void>((resolve) => {
    sent = resolve;
  });
  const finished = new Promise<void>((resolve, reject) => {
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        html += chunk.toString();
        sent();
        done();
      },
      final(done) {
        done();
        resolve();
      },
    });
    const { pipe } = renderToPipeableStream(
      // React holds back a stream whose root is itself a waiting boundary.
      <div>
        <Suspense fallback={<CommitteesLoading />}>
          <CommitteesPage searchParams={Promise.resolve({ committee: ["3", "4"] })} />
        </Suspense>
      </div>,
      { onShellReady: () => pipe(sink), onError: reject },
    );
  });

  // The seed is still loading, so only the loading screen can be out.
  await firstChunk;
  expect(count(html, "Loading committees")).toBe(1);
  expect(html).not.toContain("Workspace for");

  sendSeed({ grid: null, detail: null } as unknown as CommitteeWorkspaceSeed);
  await finished;

  expect(count(html, "Loading committees")).toBe(1);
  expect(html).toContain("Workspace for 2024–2026, seeded");
  expect(loadWorkspaceSeed).toHaveBeenCalledWith(
    expect.objectContaining({
      url: expect.objectContaining({ committeeId: 3 }) as unknown,
    }),
  );
});
