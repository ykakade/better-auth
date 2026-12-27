import { BetterAuthError } from "@better-auth/core/error";
import { entityKind } from "drizzle-orm";

/**
 * Whether a Drizzle database runs its queries as Effects instead of Promises.
 *
 * Every Effect driver names its database class after Effect, such as
 * `EffectPgDatabase` or `MySqlEffectDatabase`. The check reads Drizzle's own
 * `entityKind` tag, which survives minification, along the prototype chain, so
 * it also covers transactions and `withReplicas` without importing `effect`.
 */
export function isEffectDatabase(db: unknown): boolean {
	let current: unknown = db;
	while (typeof current === "object" && current !== null) {
		const constructor: unknown = Object.hasOwn(current, "constructor")
			? Reflect.get(current, "constructor")
			: undefined;
		if (typeof constructor === "function") {
			const kind: unknown = Reflect.get(constructor, entityKind);
			if (typeof kind === "string" && kind.includes("Effect")) return true;
		}
		current = Object.getPrototypeOf(current);
	}
	return false;
}

/**
 * Awaiting an Effect returns the query itself, which reads as an empty result.
 * Refuse the database up front so a lookup can't answer "no such user".
 */
export function assertPromiseDatabase(db: unknown): void {
	if (!isEffectDatabase(db)) return;
	throw new BetterAuthError(
		"[Drizzle Adapter] This Drizzle database runs its queries as Effects, which this adapter cannot await. " +
			'Import `drizzleAdapter` from "@better-auth/drizzle-adapter/effect" instead.',
	);
}
