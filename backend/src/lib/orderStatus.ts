import type { OrderStatus } from "@prisma/client";

// Máquina de estados do pedido (feat/pagamento-modelo, ver CONTEXT.md
// "Pagamento – modelo" e model Order em prisma/schema.prisma). Módulo PURO
// de propósito: sem import de prisma/lib/prisma nem de nenhuma rota — só a
// tabela de transições e as duas funções abaixo. Ninguém chama isto ainda
// (nenhuma rota grava um status diferente de "criado" neste PR).
//
// Regras já confirmadas:
//  - criado -> aguardando_pagamento: comprador escolheu Pix no checkout.
//  - aguardando_pagamento -> pago: webhook/consulta ao provedor confirmou.
//  - pago -> enviado -> entregue: fluxo normal de pós-venda (admin marca).
//  - criado|aguardando_pagamento -> expirado: Pix não pago a tempo (ver
//    investigação de pagamento, reserva com expiresAt).
//  - criado|aguardando_pagamento -> cancelado: antes de qualquer pagamento
//    confirmado (comprador desistiu, erro de estoque etc.).
//  - pago -> reembolsado: único jeito de "desfazer" um pedido já pago —
//    por isso NÃO existe pago -> cancelado (uma vez pago, só reembolso
//    devolve o dinheiro; "cancelado" sem reembolso não faz sentido com
//    dinheiro já na conta da loja).
//
// PENDÊNCIA (não implementada aqui, de propósito — instrução explícita de
// não permitir sem ter certeza): enviado -> reembolsado e
// entregue -> reembolsado NÃO estão na tabela abaixo. A Política de Troca e
// Devolução já promete reembolso em caso de extravio/avaria no transporte
// (depois do envio) e em caso de vício do produto (depois da entrega, até
// 90 dias) — então um reembolso DEPOIS de enviado/entregue provavelmente
// precisa existir, mas a regra exata (reembolso total? parcial? quem
// aciona?) não foi confirmada para esta máquina de estados. Decidir com o
// Richard/Felipe antes de liberar essas transições num PR futuro.
const ORDER_STATUS_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  criado: ["aguardando_pagamento", "expirado", "cancelado"],
  aguardando_pagamento: ["pago", "expirado", "cancelado"],
  pago: ["enviado", "reembolsado"],
  enviado: ["entregue"],
  entregue: [],
  expirado: [],
  cancelado: [],
  reembolsado: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[from].includes(to);
}

export class InvalidOrderTransitionError extends Error {
  constructor(
    public readonly from: OrderStatus,
    public readonly to: OrderStatus
  ) {
    super(`Transição de pedido inválida: ${from} -> ${to}`);
    this.name = "InvalidOrderTransitionError";
  }
}

// Lança InvalidOrderTransitionError quando a transição não é permitida —
// quem chamar decide como tratar (as rotas que vão usar isto ainda não
// existem neste PR).
export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) {
    throw new InvalidOrderTransitionError(from, to);
  }
}

// Estados sem nenhuma transição de saída (fim de linha) — exposto para
// quem quiser checar "esse pedido já terminou?" sem duplicar a tabela acima.
export function isTerminalStatus(status: OrderStatus): boolean {
  return ORDER_STATUS_TRANSITIONS[status].length === 0;
}
