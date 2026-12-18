/** The direct-answer allowance belongs to one ChatGPT plan registration. */
export type PlanChatPolicy = Readonly<{
  profileId: string | null;
  available: boolean;
  enabled: boolean;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
}>;

export type PlanChatPolicyUpdate = Readonly<{ profileId: string; enabled: boolean; dailyLimit?: number }>;
export type PlanChatResult = Readonly<{
  id: string | null;
  requestedModel: "gpt-6.2-sol" | "gpt-6.2-astra";
  model: string | null;
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
}>;
