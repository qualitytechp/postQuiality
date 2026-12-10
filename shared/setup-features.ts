/**
 * Features the owner picks while setting up a new install. Each one is an
 * existing settings key that stays editable afterwards from Settings; the
 * defaults match what a fresh install had before this choice existed.
 */
export const SETUP_FEATURES = [
  { key: 'cash_session_required', default: true },
  { key: 'receivables_enabled', default: false },
  { key: 'purchases_enabled', default: false },
  { key: 'loyalty_enabled', default: true },
  { key: 'split_checks_enabled', default: false },
  { key: 'kds_enabled', default: true },
  { key: 'kot_printing_enabled', default: true },
  { key: 'server_app_enabled', default: true },
] as const;

export type SetupFeatureKey = typeof SETUP_FEATURES[number]['key'];
export type SetupFeatureChoices = Record<SetupFeatureKey, boolean>;

export function defaultSetupFeatures(): SetupFeatureChoices {
  return Object.fromEntries(SETUP_FEATURES.map((f) => [f.key, f.default])) as SetupFeatureChoices;
}

/**
 * Validates the wizard's `features` payload into settings values. Omitted keys
 * keep their default; a non-boolean value or an unknown key is an error.
 */
export function resolveSetupFeatures(raw: unknown): { ok: true; settings: Record<SetupFeatureKey, string> } | { ok: false; error: string } {
  const choices = defaultSetupFeatures();
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'features must be an object' };
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!(key in choices)) return { ok: false, error: `Unknown feature: ${key}` };
      if (typeof value !== 'boolean') return { ok: false, error: `Feature ${key} must be true or false` };
      choices[key as SetupFeatureKey] = value;
    }
  }
  const settings = Object.fromEntries(
    Object.entries(choices).map(([key, on]) => [key, on ? 'true' : 'false']),
  ) as Record<SetupFeatureKey, string>;
  return { ok: true, settings };
}
