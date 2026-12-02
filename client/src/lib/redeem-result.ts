import type { StaffRewardDetail } from "@/lib/api-types";

/** Staff-created customers have no welcome reward until they scan the QR. Shared with Contacts. */
export const NO_QR_REWARD_COPY = "None yet. Added at the counter, no QR sign-up.";

export type RedeemResult =
  | { kind: "valid"; reward: StaffRewardDetail; name: string; phone?: string }
  | { kind: "done"; reward: StaffRewardDetail; name: string }
  | { kind: "used"; reward: StaffRewardDetail; name: string }
  | { kind: "expired"; reward: StaffRewardDetail; name: string }
  | { kind: "not_found" }
  | { kind: "no_welcome"; name: string }
  | { kind: "error"; message: string };

export function resultFromReward(reward: StaffRewardDetail, name: string): RedeemResult {
  if (reward.status === "redeemed") return { kind: "used", reward, name };
  if (reward.status === "expired") return { kind: "expired", reward, name };
  return { kind: "valid", reward, name };
}
