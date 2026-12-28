import { Prisma } from "@prisma/client";
import type { Order, Payment } from "@prisma/client";
import { prisma } from "../prisma";
import { assertTransition, canTransition } from "../orderStatus";
import { hasActiveReservation } from "../reservation/reservationService";
import { getPaymentProvider } from "./providerFactory";
import { canApplyPaymentStatus } from "./paymentStatus";
import { computeOrderTotals, isShippingQuoteFresh, parseOrderItems } from "./orderTotals";
import { MissingReservationError, OrderNotFoundError, PaymentNotFoundError, PixDeadlineTooSoonError } from "./errors";
import type { NormalizedWebhookEvent } from "./types";

// O Pix nunca pode durar até o exato instante em que a reserva vence (o
// comprador não teria tempo real de pagar no último segundo) — decisão de
// produto (feat/pagamento-checkout-api): o prazo do Pix é o vencimento da
// reserva mais curta do pedido MENOS esta margem.
export const PIX_SAFETY_MARGIN_MINUTES = 2;

// Se, depois de aplicar a margem acima, já faltar menos que isto para o
// prazo do Pix no momento do checkout, não compensa gerar um QR que o
// comprador não teria como pagar — createPixPayment lança
// PixDeadlineTooSoonError em vez de criar a cobrança.
const MIN_MINUTES_REMAINING_TO_CREATE_PIX = 3;

// Serviço de pagamento SEM HTTP (feat/pagamento-interface, PR 3, e
// feat/pagamento-frete-pedido, PR 4, do pagamento — ver CONTEXT.md). Nenhuma
// rota chama isto ainda; é só a lógica que uma rota de checkout e um
// endpoint de webhook vão usar depois.

function isUniqueConstraintViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

// Descrição mostrada pelo provedor Pix ao comprador (ex.: no app do banco) —
// orderNumber (nº de exibição, feat/order-number) no lugar do cuid interno
// sempre que existir; o cuid é só o fallback defensivo. Tipo PRÓPRIO (não
// `Pick<Order, ...>`) de propósito, mesma convenção de
// lib/orderNotification.ts (NewOrderForNotification.orderNumber) — a coluna
// é NOT NULL para todo pedido criado hoje, mas o fallback precisa continuar
// testável mesmo sem um jeito de gravar essa ausência no banco de verdade.
export function paymentDescription(order: { id: string; orderNumber: number | null }): string {
  return order.orderNumber
    ? `Pedido #${order.orderNumber} - Cinzel e a Gema`
    : `Pedido ${order.id} — Cinzel e a Gema`;
}

