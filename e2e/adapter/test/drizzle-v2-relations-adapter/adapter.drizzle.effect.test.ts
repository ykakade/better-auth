import { isUniqueViolation } from "@better-auth/core/db/internal";
import { drizzleAdapter as relationsV1Adapter } from "@better-auth/drizzle-adapter";
import { callAuth, drizzleAdapter } from "@better-auth/drizzle-adapter/effect";
import { drizzleAdapter as relationsV2Adapter } from "@better-auth/drizzle-adapter/relations-v2";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { APIError, betterAuth } from "better-auth";
import Database from "better-sqlite3";
import { defineRelations } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { makeWithDefaults } from "drizzle-orm/effect-sqlite-node";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { withReplicas } from "drizzle-orm/sqlite-core/effect/db";
import { Deferred, Effect, Fiber } from "effect";
import { describe, expect, it } from "vitest";

const timestamps = {
	createdAt: integer("createdAt", { mode: "timestamp_ms" }).notNull(),
	updatedAt: integer("updatedAt", { mode: "timestamp_ms" }).notNull(),
};
const user = sqliteTable("user", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	email: text("email").notNull().unique(),
	emailVerified: integer("emailVerified", { mode: "boolean" }).notNull(),
	image: text("image"),
	...timestamps,
});
const session = sqliteTable("session", {
	id: text("id").primaryKey(),
	expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
	token: text("token").notNull().unique(),
	ipAddress: text("ipAddress"),
	userAgent: text("userAgent"),
	userId: text("userId").notNull(),
	...timestamps,
});
const account = sqliteTable("account", {
	id: text("id").primaryKey(),
	accountId: text("accountId").notNull(),
	providerId: text("providerId").notNull(),
	userId: text("userId").notNull(),
	accessToken: text("accessToken"),
	refreshToken: text("refreshToken"),
	idToken: text("idToken"),
	accessTokenExpiresAt: integer("accessTokenExpiresAt", {
		mode: "timestamp_ms",
	}),
	refreshTokenExpiresAt: integer("refreshTokenExpiresAt", {
		mode: "timestamp_ms",
	}),
	scope: text("scope"),
	password: text("password"),
	...timestamps,
});
const verification = sqliteTable("verification", {
	id: text("id").primaryKey(),
	identifier: text("identifier").notNull(),
	value: text("value").notNull(),
	expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
	...timestamps,
});
const schema = { user, session, account, verification };
const relations = defineRelations(schema);

const createTables = Effect.gen(function* () {
	const client = yield* SqliteClient.SqliteClient;
	for (const statement of [
		"CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, emailVerified INTEGER NOT NULL, image TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)",
		"CREATE TABLE session (id TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, ipAddress TEXT, userAgent TEXT, userId TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)",
		"CREATE TABLE account (id TEXT PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL, userId TEXT NOT NULL, accessToken TEXT, refreshToken TEXT, idToken TEXT, accessTokenExpiresAt INTEGER, refreshTokenExpiresAt INTEGER, scope TEXT, password TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)",
		"CREATE TABLE verification (id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL, expiresAt INTEGER NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)",
	]) {
		yield* client.unsafe(statement);
	}
});

const makeAuth = Effect.gen(function* () {
	yield* createTables;
	const db = yield* makeWithDefaults({ relations });
	const database = yield* drizzleAdapter(db, {
		provider: "sqlite",
		schema,
		transaction: true,
	});
	const auth = betterAuth({
		baseURL: "http://localhost:3000",
		secret: "better-auth-secret-that-is-long-enough-for-tests",
		database,
		emailAndPassword: { enabled: true },
	});
	const emails = db
		.select({ email: user.email })
		.from(user)
		.pipe(Effect.map((rows) => rows.map((row) => row.email)));
	return { db, auth, emails };
});

const run = <A, E>(effect: Effect.Effect<A, E, SqliteClient.SqliteClient>) =>
	Effect.runPromise(
		effect.pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:" }))),
	);

const signUp = (email: string) => ({
	body: { email, name: "Test User", password: "password1234" },
});

