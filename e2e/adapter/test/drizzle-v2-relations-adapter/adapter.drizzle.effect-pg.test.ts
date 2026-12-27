import { testAdapter } from "@better-auth/test-utils/adapter";
import { PgClient } from "@effect/sql-pg";
import { makeWithDefaults } from "drizzle-orm/effect-postgres";
import { Redacted } from "effect";
import { Pool } from "pg";
import {
	authFlowTestSuite,
	caseInsensitiveTestSuite,
	joinsTestSuite,
	normalTestSuite,
	numberIdTestSuite,
	transactionsTestSuite,
	uuidTestSuite,
} from "../adapter-factory";
import { effectTestDatabase } from "./effect-database";
import { clearSchemaCache, resetGenerationCount } from "./generate-schema";

const server = "postgres://user:password@localhost:5432";
const admin = new Pool({ connectionString: `${server}/better_auth` });
// The other PostgreSQL suites recreate the schema of `better_auth`.
const dbName = "better_auth_effect";
const url = `${server}/${dbName}`;

const database = await effectTestDatabase({
	provider: "pg",
	client: PgClient.layer({ url: Redacted.make(url) }),
	makeDatabase: makeWithDefaults,
	url,
	reset: async () => {
		await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
		await admin.query(`CREATE DATABASE ${dbName}`);
	},
});

const { execute } = await testAdapter({
	adapter: database.adapter,
	runMigrations: database.runMigrations,
	prefixTests: "effect-pg",
	tests: [
		normalTestSuite(),
		transactionsTestSuite(),
		authFlowTestSuite(),
		numberIdTestSuite(),
		joinsTestSuite(),
		uuidTestSuite(),
		caseInsensitiveTestSuite(),
	],
	async onFinish() {
		await database.dispose();
		await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
		await admin.end();
		clearSchemaCache();
		resetGenerationCount();
	},
});

execute();
