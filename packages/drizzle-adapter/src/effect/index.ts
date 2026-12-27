import type { AsyncLocalStorage } from "@better-auth/core/async_hooks";
import { getAsyncLocalStorage } from "@better-auth/core/async_hooks";
import { BetterAuthError } from "@better-auth/core/error";
import { DrizzleQueryError } from "drizzle-orm";
import type { Context } from "effect";
import { Cause, Effect } from "effect";
import { isEffectDatabase } from "../effect-database";
import type { QueryRunner } from "../query-runner";
import type { DB, DrizzleAdapterConfig } from "../relations-v2/adapter";
import { createDrizzleAdapter } from "../relations-v2/adapter";

export type { DB, DrizzleAdapterConfig } from "../relations-v2/adapter";

type EffectContext = Context.Context<never>;

/** The context of a `callAuth` in progress. */
type AuthCall = { context: EffectContext; settled: boolean };

let authCalls: AsyncLocalStorage<AuthCall> | undefined;

/**
 * Turns Drizzle's `EffectDrizzleQueryError` into the `DrizzleQueryError` its
 * Promise drivers throw. The Effect one keeps the driver error inside an Effect
 * `Cause`, where Better Auth can't find it to recognize a unique violation.
 */
function toDrizzleQueryError(error: unknown): unknown {
	if (
		typeof error !== "object" ||
		error === null ||
		!("_tag" in error && error._tag === "EffectDrizzleQueryError") ||
		!("query" in error && typeof error.query === "string") ||
		!("cause" in error && Cause.isCause(error.cause))
	) {
		return error;
	}
	const params =
		"params" in error && Array.isArray(error.params) ? error.params : [];
	const cause = Cause.squash(error.cause);
	return new DrizzleQueryError(
		error.query,
		params,
		cause instanceof Error ? cause : undefined,
	);
}

function createEffectQueryRunner(
	provider: DrizzleAdapterConfig["provider"],
	getContext: () => EffectContext,
): QueryRunner {
	const run: QueryRunner["run"] = (query) =>
		Effect.runPromiseWith(getContext())(
			Effect.mapError(query, toDrizzleQueryError),
		);
	return {
		run,
		transaction: (db, callback) =>
			run(
				db.transaction((tx: DB) =>
					// Effect SQL clients keep the open transaction in the fiber's
					// context, so queries on `tx` have to run with this one. With any
					// other context they would use a connection outside the transaction.
					Effect.contextWith((context: EffectContext) =>
						Effect.tryPromise({
							try: () =>
								callback(
									tx,
									createEffectQueryRunner(provider, () => context),
								),
							catch: (error) => error,
						}),
					),
				),
			),
		// The Bun, WASM and Durable Object clients return no rows and no count for
		// a plain write, which would read as zero changed rows.
		countWithReturning: provider === "sqlite",
	};
}

/**
 * Drizzle adapter for the databases of `drizzle-orm/effect-*`, whose queries
 * are Effects instead of Promises.
 *
 * Queries run with the context this Effect is run in, or with the caller's when
 * Better Auth is called through {@link callAuth}.
 *
 * @example
 * ```ts
 * const makeAuth = Effect.gen(function* () {
 *   const db = yield* PgDrizzle.makeWithDefaults({ relations });
 *   const database = yield* drizzleAdapter(db, { provider: "pg", schema });
 *   return betterAuth({ database });
 * });
 * ```
 */
export const drizzleAdapter = (
	db: DB,
	config: DrizzleAdapterConfig,
): Effect.Effect<ReturnType<typeof createDrizzleAdapter>> => {
	if (!isEffectDatabase(db)) {
		throw new BetterAuthError(
			"[Drizzle Adapter] This Drizzle database runs its queries as Promises. " +
				'Import `drizzleAdapter` from "@better-auth/drizzle-adapter/relations-v2" instead.',
		);
	}
	return Effect.contextWith((context: EffectContext) =>
		Effect.sync(() =>
			createDrizzleAdapter(
				db,
				config,
				createEffectQueryRunner(config.provider, () => {
					const call = authCalls?.getStore();
					return call && !call.settled ? call.context : context;
				}),
			),
		),
	);
};

/**
 * Calls Better Auth from an Effect, so its queries run with the context of the
 * calling fiber. Inside a transaction of the same client they join that
 * transaction, and commit or roll back with it.
 *
 * Fails with the error Better Auth throws, such as an `APIError`. The call can't
 * be interrupted: a transaction must not close while Better Auth still uses it.
 *
 * @example
 * ```ts
 * yield* db.transaction((tx) =>
 *   Effect.gen(function* () {
 *     const { user } = yield* callAuth(() => auth.api.signUpEmail({ body }));
 *     yield* tx.insert(profile).values({ userId: user.id });
 *   }),
 * );
 * ```
 */
export const callAuth = <A>(
	call: () => PromiseLike<A>,
): Effect.Effect<A, unknown> =>
	Effect.contextWith((context: EffectContext) =>
		Effect.uninterruptible(
			Effect.tryPromise({
				try: async () => {
					const AsyncLocalStorage = await getAsyncLocalStorage();
					authCalls ??= new AsyncLocalStorage<AuthCall>();
					const authCall: AuthCall = { context, settled: false };
					try {
						return await authCalls.run(authCall, async () => await call());
					} finally {
						// Background work that outlives the call goes back to the context of
						// the adapter, because the caller's transaction may be closed by then.
						authCall.settled = true;
					}
				},
				catch: (error) => error,
			}),
		),
	);
