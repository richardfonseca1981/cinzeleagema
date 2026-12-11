import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { reservePiece, releaseReservation, PieceUnavailableError } from "../reservation/reservationService";
import { computeOrderTotals } from "./orderTotals";
import { createPixPayment } from "./paymentService";
import { CheckoutPieceUnavailableError } from "./errors";
import type { CheckoutInput } from "../../schemas/checkout.schema";

// Orquestra POST /api/checkout (feat/pagamento-checkout-api): cria o Order,
// reserva TODAS as peças (tudo ou nada), congela o total (itens + frete
// SOMENTE PAC + seguro) e gera o Pix. Nenhuma rota chamava este caminho
// antes deste PR — createPixPayment/computeOrderTotals já existiam
// (feat/pagamento-interface, feat/pagamento-frete-pedido), só não tinham
// nenhum ponto de entrada HTTP.

export interface CheckoutResult {
  publicToken: string;
  itemsTotal: Prisma.Decimal;
  shippingCost: Prisma.Decimal;
  insuranceCost: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  pixCopyPaste: string;
  pixQrCode: string;
  expiresAt: Date;
}

// Token de acesso público ao pedido (GET /api/checkout/:orderId/status) —
// NUNCA o id interno do Order (cuid, previsível o suficiente por carregar
// timestamp+contador — ver investigação desta PR). 32 bytes aleatórios
// (node:crypto, CSPRNG) codificados em hex, guardados em Order.publicToken
// (nullable, índice único — ver migration). O pedido do WhatsApp
// (POST /api/orders) nunca gera isto; permanece null para esses registros.
function generatePublicToken(): string {
  return randomBytes(32).toString("hex");
}

export async function createCheckout(input: CheckoutInput, now: Date = new Date()): Promise<CheckoutResult> {
  const publicToken = generatePublicToken();

  const order = await prisma.order.create({
    data: {
      customerName: input.buyer.name,
      customerPhone: input.buyer.phone,
      email: input.buyer.email,
      document: input.buyer.document,
      // Snapshot mínimo — só o necessário para orderTotals.parseOrderItems.
      // O preço real NUNCA vem daqui (sempre de Product.price no momento do
      // cálculo, ver orderTotals.ts).
      items: input.items.map((item) => ({ productId: item.productId, quantity: item.quantity })),
      // Legado (POST /api/orders) — não usado por este fluxo de pagamento;
      // ver comentário em orderTotals.ts ("nunca cobra Order.totalEstimate").
      totalEstimate: new Prisma.Decimal(0),
      shippingInsurance: { included: input.insurance.included, valueBRL: null },
      postalCode: input.address.postalCode,
      street: input.address.street,
      addressNumber: input.address.number,
      complement: input.address.complement ?? null,
      neighborhood: input.address.neighborhood,
      city: input.address.city,
      state: input.address.state,
      country: "BR",
      // Distingue do pedido do WhatsApp (POST /api/orders, que nunca passa
      // `channel` e cai no default "whatsapp") — sem isso, o filtro de canal
      // da lista de pedidos do admin (feat/admin-pedidos-lista) não
      // conseguia diferenciar as duas origens (achado da investigação do
      // PR 2 de admin de pedidos).
      channel: "pix",
      publicToken,
    },
  });

  const reservedReservationIds: string[] = [];

  async function releaseAllReserved(): Promise<void> {
    await Promise.all(reservedReservationIds.map((id) => releaseReservation(id).catch(() => {})));
  }

  try {
    for (const item of input.items) {
      const reservation = await reservePiece(item.productId, order.id, now);
      reservedReservationIds.push(reservation.id);
    }

    const totals = await computeOrderTotals(order.id, now);
    const payment = await createPixPayment(order.id, now);

    return {
      publicToken,
      itemsTotal: totals.itemsTotal,
      shippingCost: totals.shippingCost,
      insuranceCost: totals.insuranceCost,
      totalAmount: totals.totalAmount,
      pixCopyPaste: payment.pixCopyPaste!,
      pixQrCode: payment.pixQrCode!,
      expiresAt: payment.expiresAt!,
    };
  } catch (err) {
    // Tudo ou nada: qualquer falha depois de reservar (peça indisponível,
    // frete sem PAC, prazo do Pix insuficiente) libera o que já tinha sido
    // reservado — nunca deixa uma peça travada por um checkout que não vai
    // completar. O Order em si fica órfão em "criado" (mesma situação de
    // qualquer pedido do WhatsApp nunca finalizado — nenhuma limpeza
    // automática existe para isso hoje, não é regressão desta PR).
    await releaseAllReserved();
    if (err instanceof PieceUnavailableError) {
      throw new CheckoutPieceUnavailableError(err.productId);
    }
    throw err;
  }
}
