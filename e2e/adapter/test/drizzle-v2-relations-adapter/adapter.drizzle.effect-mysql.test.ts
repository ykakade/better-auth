import { testAdapter } from "@better-auth/test-utils/adapter";
import { MysqlClient } from "@effect/sql-mysql2";
import { makeWithDefaults } from "drizzle-orm/effect-mysql2";
import { Redacted } from "effect";
import { createPool } from "mysql2/promise";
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

// The other MySQL suites recreate `better_auth`, the only database `user` can
// access, so this one connects as root to use its own.
const server = "mysql://root:root_password@127.0.0.1:3306";
const admin = createPool(server);
const dbName = "better_auth_effect";
const url = `${server}/${dbName}`;

const database = await effectTestDatabase({
	provider: "mysql",
	// Drizzle refuses this client without `dateStrings`.
	client: MysqlClient.layer({
		url: Redacted.make(`${url}?dateStrings=true`),
	}),
	makeDatabase: makeWithDefaults,
	url,
	reset: async () => {
		await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
		await admin.query(`CREATE DATABASE ${dbName}`);
	},
});

const { execute } = await testAdapter({
	adapter: database.adapter,
	runMigrations: database.runMigrations,
	prefixTests: "effect-mysql",
	tests: [
		normalTestSuite(),
		transactionsTestSuite(),
		authFlowTestSuite(),
		numberIdTestSuite(),
		joinsTestSuite(),
		uuidTestSuite(),
		caseInsensitiveTestSuite({
			disableTests: {
				"findOne - eq with mode sensitive (default) should not match different case": true,
			},
		}),
	],
	async onFinish() {
		await database.dispose();
		await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
		await admin.end();
		clearSchemaCache();
		resetGenerationCount();
	},
});

execute();
