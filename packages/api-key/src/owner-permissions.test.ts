import type { SecondaryStorage } from "@better-auth/core/db";
import { createAccessControl } from "better-auth/plugins/access";
import type { AdminOptions } from "better-auth/plugins/admin";
import { admin } from "better-auth/plugins/admin";
import { getTestInstance } from "better-auth/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_KEY_ERROR_CODES, apiKey } from ".";
import type { ApiKeyConfigurationOptions } from "./types";

const ac = createAccessControl({ report: ["read", "publish"] });
const roles = {
	user: ac.newRole({ report: ["read"] }),
	editor: ac.newRole({ report: ["read", "publish"] }),
	admin: ac.newRole({ report: ["read", "publish"] }),
};
const publish = { report: ["publish"] };
const read = { report: ["read"] };

async function setup(
	config: ApiKeyConfigurationOptions = { permissions: { followOwner: true } },
	adminOptions: AdminOptions | null = {},
) {
	const { auth, db, signInWithTestUser } = await getTestInstance({
		plugins: [
			...(adminOptions ? [admin({ ac, roles, ...adminOptions })] : []),
			apiKey({ rateLimit: { enabled: false }, ...config }),
		],
	});
	const { user, headers } = await signInWithTestUser();

	return {
		auth,
		db,
		headers,
		userId: user.id,
		updateOwner: (update: Record<string, unknown>) =>
			db.update({
				model: "user",
				where: [{ field: "id", value: user.id }],
				update,
			}),
		createFollowingKey: () =>
			auth.api.createApiKey({
				body: { userId: user.id, followOwnerPermissions: true },
			}),
		verify: (key: string, permissions?: Record<string, string[]>) =>
			auth.api.verifyApiKey({ body: { key, permissions } }),
	};
}

/**
 * @see https://github.com/better-auth/better-auth/issues/13090
 */
