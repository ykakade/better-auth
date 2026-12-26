import type { BetterAuthOptions } from "@better-auth/core";
import type { SecondaryStorage } from "@better-auth/core/db";
import { memoryAdapter } from "better-auth/adapters/memory";
import { getTestInstance } from "better-auth/test";
import { describe, expect, it, vi } from "vitest";
import type { ApiKeyOptions } from ".";
import { apiKey, API_KEY_ERROR_CODES as ERROR_CODES } from ".";
import { verifyApiKey } from "./verify";

type PluginOptions = NonNullable<Parameters<typeof apiKey>[0]>;

function createMemoryStorage() {
	const store = new Map<string, string>();
	const storage: SecondaryStorage = {
		get: (key) => store.get(key) ?? null,
		set: (key, value) => {
			store.set(key, value);
		},
		delete: (key) => {
			store.delete(key);
		},
		getAndDelete: (key) => {
			const value = store.get(key) ?? null;
			store.delete(key);
			return value;
		},
		increment: (key) => {
			const next = Number(store.get(key) ?? 0) + 1;
			store.set(key, String(next));
			return next;
		},
	};
	return { store, storage };
}

/**
 * An auth instance and a standalone verifier that share one database.
 */
async function setup(
	options?: PluginOptions,
	{
		pluginOptions,
		modelName = "apikey",
		...authOptions
	}: Pick<BetterAuthOptions, "advanced" | "secondaryStorage"> & {
		pluginOptions?: ApiKeyOptions;
		modelName?: string;
	} = {},
) {
	const db: Record<string, Record<string, unknown>[]> = {
		user: [],
		session: [],
		account: [],
		verification: [],
		[modelName]: [],
	};
	const adapter = memoryAdapter(db);
	const { auth, signInWithTestUser } = await getTestInstance({
		...authOptions,
		database: adapter,
		plugins: [apiKey(options, pluginOptions)],
	});
	const { user } = await signInWithTestUser();
	const verify = (
		input: Omit<Parameters<typeof verifyApiKey>[0], "adapter" | "options">,
	) =>
		verifyApiKey({
			adapter,
			options,
			schema: pluginOptions?.schema,
			...authOptions,
			...input,
		});
	return { auth, user, adapter, verify, rows: () => db[modelName]! };
}

/**
 * @see https://github.com/better-auth/better-auth/issues/12934
 */
