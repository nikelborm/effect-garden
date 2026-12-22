// @ts-check

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  packageManager: 'npm',
  reporters: ['clear-text', 'progress'],
  coverageAnalysis: 'all',
  tsconfigFile: 'tsconfig.json',
  plugins: ['@stryker-mutator/vitest-runner'],
  // Only run the spec files related to the mutated source files,
  // which for this config is exactly one spec file per mutated file.
  vitest: { related: true },
  timeoutMS: 1000,
  // concurrency 4 leaves just enough space for applications existing in
  // parrallel to not suffocate
  concurrency: 8,
  mutate: [
    'src/Errors.ts',
    'src/wrapBaseClassSoSubclassesReceiveBoundStatics.ts',
  ],
}
export default config