const newUser = (id: string) => ({
	id,
	name: "Test User",
	email: `${id}@example.com`,
	emailVerified: false,
	createdAt: new Date(),
	updatedAt: new Date(),
});

/**
 * @see https://github.com/better-auth/better-auth/issues/13656
 */
describe("drizzle adapter with an Effect database", () => {
	describe("database check", () => {
		it.each([
			["default", relationsV1Adapter],
			["relations-v2", relationsV2Adapter],
		])("makes the %s adapter refuse an Effect database", async (_, adapter) => {
			const config = { provider: "sqlite" as const, schema };
			await run(
				Effect.gen(function* () {
					const db = yield* makeWithDefaults({ relations });
					const message = /@better-auth\/drizzle-adapter\/effect/;
					expect(() => adapter(db, config)).toThrow(message);
					expect(() => adapter(withReplicas(db, [db]), config)).toThrow(
						message,
					);
				}),
			);
		});

		it("makes the Effect adapter refuse a Promise database", () => {
			const client = new Database(":memory:");
			expect(() =>
				drizzleAdapter(drizzle({ client }), { provider: "sqlite", schema }),
			).toThrow(/@better-auth\/drizzle-adapter\/relations-v2/);
			client.close();
		});
	});

	it("finds a user that is in the table", async () => {
		const found = await run(
			Effect.gen(function* () {
				const { db, auth } = yield* makeAuth;
				yield* db.insert(user).values(newUser("a"));
				const context = yield* Effect.promise(() => auth.$context);
				return yield* Effect.promise(() =>
					context.adapter.findOne<{ id: string }>({
						model: "user",
						where: [{ field: "email", value: "a@example.com" }],
					}),
				);
			}),
		);
		expect(found?.id).toBe("a");
	});

	it("rolls back its own transaction and rethrows the original error", async () => {
		await run(
			Effect.gen(function* () {
				const { auth, emails } = yield* makeAuth;
				const { adapter } = yield* Effect.promise(() => auth.$context);
				const failure = new Error("stop");
				let emailsInTransaction: number | undefined;
				const error = yield* Effect.promise(() =>
					adapter
						.transaction(async (trx) => {
							await trx.create({
								model: "user",
								data: newUser("a"),
								forceAllowId: true,
							});
							emailsInTransaction = await trx.count({ model: "user" });
							throw failure;
						})
						.catch((error: unknown) => error),
				);
				expect(emailsInTransaction).toBe(1);
				expect(error).toBe(failure);
				expect(yield* emails).toEqual([]);
			}),
		);
	});

	it("keeps the driver's unique violation recognizable", async () => {
		await run(
			Effect.gen(function* () {
				const { db, auth } = yield* makeAuth;
				yield* db.insert(user).values(newUser("a"));
				const { adapter } = yield* Effect.promise(() => auth.$context);
				const error = yield* Effect.promise(() =>
					adapter
						.create({
							model: "user",
							data: { ...newUser("b"), email: "a@example.com" },
							forceAllowId: true,
						})
						.catch((error: unknown) => error),
				);
				expect(isUniqueViolation(error)).toBe(true);
			}),
		);
	});

	it("counts changed rows when the client reports no count", async () => {
		await run(
			Effect.gen(function* () {
				yield* createTables;
				const client = yield* SqliteClient.SqliteClient;
				// The Bun, WASM and Durable Object clients return only rows from `raw`.
				const withoutCounts: typeof client = Object.assign(
					Object.create(client),
					{
						unsafe: (...args: Parameters<typeof client.unsafe>) => {
							const statement = client.unsafe(...args);
							return Object.create(statement, {
								raw: {
									value: Effect.map(statement.raw, (result) =>
										Array.isArray(result) ? result : [],
									),
								},
							});
						},
					},
				);
				const db = yield* makeWithDefaults({ relations }).pipe(
					Effect.provideService(SqliteClient.SqliteClient, withoutCounts),
				);
				yield* db.insert(user).values([newUser("a"), newUser("b")]);
				const adapter = (yield* drizzleAdapter(db, {
					provider: "sqlite",
					schema,
				}))({});
				const where = [
					{ field: "name", operator: "eq" as const, value: "Test User" },
				];
				const updated = yield* Effect.promise(() =>
					adapter.updateMany({
						model: "user",
						where,
						update: { image: "image.png" },
					}),
				);
				const deleted = yield* Effect.promise(() =>
					adapter.deleteMany({ model: "user", where }),
				);
				expect({ updated, deleted }).toEqual({ updated: 2, deleted: 2 });
			}),
		);
	});

	describe("callAuth", () => {
		it("commits with the caller's transaction", async () => {
			await run(
				Effect.gen(function* () {
					const { db, auth, emails } = yield* makeAuth;
					yield* db.transaction((tx) =>
						Effect.gen(function* () {
							const created = yield* callAuth(() =>
								auth.api.signUpEmail(signUp("a@example.com")),
							);
							const rows = yield* tx.select().from(user);
							expect(rows.map((row) => row.id)).toEqual([created.user.id]);
						}),
					);
					expect(yield* emails).toEqual(["a@example.com"]);
				}),
			);
		});

		it("rolls back with the caller's transaction", async () => {
			await run(
				Effect.gen(function* () {
					const { db, auth, emails } = yield* makeAuth;
					let signedUp: string | undefined;
					const error = yield* db
						.transaction(() =>
							Effect.gen(function* () {
								const created = yield* callAuth(() =>
									auth.api.signUpEmail(signUp("a@example.com")),
								);
								signedUp = created.user.email;
								return yield* Effect.fail("rollback");
							}),
						)
						.pipe(Effect.flip);
					expect(signedUp).toBe("a@example.com");
					expect(error).toBe("rollback");
					expect(yield* emails).toEqual([]);
				}),
			);
		});

		it("fails with the error Better Auth throws", async () => {
			await run(
				Effect.gen(function* () {
					const { auth } = yield* makeAuth;
					const error = yield* callAuth(() =>
						auth.api.signInEmail({
							body: { email: "nobody@example.com", password: "password1234" },
						}),
					).pipe(Effect.flip);
					expect(error).toBeInstanceOf(APIError);
					expect(error).toMatchObject({
						body: { code: "INVALID_EMAIL_OR_PASSWORD" },
					});
				}),
			);
		});

		it("keeps the transaction open until an interrupted call settles", async () => {
			await run(
				Effect.gen(function* () {
					const { db, auth, emails } = yield* makeAuth;
					const started = yield* Deferred.make<void>();
					const release = Promise.withResolvers<void>();
					let signedUp: string | undefined;
					const fiber = yield* db
						.transaction(() =>
							callAuth(async () => {
								Effect.runSync(Deferred.succeed(started, undefined));
								await release.promise;
								const created = await auth.api.signUpEmail(
									signUp("a@example.com"),
								);
								signedUp = created.user.email;
							}),
						)
						.pipe(Effect.forkChild);
					yield* Deferred.await(started);
					const interruption = yield* Fiber.interrupt(fiber).pipe(
						Effect.forkChild,
					);
					yield* Effect.sync(() => release.resolve());
					yield* Fiber.join(interruption);
					expect(signedUp).toBe("a@example.com");
					expect(yield* emails).toEqual([]);
				}),
			);
		});

		it("runs work that outlives the call outside the closed transaction", async () => {
			await run(
				Effect.gen(function* () {
					const { db, auth, emails } = yield* makeAuth;
					const release = Promise.withResolvers<void>();
					let background: Promise<unknown> | undefined;
					yield* db
						.transaction(() =>
							Effect.gen(function* () {
								yield* callAuth(async () => {
									background = release.promise.then(() =>
										auth.api.signUpEmail(signUp("late@example.com")),
									);
								});
								return yield* Effect.fail("rollback");
							}),
						)
						.pipe(Effect.flip);
					release.resolve();
					yield* Effect.promise(() => background!);
					expect(yield* emails).toEqual(["late@example.com"]);
				}),
			);
		});
	});
});
