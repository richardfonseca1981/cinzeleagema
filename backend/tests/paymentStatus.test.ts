import { describe, expect, it } from "vitest";
import type { PaymentStatus } from "@prisma/client";
import { canApplyPaymentStatus } from "../src/lib/payment/paymentStatus";

const ALL: PaymentStatus[] = ["pending", "approved", "rejected", "expired", "cancelled", "refunded"];

describe("canApplyPaymentStatus", () => {
  it.each([
    ["pending", "approved"],
    ["pending", "rejected"],
    ["pending", "expired"],
    ["pending", "cancelled"],
    ["approved", "refunded"],
  ] as const)("permite %s -> %s", (from, to) => {
    expect(canApplyPaymentStatus(from, to)).toBe(true);
  });

  it.each(ALL)("o mesmo status repetido (%s -> %s) é sempre aceito (idempotente)", (status) => {
    expect(canApplyPaymentStatus(status, status)).toBe(true);
  });

  it.each([
    ["approved", "expired"], // o caso explícito do pedido: expired depois de approved é ignorado
    ["approved", "rejected"],
    ["approved", "pending"],
    ["approved", "cancelled"],
    ["rejected", "approved"],
    ["rejected", "pending"],
    ["expired", "approved"],
    ["expired", "pending"],
    ["cancelled", "approved"],
    ["refunded", "approved"],
    ["refunded", "pending"],
  ] as const)("não permite %s -> %s", (from, to) => {
    expect(canApplyPaymentStatus(from, to)).toBe(false);
  });
});
