import type { Order, Payment } from "@prisma/client";
import { env } from "../env";
import { isEmailConfigured, sendEmail } from "../email";
import { parseOrderItemsForDisplay } from "../orderAdminItems";

// E-mails para a loja sobre o PAGAMENTO (feat/pix-prontidao-aviso-
// analytics) — distinto de lib/orderNotification.ts (aviso de pedido NOVO,
// antes de qualquer pagamento). Mesmo destinatário/credenciais (ORDER_NOTIFY_
// EMAIL + SMTP, ver lib/email.ts): sem qualquer um dos dois, não envia nada,
// sem erro (mesmo comportamento do aviso de pedido novo).
//
// Deliberadamente SEM customerName/customerPhone/email/document/endereço —
// diferente do aviso de pedido novo, que inclui nome/telefone. Aqui só o
// necessário para decidir algo sobre o pagamento (nº do pedido, valor,
// canal, itens, link do admin), nunca dado pessoal do comprador.
export function isPaymentNotifyConfigured(): boolean {
  return Boolean(env.ORDER_NOTIFY_EMAIL) && isEmailConfigured();
}

function orderLabel(order: Pick<Order, "orderNumber" | "id">): string | number {
  return order.orderNumber ?? order.id;
}

function formatBRL(value: number): string {
  return value.toFixed(2).replace(".", ",");
}

function channelLabel(channel: string): string {
  if (channel === "whatsapp") return "WhatsApp";
  if (channel === "pix") return "Pix (checkout)";
  return channel;
}

function adminOrderUrl(order: Pick<Order, "id">): string {
  return `${env.PUBLIC_SITE_URL}/admin/pedidos/${order.id}`;
}

// parseOrderItemsForDisplay (TOLERANTE, nunca lança) — mesma usada no
// detalhe do admin; um e-mail é sempre secundário ao processamento do
// pagamento, nunca pode quebrar por causa de um Order.items em formato
// inesperado.
function buildItemsLines(order: Pick<Order, "items">): string[] {
  return parseOrderItemsForDisplay(order.items).map((item) => {
    const quantity = item.quantity ?? 1;
    const name = item.name ?? item.productId ?? "Peça";
    return item.unitPrice !== null ? `- ${quantity}x ${name} — R$ ${formatBRL(item.unitPrice)}` : `- ${quantity}x ${name}`;
  });
}

function buildApprovedText(order: Order, payment: Pick<Payment, "amount">): string {
  return [
    `Pagamento aprovado — pedido nº ${orderLabel(order)}.`,
    `Valor: R$ ${formatBRL(Number(payment.amount))}`,
    `Canal: ${channelLabel(order.channel)}`,
    "",
    "Itens:",
    ...buildItemsLines(order),
    "",
    `Ver no admin: ${adminOrderUrl(order)}`,
  ].join("\n");
}

export async function sendPaymentApprovedNotification(order: Order, payment: Pick<Payment, "amount">): Promise<void> {
  if (!isPaymentNotifyConfigured()) return;
  await sendEmail({
    to: env.ORDER_NOTIFY_EMAIL,
    subject: `Pagamento aprovado — pedido #${orderLabel(order)} — Cinzel e a Gema`,
    text: buildApprovedText(order, payment),
  });
}

function buildManualReviewText(order: Order, payment: Pick<Payment, "amount">): string {
  return [
    `Pedido nº ${orderLabel(order)} entrou em revisão manual.`,
    `Motivo: ${order.manualReviewReason ?? "(sem motivo registrado)"}`,
    `Valor: R$ ${formatBRL(Number(payment.amount))}`,
    "",
    `Ver no admin: ${adminOrderUrl(order)}`,
  ].join("\n");
}

export async function sendManualReviewNotification(order: Order, payment: Pick<Payment, "amount">): Promise<void> {
  if (!isPaymentNotifyConfigured()) return;
  await sendEmail({
    to: env.ORDER_NOTIFY_EMAIL,
    subject: `[AÇÃO NECESSÁRIA] Pedido #${orderLabel(order)} em revisão manual — Cinzel e a Gema`,
    text: buildManualReviewText(order, payment),
  });
}

// Fire-and-forget — chamar SEMPRE depois do commit da transação de
// applyPaymentEvent (ver paymentWebhook.routes.ts), nunca de dentro dela:
// falha/demora de e-mail NUNCA pode quebrar nem atrasar o processamento do
// pagamento. Loga só o id do pedido no erro, nunca dado pessoal.
export function notifyPaymentApprovedInBackground(order: Order, payment: Pick<Payment, "amount">): void {
  sendPaymentApprovedNotification(order, payment).catch((err) => {
    console.error(`Falha ao enviar e-mail de pagamento aprovado do pedido ${order.id}:`, err);
  });
}

export function notifyManualReviewInBackground(order: Order, payment: Pick<Payment, "amount">): void {
  sendManualReviewNotification(order, payment).catch((err) => {
    console.error(`Falha ao enviar e-mail de revisão manual do pedido ${order.id}:`, err);
  });
}
