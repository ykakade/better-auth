import fs from "node:fs/promises";
import path from "node:path";
import { testAdapter } from "@better-auth/test-utils/adapter";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { makeWithDefaults } from "drizzle-orm/effect-sqlite-node";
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

const filename = path.join(import.meta.dirname, "effect-test.db");
const removeDatabase = async () => {
	for (const suffix of ["", "-wal", "-shm"]) {
		await fs.rm(`${filename}${suffix}`, { force: true });
	}
};

const database = await effectTestDatabase({
	provider: "sqlite",
	client: SqliteClient.layer({ filename }),
	makeDatabase: makeWithDefaults,
	url: filename,
	reset: removeDatabase,
});

const { execute } = await testAdapter({
	adapter: database.adapter,
	runMigrations: database.runMigrations,
	prefixTests: "effect-sqlite",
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
		await removeDatabase();
		clearSchemaCache();
		resetGenerationCount();
	},
});

execute();
