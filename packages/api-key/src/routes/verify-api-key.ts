import { createAuthEndpoint } from "@better-auth/core/api";
import * as z from "zod";
import type { PredefinedApiKeyOptions } from "../configuration";
import { verifyKey } from "../validate-api-key";

const verifyApiKeyBodySchema = z.object({
	configId: z
		.string()
		.meta({
			description:
				"Configuration ID to scope verification to. When omitted, the key is validated against its own configuration.",
		})
		.optional(),
	key: z.string().meta({
		description: "The key to verify",
	}),
	permissions: z
		.record(z.string(), z.array(z.string()))
		.meta({
			description: "The permissions to verify.",
		})
		.optional(),
});

export function verifyApiKey({
	configurations,
}: {
	configurations: PredefinedApiKeyOptions[];
}) {
	return createAuthEndpoint.serverOnly(
		{
			method: "POST",
			body: verifyApiKeyBodySchema,
		},
		async (ctx) => {
			const { configId, key, permissions } = ctx.body;

			return ctx.json(
				await verifyKey({
					ctx,
					configurations,
					configId,
					key,
					permissions,
					runCustomValidator: (opts) =>
						opts.customAPIKeyValidator?.({ ctx, key }) ?? true,
				}),
			);
		},
	);
}
