import type { BetterAuthOptions } from "@better-auth/core";

/** 60 characters: longer than an id column, shorter than a unique column. */
export const longClientId =
	"https://client.example.com/.well-known/oauth/client-metadata";

/** A table whose foreign key references a unique column other than `id`. */
export const foreignKeyLengthOptions = {
	plugins: [
		{
			id: "foreign-key-length",
			schema: {
				fkClient: {
					fields: { clientId: { type: "string", unique: true } },
				},
				fkGrant: {
					fields: {
						clientId: {
							type: "string",
							references: { model: "fkClient", field: "clientId" },
							index: true,
						},
					},
				},
			},
		},
	],
} satisfies BetterAuthOptions;
