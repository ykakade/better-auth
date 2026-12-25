import { APIError } from "better-auth/api";
import { organization } from "better-auth/plugins";
import { jwt } from "better-auth/plugins/jwt";
import { getTestInstance } from "better-auth/test";
import { describe, expect, it, vi } from "vitest";
import { oauthProvider } from "../oauth";
import type { OAuthOptions, Scope } from "../types";

const redirectUri = "https://rp.example.com/callback";
const testClient = {
	client_name: "partner app",
	redirect_uris: [redirectUri],
};

async function setup(options: Partial<OAuthOptions<Scope[]>> = {}) {
	const instance = await getTestInstance({
		baseURL: "http://localhost:3000",
		plugins: [
			organization(),
			oauthProvider({
				loginPage: "/login",
				consentPage: "/consent",
				...options,
			}),
			jwt(),
		],
	});
	const { auth, signInWithTestUser, signInWithUser } = instance;
	const owner = {
		email: "owner@test.com",
		password: "test123456",
		name: "owner",
	};
	const { user: ownerUser } = await auth.api.signUpEmail({ body: owner });
	const { headers: adminHeaders } = await signInWithTestUser();
	const { headers: ownerHeaders } = await signInWithUser(
		owner.email,
		owner.password,
	);
	const { adapter } = await auth.$context;
	return {
		auth,
		adminHeaders,
		ownerHeaders,
		ownerUserId: ownerUser.id,
		countClients: () => adapter.count({ model: "oauthClient" }),
		findClient: (clientId: string) =>
			adapter.findOne<{ userId?: string | null; referenceId?: string | null }>({
				model: "oauthClient",
				where: [{ field: "clientId", value: clientId }],
			}),
	};
}

async function getAPIError(promise: Promise<unknown>) {
	const error = await promise.then(
		() => undefined,
		(error: unknown) => error,
	);
	if (!(error instanceof APIError)) {
		throw new Error("expected the call to reject with an APIError", {
			cause: error,
		});
	}
	return error;
}

/**
 * @see https://github.com/better-auth/better-auth/issues/12979
 */
