# Project Agent Instructions

- Read [instructions.md](instructions.md) before changing code or running project commands. It covers local commands, builds, CI, and architecture.
- Follow the global rules for file access, Git, dependencies, and network operations.

## Package Manager

- Only **pnpm** is supported (pinned in `package.json` `packageManager`). Never use `npm`/`npx` directly; use `pnpm exec <tool>` instead.

## General Engineering Principles

- Inspect relevant files, imports, consumers, and UI state before writing code.
- Prefer the smallest maintainable solution matching established codebase patterns.
- Account for edge cases: loading, empty, error, latency, validation, and partial-failure states.
- Keep business invariants and domain state transitions in models or stores. Prefer existing MobX models for related stateful feature logic and async operations. Reflect domain constraints in UI availability and validation. Keep transport details in the API layer, local presentation state in components, and React lifecycle or browser integration in hooks.
- Keep shared components domain-agnostic. Prefer explicit props and callbacks in reusable UI.
- After modifying an API, locate and update all consumers within the permitted scope.
- For code changes, verify types and build status and run relevant tests when permitted. For documentation-only changes, check accuracy, links, and the diff; a build is not required. Report checks actually run and any checks blocked by restrictions.

## Code Conventions

- **TypeScript Strictness:** Never use `any`. Use `unknown` with type guards or explicit generics. Keep shared domain types in the module's `model/types.ts` or an existing shared types location; component-local props may stay with the component.
- **Optional Props:** Do not use conditional object spreads just to work around `exactOptionalPropertyTypes` when passing a prop. If callers should be allowed to pass `undefined` explicitly, reflect that in the prop type (for example, `prop?: TValue | undefined`) and keep the call site direct.
- **Exports:** Prefer explicit named exports over default exports; preserve default exports required by tool configuration or framework conventions.
- **Naming Conventions:**
  - Components: `PascalCase`
  - Hooks: `useCamelCase`
  - Helpers/Utilities: `camelCase`
  - Stores (MobX models): `camelCase` with `M` suffix (e.g. `cartM.ts`, `usbM.ts`)
  - Types/Interfaces: `PascalCase`; interfaces are prefixed with `I` (e.g. `IUsbStrategy`, `IProps`), type aliases with `T` (e.g. `TCartItem`, `TSortKey`). Ambient declarations (`Window`, `ImportMeta`) keep their standard names.

## Styling Conventions

- Reduced-motion behavior is configured globally in `src/app/styles/global.scss`. Do not add component-level `@media (prefers-reduced-motion: reduce)` rules.
- Before adding an SCSS mixin, inspect its definition, parameters, and emitted styles, then check existing usages. Reuse an existing mixin when it already fits; do not add a duplicate or use a mixin without understanding its effects.
