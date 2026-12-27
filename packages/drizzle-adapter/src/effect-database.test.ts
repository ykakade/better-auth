import { entityKind } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { describe, expect, it } from "vitest";
import { isEffectDatabase } from "./effect-database";

// The installed drizzle-orm has no Effect drivers. The real ones are covered in
// e2e/adapter/test/drizzle-v2-relations-adapter/adapter.drizzle.effect.test.ts.
class EffectPgDatabase {
	static readonly [entityKind]: string = "EffectPgDatabase";
}
class ApplicationDatabase extends EffectPgDatabase {
	static override readonly [entityKind]: string = "ApplicationDatabase";
}

describe("isEffectDatabase", () => {
	it("recognizes an Effect database and what derives from it", () => {
		const db = new EffectPgDatabase();
		expect(isEffectDatabase(db)).toBe(true);
		expect(isEffectDatabase(new ApplicationDatabase())).toBe(true);
		expect(isEffectDatabase(Object.create(db))).toBe(true);
	});

	it("accepts a Promise database and plain objects", () => {
		expect(isEffectDatabase(drizzle.mock())).toBe(false);
		expect(isEffectDatabase({})).toBe(false);
		expect(isEffectDatabase(Object.create(null))).toBe(false);
		expect(isEffectDatabase(undefined)).toBe(false);
	});
});
