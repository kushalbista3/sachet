/** @type {import('jest').Config} */
export default {
  testEnvironment: 'node',
  testTimeout: 120000,
  testPathIgnorePatterns: ['/helpers/'],
  roots: ['<rootDir>/test'],
  extensionsToTreatAsEsm: ['.ts'],
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true, tsconfig: '<rootDir>/tsconfig.test.json' }],
  },
};
