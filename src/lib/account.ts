// Customer accounts: shapes and checks shared by the account page, the
// checkout and the Workers' API. No server code, so the browser can use it.

export interface Address {
  id: string;
  label: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
}

export interface CustomerData {
  addresses?: Address[];
  /** id of the address checkout picks first. */
  default_address?: string;
}

export interface Customer {
  id: string;
  email: string;
  name: string;
  phone: string;
  data: CustomerData;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

/** What the browser gets about the signed-in customer. */
export interface Me {
  email: string;
  name: string;
  phone: string;
  addresses: Address[];
  default_address: string;
}

export const MAX_ADDRESSES = 5;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const normEmail = (v: unknown) => String(v ?? '').trim().toLowerCase().slice(0, 120);

const clip = (v: unknown, n: number) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);

/** Cleans one address; returns an error message instead when it is incomplete. */
export function cleanAddress(a: Partial<Address> | null | undefined, id: string): Address | string {
  const out: Address = {
    id: /^[\w-]{1,40}$/.test(String(a?.id ?? '')) ? String(a!.id) : id,
    label: clip(a?.label, 30) || 'Home',
    address: clip(a?.address, 300),
    city: clip(a?.city, 60),
    state: clip(a?.state, 60),
    pincode: String(a?.pincode ?? '').replace(/\D/g, '').slice(0, 6),
  };
  if (out.address.length < 5) return 'Please enter the house, street and area.';
  if (!out.city || !out.state) return 'Please enter the city and state.';
  if (!/^[1-9]\d{5}$/.test(out.pincode)) return 'Please enter a 6-digit pincode.';
  return out;
}

export const sameAddress = (a: Pick<Address, 'address' | 'pincode'>, b: Pick<Address, 'address' | 'pincode'>) =>
  a.pincode === b.pincode && a.address.toLowerCase().replace(/\W+/g, '') === b.address.toLowerCase().replace(/\W+/g, '');

export function toMe(c: Customer): Me {
  const addresses = c.data.addresses ?? [];
  return {
    email: c.email,
    name: c.name,
    phone: c.phone,
    addresses,
    default_address: addresses.some((a) => a.id === c.data.default_address) ? c.data.default_address! : addresses[0]?.id ?? '',
  };
}