// Cria (ou devolve, se já existir) o Payment PENDING de um pedido e a
// cobrança Pix correspondente no provedor configurado. Idempotente: se já
// existe um Payment com status=pending para este orderId, devolve ele sem
// chamar o provedor de novo (nenhuma segunda cobrança é criada). Exige que
// TODA peça do pedido tenha uma Reservation ACTIVE ainda válida para este
// MESMO orderId (ver lib/reservation/reservationService.ts, PR 2) — sem
// isso, outra pessoa poderia estar reservando/comprando a mesma peça única
// ao mesmo tempo.
export async function createPixPayment(orderId: string, now: Date = new Date()): Promise<Payment> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new OrderNotFoundError(orderId);

  const existingPending = await prisma.payment.findFirst({ where: { orderId, status: "pending" } });
  if (existingPending) return existingPending;

  // Falha cedo com o erro certo (InvalidOrderTransitionError) se o pedido
  // não estiver em "criado" — nunca cria um Payment para um pedido que já
  // está pago/cancelado/etc.
  assertTransition(order.status, "aguardando_pagamento");

  const items = parseOrderItems(order.items);
  if (items.length === 0) throw new Error(`Pedido ${orderId} não tem itens — não é possível cobrar`);

  for (const item of items) {
    if (!(await hasActiveReservation(item.productId, orderId, now))) {
      throw new MissingReservationError(orderId, item.productId);
    }
  }

  // O Pix nunca pode durar mais que a reserva mais curta do pedido — se a
  // peça for liberada antes, o QR não deveria continuar válido. A margem de
  // segurança (PIX_SAFETY_MARGIN_MINUTES) garante que o Pix sempre expira
  // ANTES da reserva, nunca no mesmo instante.
  const reservations = await prisma.reservation.findMany({
    where: { orderId, status: "ACTIVE", expiresAt: { gt: now } },
    select: { expiresAt: true },
  });
  const earliestReservationExpiresAt = reservations.reduce((min, r) => (r.expiresAt < min ? r.expiresAt : min), reservations[0].expiresAt);
  const chargeExpiresAt = new Date(earliestReservationExpiresAt.getTime() - PIX_SAFETY_MARGIN_MINUTES * 60_000);

  if (chargeExpiresAt.getTime() - now.getTime() < MIN_MINUTES_REMAINING_TO_CREATE_PIX * 60_000) {
    throw new PixDeadlineTooSoonError(orderId);
  }

  // Total congelado (itens + frete + seguro, feat/pagamento-frete-pedido) —
  // recalcula só se estiver velho (TTL de lib/payment/orderTotals.ts) ou se
  // este pedido nunca teve um total congelado ainda. NUNCA cobra
  // Order.totalEstimate (o que o cliente mandou em POST /api/orders).
  let current = order;
  if (!isShippingQuoteFresh(current, now)) {
    await computeOrderTotals(orderId, now);
    current = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  }
  // Garantido não-nulo: computeOrderTotals sempre grava totalAmount junto
  // com shippingQuotedAt — se um está preenchido, o outro está também.
  const amount = current.totalAmount as Prisma.Decimal;

  const provider = getPaymentProvider();

  let payment: Payment;
  try {
    payment = await prisma.payment.create({
      data: { orderId, provider: provider.name, status: "pending", amount, method: "PIX" },
    });
  } catch (err) {
    // Corrida: duas chamadas concorrentes para o MESMO pedido — o índice
    // único parcial (orderId) WHERE status='pending' (ver migration) deixa só
    // uma passar. A perdedora nunca vê o erro cru do Postgres/Prisma: busca
    // o Payment pending que a vencedora acabou de criar e devolve ele —
    // idêntico ao caminho idempotente do início desta função.
    if (isUniqueConstraintViolation(err)) {
      const existing = await prisma.payment.findFirst({ where: { orderId, status: "pending" } });
      if (existing) return existing;
    }
    throw err;
  }

  const charge = await provider.createCharge({
    orderId,
    amount: Number(amount),
    description: paymentDescription(order),
    payer: { name: order.customerName, email: order.email, document: order.document },
    expiresAt: chargeExpiresAt,
    idempotencyKey: payment.id,
  });

  return prisma.$transaction(async (tx) => {
    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        providerPaymentId: charge.providerPaymentId,
        status: charge.status,
        pixCopyPaste: charge.pixCopyPaste,
        pixQrCode: charge.pixQrCode,
        expiresAt: charge.expiresAt,
      },
    });

    if (order.status === "criado") {
      await tx.order.update({ where: { id: orderId }, data: { status: "aguardando_pagamento" } });
    }

    return updatedPayment;
  });
}

// Dispara o e-mail certo para a loja depois de um applyPaymentEvent — ver
// paymentWebhook.routes.ts, sempre chamado DEPOIS do commit da transação
// abaixo (nunca dentro dela: e-mail é side effect de I/O externo, nunca deve
// segurar/falhar a transação do pagamento). Presente só nas transições que
// de fato acabaram de acontecer agora (isFirstTimeInThisStatus) — um webhook
// repetido nunca dispara o e-mail de novo.
export type PaymentNotification = { type: "approved" | "manual_review"; order: Order };

