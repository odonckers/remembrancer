export type PlanId = "self_hosted" | "free" | "pro" | "team";

export type Plan = {
  id: PlanId;
  name: string;
  maxMemories: number;
  maxAgents: number;
  maxPeople: number;
};

/** Hosted plan limits. Self-hosted installs use "self_hosted", which has no limits. */
export const PLANS: Record<PlanId, Plan> = {
  self_hosted: { id: "self_hosted", name: "Self-hosted", maxMemories: Infinity, maxAgents: Infinity, maxPeople: Infinity },
  free: { id: "free", name: "Free", maxMemories: 1_000, maxAgents: 3, maxPeople: 5 },
  pro: { id: "pro", name: "Pro", maxMemories: 100_000, maxAgents: 25, maxPeople: 50 },
  team: { id: "team", name: "Team", maxMemories: 1_000_000, maxAgents: 250, maxPeople: 1_000 },
};

export const planFor = (id: string): Plan => PLANS[id as PlanId] ?? PLANS.free;
