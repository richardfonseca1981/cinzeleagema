// Contrato EXATO de backend/src/schemas/checkout.schema.ts e
// backend/src/routes/checkout.routes.ts — nomes de campo idênticos de
// propósito (nunca inventar/renomear). Valores monetários chegam como
// STRING (Prisma.Decimal serializado, ver backend orderTotals.ts), nunca
// number — formatar sempre via lib/payments/format.ts.

export interface CheckoutItemInput {
  productId: string;
  quantity: 1;
}

export interface CheckoutBuyerInput {
  name: string;
  phone: string;
  email: string;
  document: string;
}

export interface CheckoutAddressInput {
  postalCode: string;
  street: string;
  number: string;
  complement?: string | null;
  neighborhood: string;
  city: string;
  state: string;
}

export interface CheckoutInsuranceInput {
  included: boolean;
  acknowledgedDecline?: boolean;
}

export interface CheckoutRequest {
  items: CheckoutItemInput[];
  buyer: CheckoutBuyerInput;
  address: CheckoutAddressInput;
  insurance: CheckoutInsuranceInput;
}

export interface CheckoutSummary {
  itemsTotal: string;
  shippingCost: string;
  insuranceCost: string;
}

export interface CheckoutResult {
  orderId: string; // publicToken — nunca o id interno do Order
  totalAmount: string;
  summary: CheckoutSummary;
  pixCopyPaste: string;
  pixQrCode: string;
  expiresAt: string;
}

// GET /api/checkout/:orderId/status — resposta minimalista de propósito
// (ver backend CONTEXT.md): nunca tem pixCopyPaste/pixQrCode/totalAmount.
export interface CheckoutStatusResult {
  orderStatus: string;
  paymentStatus: string | null;
  expiresAt: string | null;
}