export interface ApplyPaymentEventResult {
  applied: boolean;
  payment: Payment;
  notification?: PaymentNotification;
}

// Aplica um NormalizedWebhookEvent (já validado/parseado por
// provider.parseWebhook) ao Payment/Order/Reservation correspondentes.
// Idempotente por (provider, providerPaymentId) + status: o mesmo evento
// repetido não reaplica efeito colateral duas vezes (updateMany condicional,
// nunca um update incondicional); um evento fora de ordem (ex.: "expired"
// chegando depois de "approved" já aplicado) é IGNORADO e logado, nunca
// regride o Payment nem o Order.
export async function applyPaymentEvent(event: NormalizedWebhookEvent): Promise<ApplyPaymentEventResult> {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { provider_providerPaymentId: { provider: event.provider, providerPaymentId: event.providerPaymentId } },
    });
    if (!payment) throw new PaymentNotFoundError(event.provider, event.providerPaymentId);

    if (!canApplyPaymentStatus(payment.status, event.status)) {
      console.warn(
        `[payment] evento ignorado (fora de ordem ou regressivo): payment=${payment.id} atual=${payment.status} evento=${event.status}`
      );
      return { applied: false, payment };
    }

    // Repetição do MESMO status (webhook duplicado) — distinto de uma
    // transição de verdade. Usado abaixo para nunca reaplicar o efeito
    // colateral de "primeira aprovação" (flag de revisão manual, log) numa
    // reentrega do provedor.
    const isFirstTimeInThisStatus = payment.status !== event.status;

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: event.status,
        paidAt: event.status === "approved" ? event.occurredAt : payment.paidAt,
      },
    });

    const order = await tx.order.findUnique({ where: { id: payment.orderId } });

    // Ver PaymentNotification acima — só preenchido numa transição de
    // verdade (isFirstTimeInThisStatus), nunca num webhook repetido.
    let notification: PaymentNotification | undefined;

    if (event.status === "approved") {
      if (isFirstTimeInThisStatus) {
        // updateMany (não update por id em loop): idempotente por
        // natureza — reaplicar num evento duplicado só encontra 0 linhas
        // ACTIVE a mudar.
        await tx.reservation.updateMany({ where: { orderId: payment.orderId, status: "ACTIVE" }, data: { status: "CONSUMED" } });

        if (order) {
          if (canTransition(order.status, "pago")) {
            const paidOrder = await tx.order.update({ where: { id: order.id }, data: { status: "pago" } });
            notification = { type: "approved", order: paidOrder };

            // Marca a(s) peça(s) como vendida/indisponível — MESMO sinal que
            // o admin já usa hoje para uma venda pelo WhatsApp (`active:
            // false`, ver sitemapEligibility.ts/reservationService.ts); sem
            // campo/status novo. Idempotente por natureza (reaplicar
            // active:false não muda nada) — nenhuma proteção extra contra
            // webhook duplicado é necessária aqui. NUNCA roda no ramo
            // "approved-after-expiry" abaixo: se o pedido não pôde virar
            // "pago" é porque a peça já saiu da reserva (vencida/vendida a
            // outro comprador) — mexer no Product aqui desfaria a venda de
            // quem já ficou com a peça (ver comentário no bloco else).
            const items = parseOrderItems(order.items);
            for (const item of items) {
              await tx.product.updateMany({ where: { id: item.productId }, data: { active: false } });
              // Peça já exportada para o Mercado Livre (feat/exportar-
              // mercado-livre) e agora vendida pelo site: dispara o alerta
              // "pausar anúncio no Mercado Livre" — mesma regra usada em
              // product.routes.ts (/deactivate). Where com mlPauseAlertAt:
              // null evita reatualizar o timestamp numa reentrega do
              // webhook (idempotente).
              await tx.product.updateMany({
                where: { id: item.productId, mlExportedAt: { not: null }, mlPauseAlertAt: null },
                data: { mlPauseAlertAt: new Date() },
              });
            }
          } else if (order.status !== "pago") {
            // CASO CRÍTICO: o provedor aprovou o Pix, mas o pedido já saiu
            // de "aguardando_pagamento" antes do webhook chegar (reserva
            // expirou e o agendador já marcou o pedido "expirado"/
            // "cancelado", ou a peça foi liberada e vendida a outra
            // pessoa). O PAGAMENTO NUNCA É PERDIDO/SILENCIADO: o Payment já
            // foi gravado "approved" acima — aqui só marcamos o pedido para
            // revisão manual (nunca um novo valor de OrderStatus) em vez de
            // forçar "pago" sobre um estado que não permite essa transição.
            // Quem decide reembolsar ou honrar o pedido é o Felipe,
            // manualmente — o log em nível ERROR (fácil de buscar) continua
            // existindo mesmo com o e-mail "[AÇÃO NECESSÁRIA]" abaixo
            // (feat/pix-prontidao-aviso-analytics): o e-mail pode falhar
            // silenciosamente (sem SMTP configurado, erro de envio etc.),
            // então o log nunca deixa de ser a fonte de verdade. Nenhum
            // dado pessoal no log — só o id do pedido.
            console.error(`[payment] approved-after-expiry order=${order.id}`);
            const reviewOrder = await tx.order.update({
              where: { id: order.id },
              data: {
                requiresManualReview: true,
                manualReviewReason: `Pagamento aprovado com o pedido em status "${order.status}" (esperado: aguardando_pagamento) — reserva pode ter expirado ou a peça pode ter sido vendida a outro comprador. Decidir manualmente: reembolsar ou honrar o pedido.`,
              },
            });
            notification = { type: "manual_review", order: reviewOrder };
          }
        }
      }
    } else if (event.status === "rejected" || event.status === "expired" || event.status === "cancelled") {
      await tx.reservation.updateMany({ where: { orderId: payment.orderId, status: "ACTIVE" }, data: { status: "RELEASED" } });
      const targetOrderStatus = event.status === "expired" ? "expirado" : "cancelado";
      if (order && order.status !== targetOrderStatus) {
        if (canTransition(order.status, targetOrderStatus)) {
          await tx.order.update({ where: { id: order.id }, data: { status: targetOrderStatus } });
        } else {
          // Pedido já estava noutro estado terminal (ex.: o agendador já
          // tinha marcado "expirado" quando o webhook de "cancelled"
          // chegou) — nunca lança (assertTransition cru derrubaria o
          // webhook com 500 por um caso que não é um erro transitório).
          console.warn(
            `[payment] pedido em estado incompatível com "${targetOrderStatus}", status mantido: order=${order.id} statusAtual=${order.status} evento=${event.status}`
          );
        }
      }
    } else if (event.status === "refunded") {
      if (order && order.status !== "reembolsado") {
        if (canTransition(order.status, "reembolsado")) {
          // A peça permanece "active: false" (vendida) — reembolso NUNCA
          // reativa a peça automaticamente (decisão de produto: pode ter
          // sido reembolso parcial, por avaria no envio etc.; só o Felipe
          // decide manualmente se a peça volta a ficar disponível).
          // requiresManualReview fica registrado para essa decisão não se
          // perder — sem isso, nada sinalizava que a peça desativada
          // precisa de uma revisão humana.
          await tx.order.update({
            where: { id: order.id },
            data: {
              status: "reembolsado",
              requiresManualReview: true,
              manualReviewReason: `Pagamento reembolsado — a(s) peça(s) deste pedido continuam marcadas como indisponíveis (vendidas). Decidir manualmente se alguma volta a ficar disponível para venda.`,
            },
          });
        } else {
          console.warn(`[payment] pedido não pode ser movido para "reembolsado" a partir de status=${order.status}: order=${order.id}`);
        }
      }
    }

    return { applied: true, payment: updatedPayment, notification };
  });
}
