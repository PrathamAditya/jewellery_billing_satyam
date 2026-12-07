import type { CustomerAdvanceRow, OrderListResponse, OrderRemindersResponse, OrderResponse } from "@jewellery/shared";
import { api } from "../api";

export const listOrders = (q: string, cursor?: string | null) => api<OrderListResponse>(`/api/orders?q=${encodeURIComponent(q)}${cursor ? `&cursor=${cursor}` : ""}`);
export const getOrder = (id: string) => api<OrderResponse>(`/api/orders/${id}`);
export const createOrder = (body: Record<string, unknown>) => api<OrderResponse>("/api/orders", { method: "POST", body });
export const closeOrder = (id: string) => api<OrderResponse>(`/api/orders/${id}/close`, { method: "POST" });
export const cancelOrder = (id: string, body: Record<string, unknown>) => api<OrderResponse>(`/api/orders/${id}/cancel`, { method: "POST", body });
export const customerAdvances = (customerId: string) => api<{ items: CustomerAdvanceRow[] }>(`/api/customers/${customerId}/advances`);

/** Spec 016b: open orders of one customer, for the "add to an existing order" choice. */
export const openOrdersOf = (customerId: string) => api<OrderListResponse>(`/api/orders?customerId=${customerId}&status=open`);
export const getReminders = () => api<OrderRemindersResponse>("/api/orders/reminders");
export const updateOrder = (id: string, body: Record<string, unknown>) => api<OrderResponse>(`/api/orders/${id}`, { method: "PATCH", body });
export const addOrderItem = (id: string, body: Record<string, unknown>) => api<OrderResponse>(`/api/orders/${id}/items`, { method: "POST", body });
export const updateOrderItem = (id: string, itemId: string, body: Record<string, unknown>) => api<OrderResponse>(`/api/orders/${id}/items/${itemId}`, { method: "PATCH", body });
export const removeOrderItem = (id: string, itemId: string, reason?: string) => api<OrderResponse>(`/api/orders/${id}/items/${itemId}/remove`, { method: "POST", body: { reason } });
export const lockOrderRates = (id: string) => api<{ order: OrderResponse; locked: number; skipped: { itemId: string; description: string; reason: string }[] }>(`/api/orders/${id}/lock-rates`, { method: "POST", body: {} });
export const makeFinalBill = (id: string, billId: string) => api<{ order: OrderResponse; invoice: { id: string; invoiceNo: string; payablePaise: number } }>(`/api/orders/${id}/final-bill`, { method: "POST", body: { id: billId } });
