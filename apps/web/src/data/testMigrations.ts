import type * as Migrator from "effect/sql/Migrator";

/**
 * Migrations a test build adds after the shipped ones: none. The build for the
 * desktop upgrade test resolves this module to testMigrations.e2e.ts instead
 * (vite.config.ts), so a normal build contains no test migration at all.
 */
export const testMigrations: ReadonlyArray<Migrator.ResolvedMigration> = [];
