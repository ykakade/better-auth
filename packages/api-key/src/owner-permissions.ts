import type { GenericEndpointContext } from "@better-auth/core";
import type { User } from "@better-auth/core/db";
import { APIError } from "@better-auth/core/error";
import type { AdminOptions } from "better-auth/plugins/admin";
import { API_KEY_ERROR_CODES as ERROR_CODES } from ".";
import type { PredefinedApiKeyOptions } from "./routes";
import type { ApiKey } from "./types";

/**
 * The owner of a key. The role and ban fields are added by the admin plugin and
 * are absent when it is not installed.
 */
type KeyOwner = User &
	Record<string, unknown> & {
		role?: string | null | undefined;
		banned?: boolean | null | undefined;
		banExpires?: Date | null | undefined;
	};

function getCustomCheck(opts: PredefinedApiKeyOptions) {
	const followOwner = opts.permissions?.followOwner;
	return typeof followOwner === "object"
		? followOwner.hasPermission
		: undefined;
}

/**
 * Throws unless the configuration can issue keys that follow their owner's
 * permissions and has a way to check those permissions.
 */
export function assertCanFollowOwner(
	ctx: GenericEndpointContext,
	opts: PredefinedApiKeyOptions,
): void {
	if (!opts.permissions?.followOwner) {
		const msg = ERROR_CODES.FOLLOW_OWNER_PERMISSIONS_DISABLED;
		throw APIError.from("BAD_REQUEST", msg);
	}
	if (!getCustomCheck(opts) && !ctx.context.getPlugin("admin")) {
		const msg = ERROR_CODES.ADMIN_PLUGIN_REQUIRED;
		throw APIError.from("INTERNAL_SERVER_ERROR", msg);
	}
}

/**
 * Mirrors the admin plugin's session-creation check: a user is banned while
 * `banned` is set and `banExpires` is absent or has not passed yet.
 */
function isBanned(user: KeyOwner): boolean {
	if (!user.banned) return false;
	return !user.banExpires || new Date(user.banExpires).getTime() >= Date.now();
}

/**
 * Checks the requested permissions against what the key's owner is allowed to do
 * right now. A deleted or banned owner has no permissions.
 */
export async function ownerHasPermission(
	ctx: GenericEndpointContext,
	apiKey: ApiKey,
	opts: PredefinedApiKeyOptions,
	permissions: Record<string, string[]>,
): Promise<boolean> {
	assertCanFollowOwner(ctx, opts);

	const user = (await ctx.context.internalAdapter.findUserById(
		apiKey.referenceId,
	)) as KeyOwner | null;
	if (!user || isBanned(user)) return false;

	const customCheck = getCustomCheck(opts);
	if (customCheck) {
		// Compared strictly so that an object like `{ success: false }` is denied.
		return (await customCheck({ user, permissions, ctx })) === true;
	}

	const adminPlugin = ctx.context.getPlugin("admin") as {
		options?: AdminOptions | undefined;
	} | null;
	const { hasAdminPermission } = await import("better-auth/plugins/admin");
	return hasAdminPermission({
		userId: user.id,
		role: user.role ?? undefined,
		options: adminPlugin?.options,
		permissions,
	});
}