describe("API keys that follow their owner's permissions", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("should reflect gained and lost permissions on the next verification", async () => {
		const { createFollowingKey, updateOwner, verify } = await setup();
		const { key, followOwnerPermissions, permissions } =
			await createFollowingKey();
		expect(followOwnerPermissions).toBe(true);
		expect(permissions).toBeNull();

		expect((await verify(key, read)).valid).toBe(true);
		const before = await verify(key, publish);
		expect(before.valid).toBe(false);
		expect(before.error?.code).toBe("KEY_NOT_FOUND");

		await updateOwner({ role: "editor" });
		const gained = await verify(key, publish);
		expect(gained.valid).toBe(true);
		expect(gained.key?.followOwnerPermissions).toBe(true);

		await updateOwner({ role: "user" });
		expect((await verify(key, publish)).valid).toBe(false);
		expect((await verify(key, read)).valid).toBe(true);
	});

	it("should keep fixed scopes when the owner gains permissions", async () => {
		const { auth, userId, updateOwner, verify } = await setup();
		const { key, followOwnerPermissions } = await auth.api.createApiKey({
			body: { userId, permissions: read },
		});
		expect(followOwnerPermissions).toBe(false);

		await updateOwner({ role: "editor" });
		expect((await verify(key, read)).valid).toBe(true);
		expect((await verify(key, publish)).valid).toBe(false);
	});

	it("should not opt a key in when permissions are omitted", async () => {
		const { auth, userId, updateOwner, verify } = await setup();
		await updateOwner({ role: "editor" });
		const { key, followOwnerPermissions } = await auth.api.createApiKey({
			body: { userId },
		});

		expect(followOwnerPermissions).toBe(false);
		expect((await verify(key)).valid).toBe(true);
		expect((await verify(key, read)).valid).toBe(false);
	});

	it("should not store default permissions on a key that follows its owner", async () => {
		const defaultPermissions = vi.fn(() => publish);
		const { createFollowingKey, verify } = await setup({
			permissions: { followOwner: true, defaultPermissions },
		});
		const { key, permissions } = await createFollowingKey();

		expect(defaultPermissions).not.toHaveBeenCalled();
		expect(permissions).toBeNull();
		expect((await verify(key, publish)).valid).toBe(false);
	});

	it("should reject disabled and expired keys", async () => {
		const { auth, userId, createFollowingKey, updateOwner, verify } =
			await setup();
		await updateOwner({ role: "editor" });

		const disabled = await createFollowingKey();
		expect((await verify(disabled.key, publish)).valid).toBe(true);
		await auth.api.updateApiKey({
			body: { userId, keyId: disabled.id, enabled: false },
		});
		expect((await verify(disabled.key, publish)).error?.code).toBe(
			"KEY_DISABLED",
		);

		const expiring = await auth.api.createApiKey({
			body: {
				userId,
				followOwnerPermissions: true,
				expiresIn: 60 * 60 * 24,
			},
		});
		expect((await verify(expiring.key, publish)).valid).toBe(true);
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 1000 * 60 * 60 * 25);
		expect((await verify(expiring.key, publish)).error?.code).toBe(
			"KEY_EXPIRED",
		);
	});

	it("should deny a banned owner until the ban expires", async () => {
		const { createFollowingKey, updateOwner, verify } = await setup();
		const { key } = await createFollowingKey();
		expect((await verify(key, read)).valid).toBe(true);

		await updateOwner({ banned: true });
		expect((await verify(key, read)).error?.code).toBe("KEY_NOT_FOUND");

		await updateOwner({ banExpires: new Date(Date.now() - 1000) });
		expect((await verify(key, read)).valid).toBe(true);
	});

	it("should deny when the owner no longer exists", async () => {
		const { createFollowingKey, db, userId, verify } = await setup();
		const { key } = await createFollowingKey();
		expect((await verify(key, read)).valid).toBe(true);

		await db.delete({ model: "user", where: [{ field: "id", value: userId }] });
		expect((await verify(key, read)).error?.code).toBe("KEY_NOT_FOUND");
	});

	it("should honor the admin plugin's adminUserIds", async () => {
		const adminUserIds: string[] = [];
		const { createFollowingKey, userId, verify } = await setup(undefined, {
			adminUserIds,
		});
		const { key } = await createFollowingKey();
		expect((await verify(key, publish)).valid).toBe(false);

		adminUserIds.push(userId);
		expect((await verify(key, publish)).valid).toBe(true);
	});

	it("should use a custom permission check without the admin plugin", async () => {
		let result: unknown = true;
		const hasPermission = vi.fn(async () => result as boolean);
		const { createFollowingKey, userId, verify } = await setup(
			{ permissions: { followOwner: { hasPermission } } },
			null,
		);
		const { key } = await createFollowingKey();

		expect((await verify(key, publish)).valid).toBe(true);
		expect(hasPermission).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				user: expect.objectContaining({ id: userId }),
				permissions: publish,
			}),
		);

		result = { success: false };
		expect((await verify(key, publish)).error?.code).toBe("KEY_NOT_FOUND");

		hasPermission.mockRejectedValueOnce(new Error("unavailable"));
		expect((await verify(key, publish)).valid).toBe(false);
	});

	it("should not spend usage when the owner lacks the permission", async () => {
		const { auth, userId, verify } = await setup();
		const { key } = await auth.api.createApiKey({
			body: { userId, followOwnerPermissions: true, remaining: 2 },
		});

		expect((await verify(key, publish)).valid).toBe(false);
		expect((await verify(key, read)).key?.remaining).toBe(1);
	});

	it("should only be set by the server", async () => {
		const { auth, headers } = await setup();
		await expect(
			auth.api.createApiKey({
				body: { followOwnerPermissions: true },
				headers,
			}),
		).rejects.toMatchObject({
			body: { code: API_KEY_ERROR_CODES.SERVER_ONLY_PROPERTY.code },
		});
	});

	it("should reject fixed permissions on a key that follows its owner", async () => {
		const { auth, userId, createFollowingKey } = await setup();
		const conflict = {
			body: {
				code: API_KEY_ERROR_CODES.FOLLOW_OWNER_PERMISSIONS_CONFLICT.code,
			},
		};
		await expect(
			auth.api.createApiKey({
				body: { userId, followOwnerPermissions: true, permissions: read },
			}),
		).rejects.toMatchObject(conflict);

		const { id } = await createFollowingKey();
		await expect(
			auth.api.updateApiKey({ body: { userId, keyId: id, permissions: read } }),
		).rejects.toMatchObject(conflict);
	});

	it("should reject creation when following is not enabled or can't be checked", async () => {
		const disabled = await setup({});
		await expect(disabled.createFollowingKey()).rejects.toMatchObject({
			body: {
				code: API_KEY_ERROR_CODES.FOLLOW_OWNER_PERMISSIONS_DISABLED.code,
			},
		});

		const withoutAdmin = await setup(undefined, null);
		await expect(withoutAdmin.createFollowingKey()).rejects.toMatchObject({
			body: { code: API_KEY_ERROR_CODES.ADMIN_PLUGIN_REQUIRED.code },
		});
	});

	it("should only add the schema field when enabled", () => {
		const field = "followOwnerPermissions";
		expect(apiKey().schema.apikey.fields).not.toHaveProperty(field);
		expect(
			apiKey([
				{ configId: "a" },
				{ configId: "b", permissions: { followOwner: true } },
			]).schema.apikey.fields,
		).toHaveProperty(field);
	});

	it("should reject organization-owned configurations", () => {
		expect(() =>
			apiKey({
				references: "organization",
				permissions: { followOwner: true },
			}),
		).toThrow("only supported for user-owned API keys");
	});

	describe.each([false, true])(
		"with secondary storage (fallbackToDatabase: %s)",
		(fallbackToDatabase) => {
			it("should follow the owner, and deny once the option is turned off", async () => {
				const store = new Map<string, string>();
				const customStorage: SecondaryStorage = {
					get: (key) => store.get(key) ?? null,
					set: (key, value) => void store.set(key, value),
					delete: (key) => void store.delete(key),
					getAndDelete: (key) => {
						const value = store.get(key) ?? null;
						store.delete(key);
						return value;
					},
					increment: (key) => {
						const count = Number(store.get(key) ?? 0) + 1;
						store.set(key, String(count));
						return count;
					},
				};
				const config = {
					storage: "secondary-storage",
					customStorage,
					fallbackToDatabase,
				} as const;
				const { createFollowingKey, updateOwner, verify } = await setup({
					...config,
					permissions: { followOwner: true },
				});
				const { key } = await createFollowingKey();
				expect((await verify(key, publish)).valid).toBe(false);
				await updateOwner({ role: "editor" });
				expect((await verify(key, publish)).valid).toBe(true);

				const turnedOff = await setup(config);
				const denied = await turnedOff.verify(key, read);
				expect(denied.error?.code).toBe("KEY_NOT_FOUND");
			});
		},
	);
});