describe("standalone verifyApiKey", () => {
	it("returns what auth.api.verifyApiKey returns, without the key value", async () => {
		const { auth, user, verify } = await setup({ enableMetadata: true });
		const created = await auth.api.createApiKey({
			body: {
				userId: user.id,
				name: "ci",
				metadata: { plan: "pro" },
				permissions: { files: ["read"] },
			},
		});

		const fromEndpoint = await auth.api.verifyApiKey({
			body: { key: created.key },
		});
		const standalone = await verify({ key: created.key });

		expect(standalone).toEqual({
			valid: true,
			error: null,
			key: {
				...fromEndpoint.key,
				requestCount: 2,
				lastRequest: expect.any(Date),
				updatedAt: expect.any(Date),
			},
		});
		expect(standalone.key).toMatchObject({
			id: created.id,
			referenceId: user.id,
			metadata: { plan: "pro" },
			permissions: { files: ["read"] },
		});
		expect(standalone.key).not.toHaveProperty("key");
	});

	it("accepts an initialized adapter", async () => {
		const { auth, user } = await setup();
		const { key, id } = await auth.api.createApiKey({
			body: { userId: user.id },
		});

		const result = await verifyApiKey({
			key,
			adapter: (await auth.$context).adapter,
		});

		expect(result.key?.id).toBe(id);
	});

	it("shares the usage quota with the auth instance", async () => {
		const { auth, user, verify, rows } = await setup();
		const { key } = await auth.api.createApiKey({
			body: { userId: user.id, remaining: 2 },
		});

		expect((await verify({ key })).key?.remaining).toBe(1);
		expect(
			(await auth.api.verifyApiKey({ body: { key } })).key?.remaining,
		).toBe(0);

		expect(await verify({ key })).toMatchObject({
			valid: false,
			error: { code: ERROR_CODES.USAGE_EXCEEDED.code },
			key: null,
		});
		expect(rows()).toHaveLength(0);
	});

	it("shares the rate limit with the auth instance", async () => {
		const { auth, user, verify } = await setup({
			rateLimit: { enabled: true, maxRequests: 2, timeWindow: 60_000 },
		});
		const { key } = await auth.api.createApiKey({ body: { userId: user.id } });

		expect((await auth.api.verifyApiKey({ body: { key } })).valid).toBe(true);
		expect((await verify({ key })).valid).toBe(true);
		expect(await verify({ key })).toMatchObject({
			valid: false,
			error: {
				code: "RATE_LIMITED",
				details: { tryAgainIn: expect.any(Number) },
			},
		});
	});

	it("checks permissions", async () => {
		const { auth, user, verify } = await setup();
		const { key } = await auth.api.createApiKey({
			body: { userId: user.id, permissions: { files: ["read"] } },
		});

		expect(
			(await verify({ key, permissions: { files: ["read"] } })).valid,
		).toBe(true);
		expect(
			await verify({ key, permissions: { files: ["write"] } }),
		).toMatchObject({
			valid: false,
			error: { code: ERROR_CODES.KEY_NOT_FOUND.code },
		});
	});

	it("rejects unknown, disabled, and expired keys", async () => {
		const { auth, user, verify, rows } = await setup();
		const { key } = await auth.api.createApiKey({ body: { userId: user.id } });
		const row = rows()[0]!;

		expect(await verify({ key: `${key}x` })).toMatchObject({
			valid: false,
			error: { code: ERROR_CODES.INVALID_API_KEY.code },
		});

		row.enabled = false;
		expect(await verify({ key })).toMatchObject({
			valid: false,
			error: { code: ERROR_CODES.KEY_DISABLED.code },
		});

		row.enabled = true;
		row.expiresAt = new Date(Date.now() - 1000);
		expect(await verify({ key })).toMatchObject({
			valid: false,
			error: { code: ERROR_CODES.KEY_EXPIRED.code },
		});
		expect(rows()).toHaveLength(0);
	});

	it("scopes verification to a configuration", async () => {
		const { auth, user, verify } = await setup([
			{ configId: "default" },
			{ configId: "plain", disableKeyHashing: true },
		]);
		const { key, id } = await auth.api.createApiKey({
			body: { userId: user.id, configId: "plain" },
		});

		expect((await verify({ key, configId: "plain" })).key?.id).toBe(id);
		expect(await verify({ key, configId: "default" })).toMatchObject({
			valid: false,
			error: { code: ERROR_CODES.INVALID_API_KEY.code },
		});
	});

	it("rejects a key that belongs to a different configuration", async () => {
		const { auth, user, verify } = await setup([
			{ configId: "default" },
			{ configId: "secret" },
		]);
		const { key } = await auth.api.createApiKey({
			body: { userId: user.id, configId: "secret" },
		});

		expect((await verify({ key, configId: "default" })).valid).toBe(false);
		// The key itself is fine: only the scope was wrong.
		expect((await verify({ key })).key?.configId).toBe("secret");
	});

	it.for([
		{ name: "options", asSecondArgument: false },
		{ name: "schema", asSecondArgument: true },
	])(
		"uses the custom table and field names from `$name`",
		async ({ asSecondArgument }) => {
			const schema = {
				apikey: { modelName: "service_key", fields: { key: "hashed_key" } },
			};
			const { auth, user, verify, rows } = await setup(
				asSecondArgument ? [{ configId: "default" }] : { schema },
				{
					modelName: "service_key",
					pluginOptions: asSecondArgument ? { schema } : undefined,
				},
			);
			const { key, id } = await auth.api.createApiKey({
				body: { userId: user.id },
			});
			expect(rows()[0]).toHaveProperty("hashed_key");

			expect((await verify({ key })).key?.id).toBe(id);
		},
	);

	it("matches numeric IDs when `advanced.database` is passed", async () => {
		const { auth, user, verify, rows } = await setup(undefined, {
			advanced: { database: { generateId: "serial" } },
		});
		const { key, id } = await auth.api.createApiKey({
			body: { userId: user.id, remaining: 5 },
		});
		expect(rows()[0]!.id).toBeTypeOf("number");

		const result = await verify({ key });

		expect(result.key).toMatchObject({ id, remaining: 4 });
		expect(rows()[0]!.remaining).toBe(4);
	});

	it("reads and updates keys in secondary storage", async () => {
		const { store, storage } = createMemoryStorage();
		const { auth, user, verify, rows } = await setup(
			{ storage: "secondary-storage" },
			{ secondaryStorage: storage },
		);
		const { key, id } = await auth.api.createApiKey({
			body: { userId: user.id, remaining: 5 },
		});
		expect(rows()).toHaveLength(0);

		expect((await verify({ key })).key).toMatchObject({ id, remaining: 4 });
		expect(JSON.parse(store.get(`api-key:by-id:${id}`)!).remaining).toBe(4);
	});

	it("uses a configuration's custom storage", async () => {
		const { storage } = createMemoryStorage();
		const { auth, user, verify } = await setup({
			storage: "secondary-storage",
			customStorage: storage,
		});
		const { key, id } = await auth.api.createApiKey({
			body: { userId: user.id },
		});

		expect((await verify({ key })).key?.id).toBe(id);
	});

	it("hands deferred writes to the background task handler", async () => {
		const { storage } = createMemoryStorage();
		const tasks: Promise<unknown>[] = [];
		const handler = vi.fn((task: Promise<unknown>) => {
			tasks.push(task);
		});
		const { auth, user, verify } = await setup(
			{ storage: "secondary-storage", deferUpdates: true },
			{
				secondaryStorage: storage,
				advanced: { backgroundTasks: { handler } },
			},
		);
		const { key } = await auth.api.createApiKey({
			body: { userId: user.id, remaining: 5 },
		});
		await Promise.all(tasks);
		handler.mockClear();

		expect((await verify({ key })).key?.remaining).toBe(4);
		expect(handler).toHaveBeenCalled();
		await Promise.all(tasks);
		expect((await verify({ key })).key?.remaining).toBe(3);
	});

	it("refuses to skip a customAPIKeyValidator", async () => {
		const customAPIKeyValidator = vi.fn(() => true);
		const { auth, user, verify, rows } = await setup([
			{ configId: "default" },
			{ configId: "checked", customAPIKeyValidator },
		]);
		const { key } = await auth.api.createApiKey({
			body: { userId: user.id, configId: "checked", remaining: 5 },
		});
		const plain = await auth.api.createApiKey({ body: { userId: user.id } });

		// Without a scope, the key can turn out to use the checked configuration.
		for (const configId of [undefined, "checked"]) {
			await expect(verify({ key, configId })).rejects.toThrow(
				/customAPIKeyValidator/,
			);
		}
		expect(rows()[0]!.remaining).toBe(5);
		expect(customAPIKeyValidator).not.toHaveBeenCalled();

		expect((await verify({ key: plain.key, configId: "default" })).valid).toBe(
			true,
		);
	});
});
