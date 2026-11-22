export interface Product {
  id: number;
  productCode: string;
  name: string;
  mrp: number;
  sellingPrice: number;
  size: string;
  stock: number;
  image: string;
  category: string;
  color: string;
  video: string;
  isNewArrival?: boolean;
  addedAt?: string;
}

export interface GroupedProduct {
  name: string;
  category: string;
  cost: number;
  mrp: number;
  discount: number;
  image: string;
  isNewArrival?: boolean;
  addedAt?: string;
  items: Product[];
}

export interface Banner {
  id: number;
  image: string;
  title?: string;
}

export interface Category {
  category: string;
  image: string;
}

export type CampaignMode = 'auto' | 'manual' | 'off';

export interface CampaignSettings {
  mode: CampaignMode;
  selectedFestiveId: string;
  autoUpgradeBanner: boolean;
  extraDiscountPercent: number;
  extraDiscountCategory: string;
  customHeadline: string;
  customSubtitle: string;
}

export interface CategoryDiscountRule {
  category: string;
  discountPercent: number;
}

export type OrderStatus =
  | 'Pending'
  | 'Accepted'
  | 'Packed'
  | 'Shipped'
  | 'Delivered'
  | 'Cancelled';

export interface Order {
  rowId: number;
  id: number;
  customer: string;
  phone: string;
  pincode: string;
  state: string;
  city: string;
  address: string;
  product: string;
  size: string;
  color: string;
  quantity: number;
  total: number;
  status: OrderStatus;
  payment: 'Yes' | 'No';
  paymentRef: string;
  deliveryRef: string;
  orderDate: string;
  source?: string;
  docId?: string;
}

export interface PosSale {
  billId: string;
  date: string;
  customer: string;
  phone: string;
  productCode: string;
  product: string;
  size: string;
  color: string;
  qty: number;
  unitPrice: number;
  total: number;
  payment: string;
}

export interface Review {
  orderId: number;
  customer: string;
  product: string;
  rating: number;
  review: string;
  date: string;
}

export interface CartItem {
  product: Product;
  qty: number;
  size: string;
  selectedColor: string;
}

export interface PosCartItem {
  code: string;
  product: Product;
  qty: number;
  unitPrice: number;
  stock: number;
  total: number;
}

export interface LastOrderInfo {
  orderId: number;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerState: string;
  customerCity: string;
  customerPincode: string;
  orderTotal: number;
  orderMessage: string;
  items: CartItem[];
}

export interface LastPosInvoice {
  billId: string;
  orderId: number;
  date: string;
  customer: string;
  phone: string;
  payment: string;
  total: number;
  items: Array<{
    name: string;
    code: string;
    qty: number;
    unitPrice: number;
    total: number;
  }>;
}
