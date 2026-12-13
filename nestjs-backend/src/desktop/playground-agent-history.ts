// Native request storage limits, independent of each user-approved budget.
// Keep in sync with models/playground_agent.py.
export const AGENT_HISTORY_LIMITS = {
	groups: 256,
	calls: 512,
	characters: 786_432,
	bytes: 1_048_576,
} as const;
