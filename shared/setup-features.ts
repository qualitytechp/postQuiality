/**
 * Features the owner picks while setting up a new install. Each one is an
 * existing settings key that stays editable afterwards from Settings; the
 * defaults match what a fresh install had before this choice existed.
 */
export const BUSINESS_TYPES = ['restaurant', 'supermarket'] as const;

export type BusinessType = typeof BUSINESS_TYPES[number];

export function isBusinessType(value: unknown): value is BusinessType {
  return typeof value === 'string' && (BUSINESS_TYPES as readonly string[]).includes(value);
}

// `restaurantOnly` features drive the kitchen, tables or waiters; a supermarket
// never sees them in the wizard and setup stores them off.
export const SETUP_FEATURES = [
  { key: 'cash_session_required', default: true, restaurantOnly: false },
  { key: 'receivables_enabled', default: false, restaurantOnly: false },
  { key: 'purchases_enabled', default: false, restaurantOnly: false },
  { key: 'loyalty_enabled', default: true, restaurantOnly: false },
  { key: 'split_checks_enabled', default: false, restaurantOnly: true },
  { key: 'kds_enabled', default: true, restaurantOnly: true },
  { key: 'kot_printing_enabled', default: true, restaurantOnly: true },
  { key: 'server_app_enabled', default: true, restaurantOnly: true },
] as const;

export type SetupFeatureKey = typeof SETUP_FEATURES[number]['key'];
export type SetupFeatureChoices = Record<SetupFeatureKey, boolean>;

export function setupFeaturesFor(businessType: BusinessType) {
  return SETUP_FEATURES.filter((f) => businessType === 'restaurant' || !f.restaurantOnly);
}

export function defaultSetupFeatures(businessType: BusinessType = 'restaurant'): SetupFeatureChoices {
  return Object.fromEntries(
    SETUP_FEATURES.map((f) => [f.key, f.restaurantOnly && businessType !== 'restaurant' ? false : f.default]),
  ) as SetupFeatureChoices;
}

/**
 * Validates the wizard's `features` payload into settings values. Omitted keys
 * keep their default; a non-boolean value, an unknown key, or a restaurant-only
 * feature turned on for another business type is an error.
 */
export function resolveSetupFeatures(raw: unknown, businessType: BusinessType = 'restaurant'): { ok: true; settings: Record<SetupFeatureKey, string> } | { ok: false; error: string } {
  const choices = defaultSetupFeatures(businessType);
  const available = new Set<string>(setupFeaturesFor(businessType).map((f) => f.key));
  if (raw !== undefined && raw !== null) {
    if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'features must be an object' };
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!(key in choices)) return { ok: false, error: `Unknown feature: ${key}` };
      if (typeof value !== 'boolean') return { ok: false, error: `Feature ${key} must be true or false` };
      if (value && !available.has(key)) return { ok: false, error: `Feature ${key} is not available for ${businessType}` };
      choices[key as SetupFeatureKey] = value;
    }
  }
  const settings = Object.fromEntries(
    Object.entries(choices).map(([key, on]) => [key, on ? 'true' : 'false']),
  ) as Record<SetupFeatureKey, string>;
  return { ok: true, settings };
}
