import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api, ApiError } from "../lib/api";
import { formatBRL, formatCountdown } from "../lib/payments/format";
import { loadPixSession, clearPixSession, markPurchaseTracked, wasPurchaseTracked } from "../lib/payments/session";
import { trackEvent } from "../lib/analytics";
import { useToast } from "../components/Toast";
import { PublicHeader } from "../components/landing/PublicHeader";
import { WhatsAppFloatingButton } from "../components/landing/WhatsAppFloatingButton";
import { WHATSAPP_HREF } from "../lib/whatsapp";

const DEFAULT_POLL_INTERVAL_MS = 4000;
let pollIntervalMs = DEFAULT_POLL_INTERVAL_MS;

// Só para os testes: ciclo de 4-5s é lento demais para esperar com timers de
// verdade (mesmo padrão de __resetForTests em rateLimit.ts/quoteCache.ts).
export function __setPollIntervalForTests(ms: number): void {
  pollIntervalMs = ms;
}

const TERMINAL_PAID = new Set(["pago", "enviado", "entregue"]);
const TERMINAL_EXPIRED = new Set(["expirado"]);
const TERMINAL_CANCELLED = new Set(["cancelado", "reembolsado"]);

type ScreenState =
  | { kind: "loading" }
  | { kind: "not_found" }
  | { kind: "unavailable" }
  | { kind: "active"; orderStatus: string; paymentStatus: string | null; expiresAt: string | null };

