import type { AuthContext, BetterAuthOptions } from "@better-auth/core";
import type { SecondaryStorage } from "@better-auth/core/db";
import type { DBAdapterInstance } from "@better-auth/core/db/adapter";
import { redactSecondaryStorageErrors } from "@better-auth/core/db/internal";
import { createLogger } from "@better-auth/core/env";
import { BetterAuthError } from "@better-auth/core/error";
import type { ApiKeyAdapter, ApiKeyContext } from "./adapter";
import { resolveApiKeyOptions, resolveConfiguration } from "./configuration";
import type { ApiKeyConfigurationOptions, ApiKeyOptions } from "./types";
import { verifyKey } from "./validate-api-key";

export interface VerifyApiKeyOptions {
	/**
	 * The key to verify.
	 */
	key: string;
	/**
	 * The database adapter your auth instance uses: either the value you pass to
	 * `database`, such as `drizzleAdapter(db, { provider: "pg" })`, or an adapter
	 * that is already initialized, such as `(await auth.$context).adapter`.
	 */
	adapter: DBAdapterInstance | ApiKeyAdapter;
	/**
	 * The options you pass to `apiKey()`: one configuration or an array of them.
	 */
	options?:
		| (ApiKeyConfigurationOptions & ApiKeyOptions)
		| ApiKeyConfigurationOptions[]
		| undefined;
	/**
	 * The schema customization you pass as the second argument of `apiKey()`. It
	 * replaces the `schema` in `options`.
	 */
	schema?: ApiKeyOptions["schema"];
	/**
	 * Only accept keys from this configuration. When omitted, the key is
	 * validated against its own configuration.
	 */
	configId?: string | undefined;
	/**
	 * Permissions the key must have.
	 */
	permissions?: Record<string, string[]> | undefined;
	/**
	 * The `secondaryStorage` of your auth instance. Required when a configuration
	 * uses `storage: "secondary-storage"` without `customStorage`.
	 */
	secondaryStorage?: SecondaryStorage | undefined;
	/**
	 * The parts of your auth instance's `advanced` options that verification
	 * uses. `database` must match the instance, because it sets the type of the
	 * key's ID. `backgroundTasks` runs the writes that `deferUpdates` defers.
	 */
	advanced?:
		| Pick<
				NonNullable<BetterAuthOptions["advanced"]>,
				"database" | "backgroundTasks"
		  >
		| undefined;
	/**
	 * The `logger` options of your auth instance.
	 */
	logger?: BetterAuthOptions["logger"];
}

function createVerifyContext(
	input: VerifyApiKeyOptions,
	schema: ReturnType<typeof resolveApiKeyOptions>["schema"],
): ApiKeyContext {
	const { adapter, advanced, logger, secondaryStorage } = input;
	const runInBackground: AuthContext["runInBackground"] =
		advanced?.backgroundTasks?.handler ??
		((promise) => {
			promise.catch(() => {});
		});

	return {
		context: {
			adapter:
				typeof adapter === "function"
					? adapter({
							advanced,
							logger,
							plugins: [{ id: "api-key", schema }],
						})
					: adapter,
			logger: createLogger(logger),
			runInBackground,
			secondaryStorage:
				secondaryStorage && redactSecondaryStorageErrors(secondaryStorage),
		},
	};
}

/**
 * Verify an API key without creating an auth instance.
 *
 * It runs the same checks and usage accounting as `auth.api.verifyApiKey` and
 * returns the same result. It doesn't run hooks or other plugins.
 *
 * `customAPIKeyValidator` needs an endpoint context, so this function throws if
 * a configuration that could apply to the key sets one. Without a `configId`,
 * that means any configuration.
 *
 * @example
 * ```ts
 * import { verifyApiKey } from "@better-auth/api-key/verify";
 *
 * const { valid, error, key } = await verifyApiKey({
 *   key: request.headers.get("x-api-key") ?? "",
 *   adapter: drizzleAdapter(db, { provider: "pg", schema }),
 *   options: apiKeyOptions,
 * });
 * ```
 */
export async function verifyApiKey(input: VerifyApiKeyOptions) {
	const { configurations, schema } = resolveApiKeyOptions(
		input.options,
		input.schema && { schema: input.schema },
	);

	const ctx = createVerifyContext(input, schema);

	// Without a configId, the key can belong to any configuration.
	const applicable =
		input.configId === undefined
			? configurations
			: [resolveConfiguration(ctx.context, configurations, input.configId)];
	// Fail instead of accepting a key that the auth instance might refuse.
	if (applicable.some((config) => config.customAPIKeyValidator)) {
		throw new BetterAuthError(
			"The standalone verifyApiKey can't run customAPIKeyValidator because it has no endpoint context. Use auth.api.verifyApiKey instead, or run your validator first and leave it out of the options.",
		);
	}

	return verifyKey({
		ctx,
		configurations,
		configId: input.configId,
		key: input.key,
		permissions: input.permissions,
	});
}

export type VerifyApiKeyResult = Awaited<ReturnType<typeof verifyApiKey>>;
