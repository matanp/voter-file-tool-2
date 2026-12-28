const nextJest = require("next/jest");

const createJestConfig = nextJest({
  // Provide the path to your Next.js app to load next.config.js and .env files
  dir: "./",
});

/** @type {import('jest').Config} */
const config = {
  // Use jsdom as default environment for frontend tests
  testEnvironment: "jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  globalSetup: "<rootDir>/jest.globalSetup.cjs",
  testMatch: ["**/__tests__/**/*.[jt]s?(x)", "**/?(*.)+(spec|test).[jt]s?(x)"],
  testPathIgnorePatterns: [
    "<rootDir>/.next/",
    "<rootDir>/node_modules/",
    "<rootDir>/dist/",
    "<rootDir>/src/__tests__/utils/",
    "<rootDir>/src/__tests__/types/",
    "<rootDir>/src/__tests__/__mocks__/",
    "\\.pg\\.integration\\.test\\.ts$",
  ],
  modulePathIgnorePatterns: ["<rootDir>/\\.next[^/]*/"],
  moduleNameMapper: {
    // Its CommonJS build has an `import()`, which Jest can't run. Jest transforms this one.
    "^@react-email/render$":
      "<rootDir>/node_modules/@react-email/render/dist/node/index.mjs",
    // TypeScript path aliases
    "^~/(.*)$": "<rootDir>/src/$1",
    "^@/(.*)$": "<rootDir>/src/$1",

    // CSS modules and stylesheets
    "\\.module\\.(css|scss|sass)$": "identity-obj-proxy",
    "\\.(css|scss|sass)$": "identity-obj-proxy",

    // Static assets
    "\\.(png|jpg|jpeg|gif|svg|woff|woff2|eot|ttf|otf)$":
      "<rootDir>/__mocks__/fileMock.cjs",
  },
  collectCoverageFrom: [
    "src/**/*.{js,jsx,ts,tsx}",
    "!src/**/*.d.ts",
    "!src/**/*.stories.{js,jsx,ts,tsx}",
    "!src/**/index.{js,jsx,ts,tsx}",
  ],
  coverageDirectory: "coverage",
  coverageReporters: ["text", "lcov", "html"],
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json"],
};

// createJestConfig is exported this way to ensure that next/jest can load the Next.js config which is async
module.exports = async () => {
  const jestConfig = await createJestConfig(config)();
  return {
    ...jestConfig,
    transformIgnorePatterns: jestConfig.transformIgnorePatterns.map((pattern) =>
      pattern.startsWith("/node_modules/")
        ? `^(?!.*/@react-email/render/).*${pattern}`
        : pattern,
    ),
  };
};
