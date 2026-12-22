/** Postgres integration tests: `pnpm test:pg`. Needs POSTGRES_PRISMA_URL_TEST (local, *_test). */
const base = require("./jest.config.cjs");

/** @type {import('jest').Config} */
module.exports = {
  ...base,
  testMatch: ["**/__tests__/**/*.pg.integration.test.ts"],
  testPathIgnorePatterns: ["/node_modules/", "/dist/"],
  maxWorkers: 1,
};
