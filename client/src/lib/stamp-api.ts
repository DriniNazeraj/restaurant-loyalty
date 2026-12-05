import { enc, query, request } from "@/lib/api";
import type { CreateStaffContactRequest, GiveStampRewardResponse, StampCustomerState } from "@/lib/api-types";

/** Stamp card endpoints (docs/api.md). Kept out of api.ts so the public landing entry stays small. */
export const stampApi = {
  /** Exact-phone lookup. A 404 means "no such customer". Never returns a list. */
  lookupByPhone: (token: string, phone: string, signal?: AbortSignal) =>
    request<StampCustomerState>(`/api/contacts/by-phone${query({ phone })}`, { token, signal }),
  /** Pass QR lookup (`rlp_` code, docs/api.md): same body as by-phone. 400 = not a pass code, 404 = unknown pass. */
  lookupByPass: (token: string, code: string, signal?: AbortSignal) =>
    request<StampCustomerState>(`/api/contacts/by-pass${query({ code })}`, { token, signal }),
  createContact: (token: string, body: CreateStaffContactRequest) =>
    request<StampCustomerState>("/api/contacts", { method: "POST", token, body }),
  /** No body: the 60 s block has no override (no confirmRepeat). */
  addStamp: (token: string, contactId: string) =>
    request<StampCustomerState>(`/api/contacts/${enc(contactId)}/stamps`, { method: "POST", token, body: {} }),
  undoStamp: (token: string, contactId: string) =>
    request<StampCustomerState>(`/api/contacts/${enc(contactId)}/stamps/undo`, { method: "POST", token }),
  giveReward: (token: string, contactId: string) =>
    request<GiveStampRewardResponse>(`/api/contacts/${enc(contactId)}/stamps/give-reward`, { method: "POST", token }),
};
