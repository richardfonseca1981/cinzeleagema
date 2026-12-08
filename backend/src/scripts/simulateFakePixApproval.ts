import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import { prisma } from "../lib/prisma";
import { env } from "../lib/env";

// Simula o provedor aprovando um Pix, para testar manualmente o checkout de
// pagamento local (feat/pagamento-checkout-frontend) sem esperar nenhum
// pagamento de verdade — só funciona com o provedor FAKE (nunca em
// produção, nunca com PAYMENT_PROVIDER=mercadopago). NÃO é um endpoint HTTP
// (nada novo exposto na API): é um script de linha de comando, que só quem
// já tem acesso ao terminal/ao banco local consegue rodar.
//
// Uso: npm run pix:simular-aprovacao -w backend -- <orderId>
// <orderId> é o token público da URL /checkout/:orderId (o mesmo que o
// frontend usa para pollar o status) — NÃO o id interno do Order.
//
// Mesmo segredo fixo de lib/payment/fakeProvider.ts (FAKE_WEBHOOK_SECRET),
// duplicado aqui de propósito — não é um segredo de verdade (só exercita a
// assinatura HMAC que o provedor fake usa), e este arquivo não deveria
// importar o provedor inteiro só para assinar um corpo.
const FAKE_WEBHOOK_SECRET = "fake-provider-webhook-secret-dev-only-nao-e-segredo-de-verdade";

function sign(rawBody: string): string {
  return createHmac("sha256", FAKE_WEBHOOK_SECRET).update(rawBody).digest("hex");
}

async function main() {
  if (env.NODE_ENV === "production") {
    console.error("Este script é só para desenvolvimento local com o provedor fake — nunca em produção.");
    process.exit(1);
  }
  const configuredProvider = process.env.PAYMENT_PROVIDER || "fake";
  if (configuredProvider !== "fake") {
    console.error(`PAYMENT_PROVIDER="${configuredProvider}" — este script só funciona com o provedor fake.`);
    process.exit(1);
  }

  const [publicToken] = process.argv.slice(2);
  if (!publicToken) {
    console.error("Uso: npm run pix:simular-aprovacao -w backend -- <orderId>");
    console.error("(<orderId> é o token público da URL /checkout/:orderId mostrada pelo frontend)");
    process.exit(1);
  }

  const order = await prisma.order.findUnique({
    where: { publicToken },
    include: { payments: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  if (!order) throw new Error(`Nenhum pedido encontrado para este token: ${publicToken}`);

  const payment = order.payments[0];
  if (!payment) throw new Error(`Pedido ${order.id} ainda não tem nenhuma cobrança Pix.`);
  if (payment.provider !== "fake") {
    throw new Error(`Esta cobrança usa o provedor "${payment.provider}", não "fake" — este script não serve para provedores reais.`);
  }
  if (!payment.providerPaymentId) {
    throw new Error("A cobrança ainda não tem providerPaymentId (provedor não confirmou a criação do Pix).");
  }
  if (payment.status !== "pending") {
    console.warn(`Aviso: a cobrança já está em status "${payment.status}" (não "pending") — o webhook ainda assim será enviado.`);
  }

  const rawBody = JSON.stringify({
    eventId: randomUUID(),
    providerPaymentId: payment.providerPaymentId,
    status: "approved",
    occurredAt: new Date().toISOString(),
  });

  const url = `http://localhost:${env.PORT}/api/payments/webhook`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-fake-signature": sign(rawBody) },
    body: rawBody,
  });
  const body = await res.json().catch(() => null);
  console.log(`POST ${url} -> ${res.status}`, body);

  if (res.status !== 200) {
    console.error("O webhook não respondeu 200 — confira se o backend está rodando localmente com PAYMENTS_ENABLED=true.");
    process.exit(1);
  }
  console.log(`Pix do pedido ${order.id} marcado como aprovado. Confira o status em /checkout/${publicToken} no frontend.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
