import type { SettlementResponse } from "@jewellery/shared";
import { api } from "../api";

export const getSettlement = (invoiceId: string) => api<SettlementResponse>(`/api/invoices/${invoiceId}/settlement`);
export const saveSettlementRemarks = (invoiceId: string, remarks: string | null) =>
  api<SettlementResponse>(`/api/invoices/${invoiceId}/settlement`, { method: "PUT", body: { remarks } });
export const useAdvances = (invoiceId: string, allocations: { paymentId: string; amountPaise: number }[], allowOtherCustomer = false) =>
  api<SettlementResponse>(`/api/invoices/${invoiceId}/advance-allocations`, { method: "POST", body: { allocations, ...(allowOtherCustomer ? { allowOtherCustomer: true } : {}) } });
export const customerAdvanceList = (customerId: string) =>
  api<{ items: { paymentId: string; mode?: string; receiptNo: string | null; orderNo: string | null; receiptDate: string; kind: string; amountPaise: number; remainingPaise: number }[] }>(`/api/customers/${customerId}/advances`);
export const writeOffBalance = (invoiceId: string, body: { id?: string; amountPaise: number; reason?: string | null }) =>
  api<{ id: string; amountPaise: number; balanceDuePaise: number }>(`/api/invoices/${invoiceId}/writeoffs`, { method: "POST", body });
export const reverseWriteOff = (invoiceId: string, writeOffId: string, reason: string) =>
  api<{ id: string; balanceDuePaise: number }>(`/api/invoices/${invoiceId}/writeoffs/${writeOffId}/reverse`, { method: "POST", body: { reason } });