describe("adminCreateOAuthClient owner", () => {
	/** Mirrors an app where every self-service client belongs to an organization. */
	const requireActiveOrganization: NonNullable<
		OAuthOptions["clientReference"]
	> = ({ session }) => {
		const organizationId = session?.activeOrganizationId;
		if (typeof organizationId !== "string") {
			throw new APIError("BAD_REQUEST", { message: "no active organization" });
		}
		return organizationId;
	};

	it("creates a client for an organization the caller does not belong to", async () => {
		const { auth, adminHeaders, ownerHeaders, findClient } = await setup({
			clientReference: requireActiveOrganization,
		});
		const org = await auth.api.createOrganization({
			headers: ownerHeaders,
			body: { name: "Partner", slug: "partner" },
		});
		await auth.api.setActiveOrganization({
			headers: ownerHeaders,
			body: { organizationId: org.id },
		});

		const created = await auth.api.adminCreateOAuthClient({
			headers: adminHeaders,
			body: { ...testClient, reference_id: org.id },
		});

		expect(created.reference_id).toBe(org.id);
		expect(created.user_id).toBeUndefined();
		const stored = await findClient(created.client_id);
		expect(stored?.referenceId).toBe(org.id);
		expect(stored?.userId ?? null).toBeNull();

		// The organization can manage the client.
		const listed = await auth.api.getOAuthClients({ headers: ownerHeaders });
		expect(listed?.map((client) => client.client_id)).toEqual([
			created.client_id,
		]);
	});

	it("prefers the given organization over the caller's own", async () => {
		const clientReference = vi.fn(() => "caller-organization");
		const { auth, adminHeaders } = await setup({ clientReference });

		const created = await auth.api.adminCreateOAuthClient({
			headers: adminHeaders,
			body: { ...testClient, reference_id: "target-organization" },
		});

		expect(created.reference_id).toBe("target-organization");
		expect(clientReference).not.toHaveBeenCalled();
	});

	it("creates a client for another user", async () => {
		const { auth, adminHeaders, ownerHeaders, ownerUserId, findClient } =
			await setup();

		const created = await auth.api.adminCreateOAuthClient({
			headers: adminHeaders,
			body: { ...testClient, user_id: ownerUserId },
		});

		expect(created.user_id).toBe(ownerUserId);
		expect(created.reference_id).toBeUndefined();
		expect((await findClient(created.client_id))?.userId).toBe(ownerUserId);

		// Only the new owner can manage the client, not the caller.
		const query = { client_id: created.client_id };
		const read = await auth.api.getOAuthClient({
			headers: ownerHeaders,
			query,
		});
		expect(read.client_id).toBe(created.client_id);
		const error = await getAPIError(
			auth.api.getOAuthClient({ headers: adminHeaders, query }),
		);
		expect(error.status).toBe("UNAUTHORIZED");
	});

	it("creates a client for a user when clientReference is set", async () => {
		const { auth, adminHeaders, ownerUserId, findClient } = await setup({
			clientReference: requireActiveOrganization,
		});

		const created = await auth.api.adminCreateOAuthClient({
			headers: adminHeaders,
			body: { ...testClient, user_id: ownerUserId },
		});

		expect(created.user_id).toBe(ownerUserId);
		const stored = await findClient(created.client_id);
		expect(stored?.userId).toBe(ownerUserId);
		expect(stored?.referenceId ?? null).toBeNull();
	});

	it("uses clientReference when no owner is given", async () => {
		const { auth, adminHeaders } = await setup({
			clientReference: () => "caller-organization",
		});

		const created = await auth.api.adminCreateOAuthClient({
			headers: adminHeaders,
			body: testClient,
		});

		expect(created.reference_id).toBe("caller-organization");
		expect(created.user_id).toBeUndefined();
	});

	it("rejects two owners", async () => {
		const { auth, adminHeaders, ownerUserId, countClients } = await setup({
			clientReference: () => "caller-organization",
		});

		const error = await getAPIError(
			auth.api.adminCreateOAuthClient({
				headers: adminHeaders,
				body: {
					...testClient,
					user_id: ownerUserId,
					reference_id: "target-organization",
				},
			}),
		);

		expect(error.status).toBe("BAD_REQUEST");
		expect(error.body).toMatchObject({
			error: "invalid_request",
			error_description: "user_id and reference_id cannot be used together",
		});
		expect(await countClients()).toBe(0);
	});

	it("rejects a user that does not exist", async () => {
		const { auth, adminHeaders, countClients } = await setup();

		const error = await getAPIError(
			auth.api.adminCreateOAuthClient({
				headers: adminHeaders,
				body: { ...testClient, user_id: "missing-user" },
			}),
		);

		expect(error.status).toBe("BAD_REQUEST");
		expect(error.body).toMatchObject({
			error: "invalid_request",
			error_description: "user_id does not match an existing user",
		});
		expect(await countClients()).toBe(0);
	});

	it("rejects reference_id when clientReference is not set", async () => {
		const { auth, adminHeaders, countClients } = await setup();

		const error = await getAPIError(
			auth.api.adminCreateOAuthClient({
				headers: adminHeaders,
				body: { ...testClient, reference_id: "target-organization" },
			}),
		);

		expect(error.status).toBe("BAD_REQUEST");
		expect(error.body).toMatchObject({
			error: "invalid_request",
			error_description: "reference_id requires the clientReference option",
		});
		expect(await countClients()).toBe(0);
	});

	it("still requires the create privilege", async () => {
		const clientPrivileges = vi.fn(() => false);
		const { auth, adminHeaders, ownerUserId, countClients } = await setup({
			clientPrivileges,
		});

		const error = await getAPIError(
			auth.api.adminCreateOAuthClient({
				headers: adminHeaders,
				body: { ...testClient, user_id: ownerUserId },
			}),
		);

		expect(error.status).toBe("UNAUTHORIZED");
		expect(clientPrivileges).toHaveBeenCalledWith(
			expect.objectContaining({ action: "create" }),
		);
		expect(await countClients()).toBe(0);
	});

	it("does not let createOAuthClient choose an owner", async () => {
		const { auth, adminHeaders, ownerUserId } = await setup({
			clientReference: () => "caller-organization",
		});

		const created = await auth.api.createOAuthClient({
			headers: adminHeaders,
			body: {
				...testClient,
				// @ts-expect-error only through adminCreateOAuthClient
				user_id: ownerUserId,
				reference_id: "target-organization",
			},
		});

		expect(created.reference_id).toBe("caller-organization");
		expect(created.user_id).toBeUndefined();
	});
});
