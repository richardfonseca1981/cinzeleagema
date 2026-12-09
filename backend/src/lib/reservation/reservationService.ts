import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { assertTransition } from "../orderStatus";

// Serviço de reserva de peça única (feat/pagamento-reserva, PR 2 do
// pagamento — ver CONTEXT.md "Pagamento – reserva"). Nenhuma rota HTTP usa
// isto ainda; é chamado só pelos testes deste PR e, a partir do boot do
// servidor, pela rotina periódica (reservationScheduler.ts).
//
// A trava de concorrência de verdade é o índice único PARCIAL do banco
// (Reservation_productId_active_unique, migration do PR 1) — este módulo só
// traduz a violação desse índice num erro tipado e cuida da limpeza de
// reservas vencidas antes de tentar reservar de novo.

export class PieceUnavailableError extends Error {
  constructor(
    public readonly productId: string,
    public readonly reason: "not_found" | "inactive" | "out_of_stock" | "already_reserved"
  ) {
    super(`Peça indisponível para reserva (${reason}): ${productId}`);
    this.name = "PieceUnavailableError";
  }
}

export class ReservationExpiredError extends Error {
  constructor(public readonly reservationId: string) {
    super(`Reserva vencida, não pode ser consumida: ${reservationId}`);
    this.name = "ReservationExpiredError";
  }
}

export class ReservationNotFoundError extends Error {
  constructor(public readonly reservationId: string) {
    super(`Reserva não encontrada: ${reservationId}`);
    this.name = "ReservationNotFoundError";
  }
}

// Mesmo critério de "peça vendida/indisponível" já usado em
// lib/sitemapEligibility.ts e lib/feed/feedEligibility.ts: active=false (o
// admin escondeu a peça) ou trackStock=true com stockQty<=0 (controle de
// estoque ligado, sem unidade disponível). NÃO reaproveita a checagem de
// nome/preço placeholder dessas duas (isso é elegibilidade de SEO/feed,
// sem relação com "dá para reservar/vender esta unidade").
export function isAvailableForReservation(product: { active: boolean; trackStock: boolean; stockQty: number | null }): boolean {
  if (!product.active) return false;
  if (product.trackStock && (product.stockQty ?? 0) <= 0) return false;
  return true;
}

const DEFAULT_RESERVATION_TTL_MINUTES = 30;

// Lido diretamente de process.env (não de lib/env.ts) de propósito: env.ts
// usa Zod e lançaria na subida do servidor se a variável existisse mas
// viesse inválida — aqui o pedido explícito é "inválido cai no padrão",
// nunca derruba o processo. Variável totalmente opcional, sem exigir nada
// novo em produção.
export function getReservationTtlMinutes(): number {
  const raw = process.env.RESERVATION_TTL_MINUTES;
  if (!raw) return DEFAULT_RESERVATION_TTL_MINUTES;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) return DEFAULT_RESERVATION_TTL_MINUTES;
  return parsed;
}

function isUniqueConstraintViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export interface ReservePieceResult {
  id: string;
  productId: string;
  orderId: string;
  status: "ACTIVE";
  expiresAt: Date;
}

// Sempre dentro de UMA transação: (1) confere disponibilidade da peça,
// (2) expira qualquer reserva ACTIVE vencida da MESMA peça antes de tentar
// criar (o índice único parcial só enxerga status=ACTIVE — uma reserva
// vencida e não limpa bloquearia a peça para sempre), (3) idempotência: se
// já existe uma reserva ACTIVE válida para este (productId, orderId),
// devolve ela em vez de criar outra, (4) cria a reserva nova. Se o índice
// único parcial rejeitar a criação (outra reserva ACTIVE concorrente para a
// mesma peça venceu a corrida), traduz para PieceUnavailableError — nunca
// deixa o erro cru do Postgres/Prisma vazar.
export async function reservePiece(productId: string, orderId: string, now: Date = new Date()): Promise<ReservePieceResult> {
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, active: true, trackStock: true, stockQty: true },
    });
    if (!product) throw new PieceUnavailableError(productId, "not_found");
    if (!product.active) throw new PieceUnavailableError(productId, "inactive");
    if (!isAvailableForReservation(product)) throw new PieceUnavailableError(productId, "out_of_stock");

    await tx.reservation.updateMany({
      where: { productId, status: "ACTIVE", expiresAt: { lte: now } },
      data: { status: "EXPIRED" },
    });

    const existing = await tx.reservation.findFirst({
      where: { productId, orderId, status: "ACTIVE", expiresAt: { gt: now } },
    });
    if (existing) {
      return {
        id: existing.id,
        productId: existing.productId,
        orderId: existing.orderId,
        status: "ACTIVE",
        expiresAt: existing.expiresAt,
      };
    }

    const expiresAt = new Date(now.getTime() + getReservationTtlMinutes() * 60_000);
    try {
      const created = await tx.reservation.create({
        data: { productId, orderId, status: "ACTIVE", expiresAt },
      });
      return { id: created.id, productId: created.productId, orderId: created.orderId, status: "ACTIVE", expiresAt: created.expiresAt };
    } catch (err) {
      if (isUniqueConstraintViolation(err)) {
        throw new PieceUnavailableError(productId, "already_reserved");
      }
      throw err;
    }
  });
}

