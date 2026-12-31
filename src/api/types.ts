// Copyright (c) 2026 Chea Phearom. All rights reserved.
// Proprietary and confidential: see the LICENSE file.
export type Role = 'SUPER_ADMIN' | 'ADMIN' | 'STORE_MANAGER' | 'CASHIER';

export interface StoreRef { id: string; code: string; name: string }

export interface Me {
  id: string;
  /** Empty for a PIN-only cashier */
  email: string | null;
  /** Has a 4-digit PIN for signing in on a set-up till */
  hasPin?: boolean;
  fullName: string;
  role: Role;
  stores: StoreRef[];
  /** Store managers: zone names whose stores they open */
  zones?: string[];
  /** Admins: the owner areas a super admin allowed */
  permissions?: string[];
  /** Time zone reports count days in */
  timezone?: string;
}

export interface Store extends StoreRef {
  /** The zone the store is in, by name (e.g. Zone 21); managers given the zone open every store in it */
  zone?: string | null;
  /** This store's id in the BROWN system (used by the menu sync) */
  externalId?: string | null;
  address?: string | null;
  phone?: string | null;
  /** Receipt header (tax / GDT) */
  receiptCompany?: string | null;
  receiptCompanyKm?: string | null;
  vatTin?: string | null;
  receiptAddress?: string | null;
  isFranchise?: boolean;
  currency: string;
  taxRate: string;
  isActive: boolean;
  hasKitchen?: boolean;
  onlineOrdering?: boolean;
  khqrAccountId?: string | null;
}

export interface Category { id: string; name: string; nameKm?: string | null; parentId: string | null; imageUrl?: string | null; activeImageUrl?: string | null; _count?: { products: number } }

export interface Product {
  id: string;
  sku: string;
  barcode: string | null;
  name: string;
  description?: string | null;
  categoryId: string | null;
  category?: { id: string; name: string } | null;
  unit: string;
  costPrice: string;
  sellPrice: string;
  taxable: boolean;
  trackStock: boolean;
  isActive: boolean;
  price?: string;
  stock?: string;
  /** with a store: this store sells the product */
  listed?: boolean;
  isIngredient?: boolean;
}

export const ROLE_LABEL: Record<Role, string> = {
  SUPER_ADMIN: 'Super admin',
  ADMIN: 'Admin',
  STORE_MANAGER: 'Store manager',
  CASHIER: 'Cashier',
};

export const PAYMENT_METHODS = ['CASH', 'CARD', 'KHQR', 'BANK_TRANSFER', 'WALLET', 'E_WALLET', 'DELIVERY_PARTNER', 'OTHER'] as const;
