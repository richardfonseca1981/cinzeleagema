import type { OrderStatus } from "../types";

// Compartilhado por OrderList.tsx e OrderDetail.tsx (feat/admin-pedidos-lista
// e feat/admin-pedidos-detalhe) — mesmo rótulo/cor em qualquer tela que
// mostre o status do pedido.
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  criado: "Criado (WhatsApp)",
  aguardando_pagamento: "Aguardando pagamento",
  pago: "Pago",
  enviado: "Enviado",
  entregue: "Entregue",
  expirado: "Expirado",
  cancelado: "Cancelado",
  reembolsado: "Reembolsado",
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const isPago = status === "pago";
  const isTerminalNegativo = status === "expirado" || status === "cancelado";
  const className = isPago
    ? "border-[#22C55E] bg-[#F0FDF4] text-[#15803D]"
    : isTerminalNegativo
      ? "border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]"
      : "border-[#5F84BA] bg-[#EFF4FB] text-[#2C5282]";
  return <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${className}`}>{ORDER_STATUS_LABELS[status]}</span>;
}

export function ManualReviewBadge({ reason }: { reason: string | null }) {
  return (
    <span
      title={reason ?? undefined}
      className="rounded-full border border-[#EF4444] bg-[#FEF2F2] px-2 py-0.5 text-xs font-medium text-[#B91C1C]"
    >
      Revisão manual
    </span>
  );
}
