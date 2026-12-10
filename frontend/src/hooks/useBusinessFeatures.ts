import { useAuthStore } from '@/store/auth';
import { usePosSettingsStore } from '@/store/pos-settings';
import { PERMISSION_CAPABILITIES, ROLE_DEFINITIONS } from '@shared/role-permissions';

export type OrderType = 'dine_in' | 'takeaway' | 'delivery' | 'online';

const RESTAURANT_ORDER_TYPES: readonly OrderType[] = ['dine_in', 'takeaway', 'delivery', 'online'];
const COUNTER_ORDER_TYPES: readonly OrderType[] = ['takeaway'];

const RESTAURANT_ONLY_ROLES = new Set<string>(['server', 'chef']);
const RESTAURANT_ONLY_CAPABILITIES = new Set<string>(['tablesManage', 'tablesMoveOrders', 'kds', 'kdsPairing', 'kitchenStations']);
const COUNTER_ROLE_DEFINITIONS = ROLE_DEFINITIONS.filter(({ id }) => !RESTAURANT_ONLY_ROLES.has(id));
const COUNTER_CAPABILITIES = PERMISSION_CAPABILITIES.filter(({ id }) => !RESTAURANT_ONLY_CAPABILITIES.has(id));

/**
 * Which restaurant capabilities this business uses. Screens ask this instead
 * of checking the business type themselves, so a store that turns tables or
 * the kitchen display on in Settings gets the matching UI with no code change.
 */
export function useBusinessFeatures() {
  const businessType = useAuthStore((s) => s.currentTenant?.business_type) ?? 'restaurant';
  const tablesRequired = usePosSettingsStore((s) => s.tablesRequired);
  const kdsEnabled = usePosSettingsStore((s) => s.kdsEnabled);
  const isRestaurant = businessType === 'restaurant';
  return {
    isRestaurant,
    /** Seating: table picker, table filters, dine-in. */
    tables: isRestaurant && tablesRequired,
    /** Kitchen display: lines move through pending → preparing → ready → served. */
    kitchen: isRestaurant && kdsEnabled,
    orderTypes: isRestaurant ? RESTAURANT_ORDER_TYPES : COUNTER_ORDER_TYPES,
    /** Staff roles offered: a counter store has no waiters or kitchen staff. */
    roleDefinitions: isRestaurant ? ROLE_DEFINITIONS : COUNTER_ROLE_DEFINITIONS,
    permissionCapabilities: isRestaurant ? PERMISSION_CAPABILITIES : COUNTER_CAPABILITIES,
  };
}
