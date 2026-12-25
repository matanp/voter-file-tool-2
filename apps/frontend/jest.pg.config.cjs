const nextJest = require("next/jest");

const createJestConfig = nextJest({
  dir: "./",
});

/** @type {import('jest').Config} */
const config = {
  testEnvironment: "node",
  setupFiles: ["<rootDir>/jest.pg.env.cjs"],
  setupFilesAfterEnv: [],
  testMatch: ["<rootDir>/src/__tests__/**/*.pg.integration.test.ts"],
  modulePathIgnorePatterns: ["<rootDir>/\\.next[^/]*/"],
  maxWorkers: 1,
  moduleNameMapper: {
    "^~/(.*)$": "<rootDir>/src/$1",
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json"],
};

// next/jest builds its own transformIgnorePatterns, so this replaces them afterwards.
// next-auth and what it imports ship only ES modules, which Jest can't load untransformed.
module.exports = async () => ({
  ...(await createJestConfig(config)()),
  transformIgnorePatterns: [
    "/node_modules/(?!.*(next-auth|@auth|jose|oauth4webapi|preact))",
  ],
});
