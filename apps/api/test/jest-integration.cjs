/** @type {import('jest').Config} */
module.exports = {
  rootDir: '..',
  testEnvironment: 'node',
  testRegex: 'test/.*\\.integration\\.spec\\.ts$',
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }],
  },
  testTimeout: 30_000,
  setupFiles: ['<rootDir>/test/env.setup.cjs'],
  globalSetup: '<rootDir>/test/global-setup.cjs',
  clearMocks: true,
};
