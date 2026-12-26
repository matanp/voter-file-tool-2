/* eslint-disable no-var */
// Global type declarations for Jest mocks
import type { PrismaClient } from "@prisma/client";
import type { DeepMockProxy } from "jest-mock-extended";
import type { MockedFunction } from "jest-mock";
import type { Session } from "next-auth";

// Infer types of value exports without importing them as values
import type { auth } from "~/auth";
type AuthFn = typeof auth;

declare global {
  var mockPrisma: DeepMockProxy<PrismaClient>;
  var mockAuth: MockedFunction<() => Promise<Session | null>>;
}

export {};
