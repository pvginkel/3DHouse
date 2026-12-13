// The app's own ESLint config blocks. The template's eslint.config.js
// (template-owned) spreads this array after its own blocks, so a block here
// can add an app's rules or override the template's. This file is app-owned:
// copier writes it once and never updates it.
//
// For example, a local rule in scripts/eslint-rules/:
//
//   import myRule from './scripts/eslint-rules/my-rule.js'
//
//   export default [
//     {
//       files: ['src/**/*.{ts,tsx}'],
//       plugins: { app: { rules: { 'my-rule': myRule } } },
//       rules: { 'app/my-rule': 'error' },
//     },
//   ]

export default [
  {
    // The house viewer (viewer/) keeps its own code style: a destructuring
    // declares with `let` when one of its names is reassigned, and `any`
    // stays banned, as typescript-eslint recommends, except where a file
    // lifts the ban for itself.
    files: ['viewer/**/*.ts'],
    rules: {
      'prefer-const': ['error', { destructuring: 'all' }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // The viewer's suites time their waits with Date.now().
    files: ['viewer/scripts/**/*.ts'],
    rules: {
      'no-restricted-properties': 'off',
    },
  },
]
