import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { Kysely, MssqlDialect, sql } from "kysely";
import * as Tarn from "tarn";
import * as Tedious from "tedious";
import { afterAll, beforeAll, expect, it } from "vitest";
import { foreignKeyLengthOptions, longClientId } from "./foreign-key-length";

// Its own database, so suites that reset `better_auth` cannot drop it mid-run.
const DATABASE = "better_auth_foreign_key_length";

const createDB = (database: string) =>
	new Kysely<unknown>({
		dialect: new MssqlDialect({
			tarn: { ...Tarn, options: { min: 0, max: 5 } },
			tedious: {
				...Tedious,
				connectionFactory: () =>
					new Tedious.Connection({
						authentication: {
							options: { password: "Password123!", userName: "sa" },
							type: "default",
						},
						options: {
							database,
							port: 1433,
							trustServerCertificate: true,
							encrypt: false,
							connectTimeout: 30000,
							requestTimeout: 30000,
						},
						server: "localhost",
					}),
				TYPES: { ...Tedious.TYPES, DateTime: Tedious.TYPES.DateTime2 },
			},
		}),
	});

const admin = createDB("master");
const mssqlDB = createDB(DATABASE);

const dropDatabase = () =>
	sql`
		IF DB_ID(${DATABASE}) IS NOT NULL
		BEGIN
			ALTER DATABASE ${sql.id(DATABASE)} SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
			DROP DATABASE ${sql.id(DATABASE)};
		END
	`.execute(admin);

beforeAll(async () => {
	await dropDatabase();
	await sql`CREATE DATABASE ${sql.id(DATABASE)}`.execute(admin);
}, 60_000);

afterAll(async () => {
	await mssqlDB.destroy();
	await dropDatabase();
	await admin.destroy();
}, 60_000);

/**
 * SQL Server rejects a foreign key whose length differs from the column it
 * references, so a mismatch stops the migration itself.
 *
 * @see https://github.com/better-auth/better-auth/issues/13613
 */
it("creates a foreign key to a unique string column", async () => {
	const options = {
		...foreignKeyLengthOptions,
		database: { db: mssqlDB, type: "mssql" as const },
	};
	await (await getMigrations(options)).runMigrations();
	const { adapter } = await betterAuth(options).$context;
	await adapter.create({
		model: "fkClient",
		data: { clientId: longClientId },
	});

	await adapter.create({ model: "fkGrant", data: { clientId: longClientId } });

	expect(
		await adapter.findOne({
			model: "fkGrant",
			where: [{ field: "clientId", value: longClientId }],
		}),
	).toMatchObject({ clientId: longClientId });
}, 60_000);
