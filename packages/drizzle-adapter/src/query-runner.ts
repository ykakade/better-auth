import type { DB } from "./relations-v2/adapter";

/**
 * How the adapter executes the queries it builds. Drizzle's query builders are
 * the same for every driver, but awaiting one only works for Promise drivers.
 */
export interface QueryRunner {
	run: (query: any) => Promise<any>;
	/**
	 * Runs `callback` in a transaction. Queries on `tx` must go through the
	 * runner passed next to it, which is bound to the transaction's connection.
	 */
	transaction: <T>(
		db: DB,
		callback: (tx: DB, runner: QueryRunner) => Promise<T>,
	) => Promise<T>;
	/**
	 * Count changed rows with `RETURNING`, for drivers whose result for a plain
	 * write doesn't carry the number of rows it changed.
	 */
	countWithReturning: boolean;
}

export const promiseQueryRunner: QueryRunner = {
	run: async (query) => await query,
	transaction: (db, callback) =>
		db.transaction((tx: DB) => callback(tx, promiseQueryRunner)),
	countWithReturning: false,
};
