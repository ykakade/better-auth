import { assertPromiseDatabase } from "../effect-database";
import { promiseQueryRunner } from "../query-runner";
import type { DB, DrizzleAdapterConfig } from "./adapter";
import { createDrizzleAdapter } from "./adapter";

export type { DB, DrizzleAdapterConfig } from "./adapter";

export const drizzleAdapter = (db: DB, config: DrizzleAdapterConfig) => {
	assertPromiseDatabase(db);
	return createDrizzleAdapter(db, config, promiseQueryRunner);
};
