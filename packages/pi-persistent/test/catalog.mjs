export const catalog = { models: [{
  slug: 'gpt-6.3-astra',
  supports_reasoning_effort_updates: true,
  supported_reasoning_levels: [{ effort: 'persistent' }],
  model_messages: { persistent_turn_budget: { budget_seconds: 86400, refresh_interval_seconds: 43200 } },
}] };
