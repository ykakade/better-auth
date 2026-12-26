import type { ApiKeyContext } from "./adapter";
import { API_KEY_TABLE_NAME } from "./constants";
import type { ApiKey } from "./types";

let lastChecked: Date | null = null;

export async function deleteAllExpiredApiKeys(
	ctx: Pick<ApiKeyContext["context"], "adapter" | "logger">,
	byPassLastCheckTime = false,
): Promise<void> {
	if (lastChecked && !byPassLastCheckTime) {
		const now = new Date();
		const diff = now.getTime() - lastChecked.getTime();
		if (diff < 10000) {
			return;
		}
	}
	lastChecked = new Date();
	await ctx.adapter
		.deleteMany({
			model: API_KEY_TABLE_NAME,
			where: [
				{
					field: "expiresAt" satisfies keyof ApiKey,
					operator: "lt",
					value: new Date(),
				},
				{
					field: "expiresAt",
					operator: "ne",
					value: null,
				},
			],
		})
		.catch((error) => {
			ctx.logger.error(`Failed to delete expired API keys:`, error);
		});
}