export function CheckoutPix() {
  const { t } = useTranslation();
  const { orderId = "" } = useParams<{ orderId: string }>();
  const { showToast } = useToast();
  const [pixData] = useState(() => loadPixSession(orderId));
  const [screen, setScreen] = useState<ScreenState>({ kind: "loading" });
  const [pollIssue, setPollIssue] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ref para o próprio poll (em vez de chamar `poll` direto de dentro do seu
  // setTimeout): evita referência circular entre a definição da função e o
  // agendamento do próximo ciclo, sem closures desatualizadas.
  const pollRef = useRef<() => void>(() => {});

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const poll = useCallback(async () => {
    try {
      const result = await api.getCheckoutStatus(orderId);
      setPollIssue(false);
      setScreen({ kind: "active", orderStatus: result.orderStatus, paymentStatus: result.paymentStatus, expiresAt: result.expiresAt });
      if (TERMINAL_PAID.has(result.orderStatus) || TERMINAL_EXPIRED.has(result.orderStatus) || TERMINAL_CANCELLED.has(result.orderStatus)) {
        stopPolling();
        clearPixSession();
        return;
      }
    } catch (err) {
      if (err instanceof ApiError && err.message === "pedido_nao_encontrado") {
        setScreen({ kind: "not_found" });
        stopPolling();
        return;
      }
      if (err instanceof ApiError && err.message === "checkout_indisponivel") {
        setScreen({ kind: "unavailable" });
        stopPolling();
        return;
      }
      // Falha de rede/transitória: nunca substitui a tela — só avisa
      // discretamente e tenta de novo no próximo ciclo.
      setPollIssue(true);
    }
    // Aba oculta: não agenda — a volta da visibilidade (efeito abaixo) retoma.
    if (!document.hidden) {
      pollTimerRef.current = setTimeout(() => pollRef.current(), pollIntervalMs);
    }
  }, [orderId, stopPolling]);

  useEffect(() => {
    pollRef.current = () => void poll();
  }, [poll]);

  useEffect(() => {
    if (!orderId) return;
    void poll();
    return () => stopPolling();
  }, [orderId, poll, stopPolling]);

  // Pausa o polling com a aba oculta (o poll() acima já não reagenda nesse
  // caso), retoma ao voltar — sem esperar o próximo ciclo de 4s perdido.
  useEffect(() => {
    function onVisibilityChange() {
      if (!document.hidden && !pollTimerRef.current && screen.kind === "active") {
        pollRef.current();
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [screen.kind]);

  // Contagem regressiva (re-renderiza a cada segundo só enquanto há um
  // expiresAt relevante, sem segurar o timer o tempo todo).
  useEffect(() => {
    if (screen.kind !== "active" || !screen.expiresAt) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [screen]);

  // GA4 "purchase" na aprovação (feat/pix-prontidao-aviso-analytics) — MESMO
  // trackEvent (-> gtag) de whatsapp_click/generate_lead, sem gate de
  // consentimento próprio (quem decide é o Consent Mode v2 do Google, ver
  // lib/analytics.ts). UMA vez por pedido (wasPurchaseTracked/
  // markPurchaseTracked, sessionStorage) — recarregar esta página depois de
  // aprovado nunca dispara de novo. Só dispara com pixData (sessionStorage
  // desta aba) presente: é a única fonte de totalAmount/items disponível
  // aqui (GET status nunca devolve isso, ver lib/payments/session.ts) — sem
  // ele (outro dispositivo, aba nova), não há valor confiável para reportar,
  // então simplesmente não dispara. NUNCA inclui nome/telefone/e-mail/CPF/
  // endereço — só productId/sku/nome da peça e valores do pedido.
  useEffect(() => {
    if (screen.kind !== "active" || !TERMINAL_PAID.has(screen.orderStatus)) return;
    if (!pixData) return;
    if (wasPurchaseTracked(orderId)) return;
    markPurchaseTracked(orderId);
    trackEvent("purchase", {
      transaction_id: pixData.orderId,
      value: Number(pixData.totalAmount),
      currency: "BRL",
      items: pixData.items.map((item) => ({
        item_id: item.sku ?? item.productId,
        item_name: item.name ?? item.sku ?? item.productId,
      })),
    });
  }, [screen, pixData, orderId]);

  async function copyPixCode() {
    if (!pixData) return;
    try {
      await navigator.clipboard.writeText(pixData.pixCopyPaste);
      showToast("success", t("checkoutPix.copied"));
    } catch {
      showToast("error", t("checkoutPix.copyFailed"));
    }
  }

  if (screen.kind === "loading") {
    return <PixLayout><p className="text-center text-[#64748B]">{t("checkoutPix.loading")}</p></PixLayout>;
  }

  if (screen.kind === "not_found") {
    return (
      <PixLayout>
        <h1 className="text-xl font-bold text-[#1A1A1A]">{t("checkoutPix.notFoundTitle")}</h1>
        <p className="mt-2 text-[#64748B]">{t("checkoutPix.notFoundBody")}</p>
        <Link to="/catalogo" className="mt-4 inline-block rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-semibold text-[#010B1A] transition hover:bg-[#B37D3F]">
          {t("checkoutPix.backToCatalog")}
        </Link>
      </PixLayout>
    );
  }

  if (screen.kind === "unavailable") {
    return (
      <PixLayout>
        <h1 className="text-xl font-bold text-[#1A1A1A]">{t("checkoutPix.unavailableTitle")}</h1>
        <p className="mt-2 text-[#64748B]">{t("checkoutPix.unavailableBody")}</p>
        {WHATSAPP_HREF && (
          <a href={WHATSAPP_HREF} target="_blank" rel="noopener noreferrer" className="mt-4 inline-block rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-semibold text-[#010B1A] transition hover:bg-[#B37D3F]">
            {t("checkoutPix.talkOnWhatsapp")}
          </a>
        )}
      </PixLayout>
    );
  }

  const { orderStatus, expiresAt } = screen;

  if (TERMINAL_PAID.has(orderStatus)) {
    return (
      <PixLayout>
        <h1 className="text-xl font-bold text-[#C78F50]">{t("checkoutPix.paidTitle")}</h1>
        <p className="mt-2 text-[#64748B]">{t("checkoutPix.paidBody")}</p>
        <Link to="/catalogo" className="mt-4 inline-block rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-semibold text-[#010B1A] transition hover:bg-[#B37D3F]">
          {t("checkoutPix.backToCatalog")}
        </Link>
      </PixLayout>
    );
  }

  if (TERMINAL_EXPIRED.has(orderStatus)) {
    return (
      <PixLayout>
        <h1 className="text-xl font-bold text-[#1A1A1A]">{t("checkoutPix.expiredTitle")}</h1>
        <p className="mt-2 text-[#64748B]">{t("checkoutPix.expiredBody")}</p>
        <Link to="/catalogo" className="mt-4 inline-block rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-semibold text-[#010B1A] transition hover:bg-[#B37D3F]">
          {t("checkoutPix.backToCatalog")}
        </Link>
      </PixLayout>
    );
  }

  if (TERMINAL_CANCELLED.has(orderStatus)) {
    return (
      <PixLayout>
        <h1 className="text-xl font-bold text-[#1A1A1A]">{t("checkoutPix.cancelledTitle")}</h1>
        <p className="mt-2 text-[#64748B]">{t("checkoutPix.cancelledBody")}</p>
        <Link to="/catalogo" className="mt-4 inline-block rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-semibold text-[#010B1A] transition hover:bg-[#B37D3F]">
          {t("checkoutPix.backToCatalog")}
        </Link>
      </PixLayout>
    );
  }

  // "aguardando_pagamento" (ou "criado", transitório) — tela principal do Pix.
  const effectiveExpiresAt = expiresAt ?? pixData?.expiresAt ?? null;
  const msRemaining = effectiveExpiresAt ? new Date(effectiveExpiresAt).getTime() - now : null;

  return (
    <PixLayout>
      <h1 className="text-xl font-bold text-[#1A1A1A]">{t("checkoutPix.title")}</h1>
      <p className="mt-1 text-sm text-[#64748B]">{t("checkoutPix.waitingBody")}</p>

      {pixData ? (
        <>
          <div className="mt-4 flex justify-center">
            <img
              src={`data:image/png;base64,${pixData.pixQrCode}`}
              alt={t("checkoutPix.qrAlt")}
              className="h-56 w-56 rounded-lg border border-[#E2E8F0] bg-white object-contain p-2"
            />
          </div>

          <div className="mt-4">
            <label htmlFor="pix-code" className="block text-sm font-medium text-[#1A1A1A]">
              {t("checkoutPix.copyButton")}
            </label>
            <textarea
              id="pix-code"
              readOnly
              value={pixData.pixCopyPaste}
              rows={3}
              className="mt-1 w-full resize-none rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs text-[#64748B] outline-none"
              onFocus={(e) => e.target.select()}
            />
            <button
              type="button"
              onClick={() => void copyPixCode()}
              className="mt-2 w-full rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-semibold text-[#010B1A] transition hover:bg-[#B37D3F]"
            >
              {t("checkoutPix.copyButton")}
            </button>
          </div>

          <dl className="mt-4 space-y-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-[#64748B]">{t("checkoutPix.summaryItems")}</dt>
              <dd>{formatBRL(pixData.summary.itemsTotal)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#64748B]">{t("checkoutPix.summaryShipping")}</dt>
              <dd>{formatBRL(pixData.summary.shippingCost)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#64748B]">{t("checkoutPix.summaryInsurance")}</dt>
              <dd>{formatBRL(pixData.summary.insuranceCost)}</dd>
            </div>
            <div className="flex justify-between border-t border-[#E2E8F0] pt-1 font-semibold">
              <dt>{t("checkoutPix.totalLabel")}</dt>
              <dd>{formatBRL(pixData.totalAmount)}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className="mt-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm text-[#64748B]" data-testid="no-local-pix-data">
          {t("checkoutPix.noLocalData")}
        </p>
      )}

      {msRemaining !== null && (
        <p className="mt-4 text-center text-sm text-[#64748B]" data-testid="pix-countdown">
          {t("checkoutPix.expiresIn")}: <span className="font-semibold text-[#1A1A1A]">{formatCountdown(msRemaining)}</span>
        </p>
      )}

      {pollIssue && (
        <p className="mt-2 text-center text-xs text-[#B45309]" role="status" data-testid="poll-issue">
          {t("checkoutPix.networkIssue")}
        </p>
      )}
    </PixLayout>
  );
}

function PixLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#1A1A1A]">
      <PublicHeader />
      <div className="mx-auto max-w-md px-4 py-8 text-center">{children}</div>
      <WhatsAppFloatingButton whatsappHref={WHATSAPP_HREF} />
    </div>
  );
}
