import type { OrderStatus, ProductCustomField } from '../shared/orderLogic';

export interface Category {
  id: number;
  slug: string;
  name: string;
  description: string;
  display_order: number;
  is_under_maintenance: number;
}

export interface Product {
  id: number;
  category_id: number;
  category_slug: string;
  category_name: string;
  category_under_maintenance: number;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  price_inr: number;
  turnaround_days: number;
  revision_limit: number;
  image_url: string;
  form_schema: ProductCustomField[];
  deliverables: string[];
  is_active: number;
}

export interface OrderSummary {
  id: number;
  order_number: string;
  user_id: number;
  product_id: number;
  product_slug: string;
  status: OrderStatus;
  currency: string;
  amount_paise: number;
  product_snapshot_title: string;
  reference_order_number?: string;
  category_slug?: string;
  category_name?: string;
  project_title?: string;
  customer_full_name?: string;
  customer_email?: string;
  enrollment_number?: string;
  deadline_date?: string;
  turnaround_days: number;
  revision_limit: number;
  revision_count: number;
  attachment_count?: number;
  approved_delivery_id?: number | null;
  paid_at?: string | null;
  approved_at?: string | null;
  delivered_at?: string | null;
  created_at: string;
}

export interface OrderHistoryItem {
  id: number;
  from_status: string | null;
  to_status: string;
  note: string;
  actor_name?: string;
  actor_role?: string;
  created_at: string;
}

export interface SupportTicket {
  id: number;
  ticket_number: string;
  order_id: number | null;
  order_number?: string | null;
  customer_email?: string;
  customer_name?: string;
  subject: string;
  message: string;
  status: 'open' | 'in_review' | 'resolved';
  admin_reply: string;
  created_at: string;
  updated_at: string;
}
