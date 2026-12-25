import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { createPool } from "mysql2/promise";
import { afterAll, beforeAll, expect, it } from "vitest";
import { foreignKeyLengthOptions, longClientId } from "./foreign-key-length";

// Its own database, so suites that recreate `better_auth` cannot drop it mid-run.
const DATABASE = "better_auth_foreign_key_length";
const ROOT_URI = "mysql://root:root_password@localhost:3307/";
const admin = createPool({ uri: ROOT_URI });
const mysqlDB = createPool({ uri: `${ROOT_URI}${DATABASE}`, timezone: "Z" });

beforeAll(async () => {
	await admin.query(`DROP DATABASE IF EXISTS \`${DATABASE}\``);
	await admin.query(`CREATE DATABASE \`${DATABASE}\``);
});

afterAll(async () => {
	await mysqlDB.end();
	await admin.query(`DROP DATABASE IF EXISTS \`${DATABASE}\``);
	await admin.end();
});

/**
 * @see https://github.com/better-auth/better-auth/issues/13613
 */
it("stores a foreign key value as long as the referenced column allows", async () => {
	const options = { ...foreignKeyLengthOptions, database: mysqlDB };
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
});
