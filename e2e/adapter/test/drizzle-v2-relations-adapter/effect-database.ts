import type { BetterAuthOptions } from "@better-auth/core";
import type { DrizzleAdapterConfig } from "@better-auth/drizzle-adapter/effect";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/effect";
import type { AnyRelations } from "drizzle-orm";
import type { Layer } from "effect";
import { Effect, ManagedRuntime } from "effect";
import { pushDrizzleSchema } from "../drizzle-adapter/push-drizzle-schema";
import { generateDrizzleSchema } from "./generate-schema";

const dialects = {
	pg: "postgresql",
	mysql: "mysql",
	sqlite: "sqlite",
} as const;

/**
 * Sets up the adapter conformance suites for a Drizzle Effect database. The
 * adapter is built inside the runtime that provides the SQL client, the way an
 * application builds it.
 */
export async function effectTestDatabase<Client>(config: {
	provider: DrizzleAdapterConfig["provider"];
	client: Layer.Layer<Client, unknown>;
	makeDatabase: (config: {
		relations: AnyRelations;
	}) => Effect.Effect<object, unknown, Client>;
	url: string;
	reset: () => Promise<void>;
}) {
	const { provider } = config;
	const generate = (options: BetterAuthOptions) =>
		generateDrizzleSchema({}, options, provider, `effect-${provider}`);
	// `testAdapter` asks for an adapter before it runs the first migration, and
	// some clients connect as soon as they are built.
	await config.reset();
	let runtime = ManagedRuntime.make(config.client);

	return {
		adapter: async (options: BetterAuthOptions) => {
			const { schema } = await generate(options);
			const { authRelations: relations, ...tables } = schema;
			return runtime.runPromise(
				config.makeDatabase({ relations }).pipe(
					Effect.flatMap((db) =>
						drizzleAdapter(db, {
							debugLogs: { isRunningAdapterTests: true },
							schema: { ...tables, relations },
							provider,
							transaction: true,
						}),
					),
				),
			);
		},
		runMigrations: async (options: BetterAuthOptions) => {
			// Reconnect, so no prepared statement outlives the tables it was made for.
			await runtime.dispose();
			await config.reset();
			const { fileName } = await generate(options);
			await pushDrizzleSchema(
				import.meta.dirname,
				dialects[provider],
				`${fileName}.ts`,
				config.url,
			);
			runtime = ManagedRuntime.make(config.client);
		},
		dispose: () => runtime.dispose(),
	};
}
