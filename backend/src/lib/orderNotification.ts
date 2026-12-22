import { env } from "./env";
import { isEmailConfigured, sendEmail } from "./email";
import type { CreateOrderInput } from "../schemas/order.schema";

export interface NewOrderForNotification extends CreateOrderInput {
  id: string;
  // Número sequencial de exibição (feat/order-number, PR 2) — usado no
  // assunto/corpo no lugar do cuid. null quando a coluna ainda não existia
  // no momento da gravação (backend antigo) ou veio ausente por algum
  // outro motivo; o fallback é sempre o cuid (`id`), nunca quebra o envio.
  orderNumber?: number | null;
}

function orderLabel(order: NewOrderForNotification): string | number {
  return order.orderNumber ?? order.id;
}

// ORDER_NOTIFY_EMAIL (destino) + credenciais SMTP (ver lib/email.ts) — sem
// qualquer uma das duas, não há aviso por e-mail, sem erro.
export function isOrderNotifyConfigured(): boolean {
  return Boolean(env.ORDER_NOTIFY_EMAIL) && isEmailConfigured();
}

function formatBRL(value: number): string {
  return value.toFixed(2).replace(".", ",");
}

function buildNotificationText(order: NewOrderForNotification): string {
  const lines = [
    `Novo pedido iniciado no site (nº ${orderLabel(order)}).`,
    "Ainda não é uma venda confirmada — o comprador chegou ao fim do checkout, mas fecha pelo WhatsApp.",
    "",
    `Cliente: ${order.customerName}`,
    `Telefone: ${order.customerPhone}`,
    "",
    "Itens:",
    ...order.items.map((item) => `- ${item.quantity}x ${item.name} — R$ ${formatBRL(item.unitPrice)}`),
    "",
    `Total estimado: R$ ${formatBRL(order.totalEstimate)}`,
  ];

  if (order.shippingInsurance) {
    lines.push(`Seguro do envio: ${order.shippingInsurance.included ? "Sim" : "Não"}`);
  }

  return lines.join("\n");
}

export async function sendNewOrderNotification(order: NewOrderForNotification): Promise<void> {
  if (!isOrderNotifyConfigured()) return;

  await sendEmail({
    to: env.ORDER_NOTIFY_EMAIL,
    subject: `Novo pedido #${orderLabel(order)} — Cinzel e a Gema`,
    text: buildNotificationText(order),
  });
}

// Dispara o e-mail sem bloquear quem chamou (fire-and-forget) — usado depois
// que a resposta HTTP de POST /api/orders já foi enviada (ver order.routes.ts).
// Nunca loga nome/telefone/itens: só o id do pedido (ver CONTEXT.md, LGPD).
export function notifyNewOrderInBackground(order: NewOrderForNotification): void {
  sendNewOrderNotification(order).catch((err) => {
    console.error(`Falha ao enviar e-mail de notificação do pedido ${order.id}:`, err);
  });
}