// Checagem somente leitura (sem transação — não muda nada), usada por
// lib/payment/paymentService.ts (feat/pagamento-interface, PR 3) para exigir
// reserva válida antes de cobrar uma peça.
export async function hasActiveReservation(productId: string, orderId: string, now: Date = new Date()): Promise<boolean> {
  const found = await prisma.reservation.findFirst({
    where: { productId, orderId, status: "ACTIVE", expiresAt: { gt: now } },
  });
  return Boolean(found);
}

// ACTIVE -> RELEASED. Idempotente (RELEASED continua RELEASED, sem erro) e
// nunca mexe numa reserva CONSUMED (uma reserva já consumida significa que
// o pedido seguiu adiante — "soltar" ela de volta não faz sentido e seria
// uma regressão de estado). Lança ReservationNotFoundError se o id não
// existir; para qualquer outro status (RELEASED/EXPIRED/CONSUMED) é um
// no-op silencioso, por design (ver comentário no corpo).
export async function releaseReservation(reservationId: string): Promise<{ id: string; status: string }> {
  return prisma.$transaction(async (tx) => {
    const reservation = await tx.reservation.findUnique({ where: { id: reservationId } });
    if (!reservation) throw new ReservationNotFoundError(reservationId);

    if (reservation.status !== "ACTIVE") {
      // Já RELEASED: idempotente, nada a fazer. CONSUMED/EXPIRED: estado
      // final de outro fluxo — "liberar" não desfaz isso, então também não
      // mexe (evita que uma chamada tardia de release destrua um CONSUMED
      // de verdade por engano).
      return { id: reservation.id, status: reservation.status };
    }

    const updated = await tx.reservation.update({ where: { id: reservationId }, data: { status: "RELEASED" } });
    return { id: updated.id, status: updated.status };
  });
}

// ACTIVE e ainda dentro do prazo -> CONSUMED (pagamento confirmado, a
// reserva virou pedido de verdade). Vencida (ACTIVE mas expiresAt <= now, a
// rotina periódica ainda não passou por ela) -> ReservationExpiredError,
// sem consumir. Idempotente se já CONSUMED. Qualquer outro estado
// (RELEASED/EXPIRED) também é tratado como ReservationExpiredError — não há
// como consumir uma reserva que já foi solta ou que já expirou oficialmente.
export async function consumeReservation(reservationId: string, now: Date = new Date()): Promise<{ id: string; status: "CONSUMED" }> {
  return prisma.$transaction(async (tx) => {
    const reservation = await tx.reservation.findUnique({ where: { id: reservationId } });
    if (!reservation) throw new ReservationNotFoundError(reservationId);

    if (reservation.status === "CONSUMED") {
      return { id: reservation.id, status: "CONSUMED" };
    }
    if (reservation.status !== "ACTIVE" || reservation.expiresAt <= now) {
      throw new ReservationExpiredError(reservationId);
    }

    const updated = await tx.reservation.update({ where: { id: reservationId }, data: { status: "CONSUMED" } });
    return { id: updated.id, status: "CONSUMED" };
  });
}

export interface ExpireStaleReservationsResult {
  reservationsExpired: number;
  ordersExpired: number;
}

// Rotina de limpeza (chamada pela rotina periódica — ver
// reservationScheduler.ts — e disponível para rodar manualmente/em teste).
// Dentro de UMA transação: (1) marca EXPIRED toda reserva ACTIVE vencida,
// em qualquer peça, (2) para cada pedido afetado que ainda esteja em
// "criado" ou "aguardando_pagamento" E que não tenha SOBRADO nenhuma outra
// reserva ACTIVE (um pedido pode ter mais de uma peça/reserva), usa
// assertTransition para mover o pedido a "expirado". NUNCA toca em pedido
// pago/enviado/entregue/cancelado/reembolsado — eles simplesmente não têm
// "criado"/"aguardando_pagamento" como status atual, então a checagem acima
// já os exclui antes mesmo de chegar em assertTransition.
export async function expireStaleReservations(now: Date = new Date()): Promise<ExpireStaleReservationsResult> {
  return prisma.$transaction(async (tx) => {
    const toExpire = await tx.reservation.findMany({
      where: { status: "ACTIVE", expiresAt: { lte: now } },
      select: { id: true, orderId: true },
    });

    if (toExpire.length > 0) {
      await tx.reservation.updateMany({
        where: { id: { in: toExpire.map((r) => r.id) } },
        data: { status: "EXPIRED" },
      });
    }

    const affectedOrderIds = [...new Set(toExpire.map((r) => r.orderId))];
    let ordersExpired = 0;

    for (const orderId of affectedOrderIds) {
      const remainingActive = await tx.reservation.count({ where: { orderId, status: "ACTIVE" } });
      if (remainingActive > 0) continue;

      const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, status: true } });
      if (!order) continue;
      if (order.status !== "criado" && order.status !== "aguardando_pagamento") continue;

      assertTransition(order.status, "expirado");
      await tx.order.update({ where: { id: order.id }, data: { status: "expirado" } });
      ordersExpired += 1;
    }

    return { reservationsExpired: toExpire.length, ordersExpired };
  });
}
