module.exports = {
  clearMocks: true,
  transform: { '^.+\\.ts$': '<rootDir>/test/typescript-transformer.js' },
  moduleNameMapper: {
    '^astronomia/data/(.*)$': '<rootDir>/../node_modules/astronomia/lib/data/$1.cjs',
    '^@prisma/client$': '<rootDir>/test/prisma-client.mock.js',
  },
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.test.js'],
};
