import type { PaymentStatus } from "@prisma/client";

// Máquina de estados do PAYMENT (não confundir com lib/orderStatus.ts, que é
// do Order) — mesmo padrão: módulo puro, só a tabela + uma função.
//
// pending -> approved: provedor confirmou o Pix.
// pending -> rejected|expired|cancelled: Pix não virou pagamento.
// approved -> refunded: único jeito de desfazer um pagamento aprovado.
// Qualquer estado terminal (rejected/expired/cancelled/refunded) não sai
// para lugar nenhum.
const PAYMENT_STATUS_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  pending: ["approved", "rejected", "expired", "cancelled"],
  approved: ["refunded"],
  rejected: [],
  expired: [],
  cancelled: [],
  refunded: [],
};

// O MESMO status repetido é sempre aceito (idempotente — webhook duplicado
// não é erro) mesmo sem estar listado como "transição" (não é uma transição,
// é o mesmo estado de novo). Qualquer transição fora da tabela acima (ex.:
// "expired" depois de "approved") é rejeitada — aplyPaymentEvent trata isso
// como evento fora de ordem: ignora e loga, nunca lança nem regride o dado.
export function canApplyPaymentStatus(current: PaymentStatus, next: PaymentStatus): boolean {
  if (current === next) return true;
  return PAYMENT_STATUS_TRANSITIONS[current].includes(next);
}
