import { FormEvent, useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useToast } from "../components/Toast";
import { ManualReviewBadge, OrderStatusBadge } from "../components/OrderStatusBadge";
import type { AdminOrderDetail } from "../types";

const DASH = "—";
const MAX_TRACKING_CODE_LENGTH = 100;
const MAX_NOTES_LENGTH = 5000;

const fieldClass =
  "mt-1 w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#C78F50] focus:ring-2 focus:ring-[#C78F50]/20";
const labelClass = "block text-sm font-medium text-[#1A1A1A]";

function formatDateTime(iso: string | null): string {
  if (!iso) return DASH;
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

function formatCurrency(value: number | null): string {
  if (value === null) return DASH;
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function orText(value: string | null): string {
  return value && value.trim() !== "" ? value : DASH;
}

// Back-link que preserva página/filtros da lista (mesmo padrão de
// ProductForm.tsx backToListPath) — "from" é só a querystring (começa com
// "?"), nunca um caminho completo, para nunca sair de /admin/pedidos.
function backToListPath(locationState: unknown): string {
  const from = (locationState as { from?: unknown } | null)?.from;
  if (typeof from === "string" && from.startsWith("?") && from.length <= 500) return `/admin/pedidos${from}`;
  return "/admin/pedidos";
}

// Pedido do WhatsApp com snapshot de frete gravado (fix/pedido-whatsapp-
// frete-snapshot) — só mostra o aviso de "não confirmado" quando há algo a
// qualificar; pedido antigo (sem snapshot, tudo "—") não precisa do aviso.
function isWhatsappSnapshot(order: AdminOrderDetail): boolean {
  return order.channel === "whatsapp" && order.shippingCost !== null;
}

function addressLines(order: AdminOrderDetail): string[] {
  if (!order.postalCode && !order.street && !order.city) return [];
  const line1 = [order.street, order.addressNumber].filter(Boolean).join(", ");
  const line2 = [order.neighborhood, order.city, order.state].filter(Boolean).join(", ");
  return [line1, order.complement, line2, order.postalCode ? `CEP ${order.postalCode}` : null, order.country].filter(
    (l): l is string => Boolean(l && l.trim() !== "")
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const location = useLocation();
  const { showToast } = useToast();
  const listPath = backToListPath(location.state);

  const [order, setOrder] = useState<AdminOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [trackingCode, setTrackingCode] = useState("");
  const [trackingCodeError, setTrackingCodeError] = useState<string | null>(null);
  const [shipping, setShipping] = useState(false);

  const [notes, setNotes] = useState("");
  const [savingNotes, setSavingNotes] = useState(false);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    api
      .getOrder(id)
      .then((data) => {
        if (cancelled) return;
        setOrder(data);
        setNotes(data.internalNotes ?? "");
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        // 404 tem mensagem própria (pedido pode ter sido removido/id errado);
        // qualquer outro erro (rede, 5xx) usa a mensagem genérica.
        setLoadError(err instanceof ApiError && err.status === 404 ? "Pedido não encontrado." : "Não foi possível carregar o pedido.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id, reloadTick]);

  async function handleShip(e: FormEvent) {
    e.preventDefault();
    if (!order) return;

    const trimmed = trackingCode.trim();
    if (trimmed === "") {
      setTrackingCodeError("Informe o código de rastreio.");
      return;
    }
    if (trimmed.length > MAX_TRACKING_CODE_LENGTH) {
      setTrackingCodeError(`Código de rastreio muito longo (máximo ${MAX_TRACKING_CODE_LENGTH} caracteres).`);
      return;
    }
    setTrackingCodeError(null);

    setShipping(true);
    try {
      const result = await api.markOrderShipped(order.id, trimmed);
      setOrder({ ...order, status: result.status, trackingCode: result.trackingCode, shippedAt: result.shippedAt });
      showToast("success", "Pedido marcado como enviado");
    } catch (err) {
      showToast("error", err instanceof ApiError ? err.message : "Não foi possível marcar o pedido como enviado");
    } finally {
      setShipping(false);
    }
  }

  async function handleSaveNotes() {
    if (!order) return;
    setSavingNotes(true);
    try {
      const result = await api.updateOrderNotes(order.id, notes);
      setOrder({ ...order, internalNotes: result.internalNotes });
      showToast("success", "Nota salva");
    } catch (err) {
      showToast("error", err instanceof ApiError ? err.message : "Não foi possível salvar a nota");
    } finally {
      setSavingNotes(false);
    }
  }

  if (loading) {
    return (
      <div>
        <Link to={listPath} className="text-sm text-[#5F84BA] hover:underline">
          ← Voltar para pedidos
        </Link>
        <p className="mt-6 text-center text-sm text-[#64748B]">Carregando...</p>
      </div>
    );
  }

  if (loadError || !order) {
    return (
      <div>
        <Link to={listPath} className="text-sm text-[#5F84BA] hover:underline">
          ← Voltar para pedidos
        </Link>
        <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EF4444] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
          <span>{loadError ?? "Não foi possível carregar o pedido."}</span>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="rounded-lg border border-[#EF4444] px-3 py-1 font-medium transition hover:bg-white"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  const addrLines = addressLines(order);
  const notesDirty = notes !== (order.internalNotes ?? "");

  return (
    <div>
      <Link to={listPath} className="text-sm text-[#5F84BA] hover:underline">
        ← Voltar para pedidos
      </Link>

      <div className="mt-3 mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          {/* feat/order-number: número de exibição no título; o cuid
              (chave técnica real, usada na URL/rotas) some pra discreto —
              nunca o identificador principal pra humano, mas disponível
              pra suporte copiar/colar numa dúvida técnica. Pedido sem
              número (não deveria acontecer, coluna é NOT NULL — defensivo
              mesmo assim) cai no cuid como título. */}
          <h1 className="text-lg font-semibold text-[#1A1A1A]">{order.orderNumber ? `Pedido #${order.orderNumber}` : `Pedido ${order.id}`}</h1>
          {order.orderNumber ? <p className="break-all text-xs text-[#94A3B8]">{order.id}</p> : null}
          <p className="text-sm text-[#64748B]">Criado em {formatDateTime(order.createdAt)} · Atualizado em {formatDateTime(order.updatedAt)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <OrderStatusBadge status={order.status} />
          {order.requiresManualReview && <ManualReviewBadge reason={order.manualReviewReason} />}
        </div>
      </div>

      {order.requiresManualReview && order.manualReviewReason && (
        <div role="alert" className="mb-4 rounded-lg border border-[#EF4444] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
          <strong>Revisão manual pendente:</strong> {order.manualReviewReason}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-[#1A1A1A]">Cliente</h2>
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-[#64748B]">Nome</dt>
              <dd className="break-words text-[#1A1A1A]">{order.customerName}</dd>
            </div>
            <div>
              <dt className="text-[#64748B]">Telefone</dt>
              <dd className="break-words text-[#1A1A1A]">{order.customerPhone}</dd>
            </div>
            <div>
              <dt className="text-[#64748B]">E-mail</dt>
              <dd className="break-words text-[#1A1A1A]">{orText(order.email)}</dd>
            </div>
            <div>
              <dt className="text-[#64748B]">CPF/CNPJ</dt>
              <dd className="break-words text-[#1A1A1A]">{orText(order.document)}</dd>
            </div>
            <div>
              <dt className="text-[#64748B]">Canal</dt>
              <dd className="text-[#1A1A1A]">
                {order.channel === "whatsapp" ? "WhatsApp" : order.channel === "pix" ? "Pix (checkout)" : order.channel}
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-[#1A1A1A]">Endereço de entrega</h2>
          {addrLines.length === 0 ? (
            <p className="text-sm text-[#64748B]">{DASH} (pedido sem checkout de pagamento cadastrado)</p>
          ) : (
            <p className="whitespace-pre-line break-words text-sm text-[#1A1A1A]">{addrLines.join("\n")}</p>
          )}
        </section>

        <section className="rounded-lg border border-[#E2E8F0] bg-white p-4 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold text-[#1A1A1A]">Itens</h2>
          {order.items.length === 0 ? (
            <p className="text-sm text-[#64748B]">Nenhum item registrado neste pedido.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-[#64748B]">
                  <tr>
                    <th className="py-1 pr-3">Peça</th>
                    <th className="py-1 pr-3">Quantidade</th>
                    <th className="py-1 pr-3">Preço unitário</th>
                    <th className="py-1 pr-3">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((item, index) => (
                    <tr key={`${item.productId ?? "sem-id"}-${index}`} className="border-t border-[#E2E8F0]">
                      <td className="break-words py-1.5 pr-3 text-[#1A1A1A]">{orText(item.name)}</td>
                      <td className="py-1.5 pr-3 text-[#1A1A1A]">{item.quantity ?? DASH}</td>
                      <td className="py-1.5 pr-3 text-[#1A1A1A]">{formatCurrency(item.unitPrice)}</td>
                      <td className="py-1.5 pr-3 text-[#1A1A1A]">
                        {item.quantity !== null && item.unitPrice !== null ? formatCurrency(item.quantity * item.unitPrice) : DASH}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-[#1A1A1A]">Frete e seguro</h2>
          {isWhatsappSnapshot(order) && (
            <p className="mb-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
              Frete e seguro informados pelo cliente no carrinho (pedido pelo WhatsApp) — não confirmados pelo servidor.
            </p>
          )}
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-[#64748B]">Itens</dt>
              <dd className="text-[#1A1A1A]">{formatCurrency(order.itemsTotal)}</dd>
            </div>
            <div>
              <dt className="text-[#64748B]">Frete ({orText(order.shippingService)})</dt>
              <dd className="text-[#1A1A1A]">{formatCurrency(order.shippingCost)}</dd>
            </div>
            <div>
              <dt className="text-[#64748B]">Seguro</dt>
              <dd className="text-[#1A1A1A]">
                {order.shippingInsurance === null
                  ? DASH
                  : order.shippingInsurance.included
                    ? `Incluído${order.shippingInsurance.valueBRL !== null ? `, valor declarado ${formatCurrency(order.shippingInsurance.valueBRL)}` : ""}`
                    : "Recusado pelo cliente"}
              </dd>
            </div>
            <div>
              <dt className="text-[#64748B]">Prazo estimado</dt>
              <dd className="text-[#1A1A1A]">{order.shippingDeadlineDays !== null ? `${order.shippingDeadlineDays} dias` : DASH}</dd>
            </div>
            <div>
              <dt className="text-[#64748B]">Subtotal dos itens (WhatsApp)</dt>
              <dd className="text-[#1A1A1A]">{formatCurrency(order.totalEstimate)}</dd>
            </div>
            {order.shippingCost !== null && (
              <div>
                <dt className="text-[#64748B]">Total estimado com frete e seguro</dt>
                <dd className="text-[#1A1A1A]">
                  {formatCurrency((order.itemsTotal ?? order.totalEstimate) + order.shippingCost + (order.insuranceCost ?? 0))}
                  <span className="ml-1 text-xs text-[#94A3B8]">(estimativa, não confirmada)</span>
                </dd>
              </div>
            )}
            <div className="border-t border-[#E2E8F0] pt-2">
              <dt className="font-medium text-[#64748B]">Total cobrado</dt>
              <dd className="text-base font-semibold text-[#1A1A1A]">{formatCurrency(order.totalAmount)}</dd>
            </div>
          </dl>
        </section>

        <section className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <h2 className="mb-3 text-sm font-semibold text-[#1A1A1A]">Pagamentos</h2>
          {order.payments.length === 0 ? (
            <p className="text-sm text-[#64748B]">Nenhum pagamento registrado (pedido pelo WhatsApp).</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {order.payments.map((payment) => (
                <li key={payment.id} className="border-t border-[#E2E8F0] pt-2 first:border-t-0 first:pt-0">
                  <p className="text-[#1A1A1A]">
                    {payment.provider} · {payment.method} · <span className="font-medium">{payment.status}</span>
                  </p>
                  <p className="text-[#64748B]">
                    {formatCurrency(payment.amount)} — criado em {formatDateTime(payment.createdAt)}
                    {payment.paidAt && ` · pago em ${formatDateTime(payment.paidAt)}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-lg border border-[#E2E8F0] bg-white p-4 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold text-[#1A1A1A]">Envio</h2>
          {order.trackingCode && (
            <p className="mb-3 text-sm text-[#1A1A1A]">
              Código de rastreio registrado: <span className="break-all font-medium">{order.trackingCode}</span>
              {order.shippedAt && ` — enviado em ${formatDateTime(order.shippedAt)}`}
            </p>
          )}
          {order.status === "pago" ? (
            <form onSubmit={handleShip} className="flex flex-wrap items-end gap-3">
              <div className="min-w-[220px] flex-1">
                <label className={labelClass} htmlFor="trackingCode">
                  Marcar como enviado — código de rastreio
                </label>
                <input
                  id="trackingCode"
                  type="text"
                  value={trackingCode}
                  onChange={(e) => {
                    setTrackingCode(e.target.value);
                    if (trackingCodeError) setTrackingCodeError(null);
                  }}
                  maxLength={MAX_TRACKING_CODE_LENGTH}
                  className={fieldClass}
                  aria-invalid={trackingCodeError ? true : undefined}
                  aria-describedby={trackingCodeError ? "trackingCode-error" : undefined}
                />
                {trackingCodeError && (
                  <p id="trackingCode-error" role="alert" className="mt-1 text-sm text-[#B91C1C]">
                    {trackingCodeError}
                  </p>
                )}
              </div>
              <button
                type="submit"
                disabled={shipping}
                className="rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-medium text-[#010B1A] transition hover:bg-[#B37D3F] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {shipping ? "Enviando..." : "Marcar como enviado"}
              </button>
            </form>
          ) : (
            !order.trackingCode && (
              <p className="text-sm text-[#64748B]">
                {order.status === "enviado" || order.status === "entregue"
                  ? "Nenhum código de rastreio registrado."
                  : 'Disponível apenas para pedidos com status "Pago".'}
              </p>
            )
          )}
        </section>

        <section className="rounded-lg border border-[#E2E8F0] bg-white p-4 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold text-[#1A1A1A]">Notas internas</h2>
          <label className="sr-only" htmlFor="internalNotes">
            Notas internas
          </label>
          <textarea
            id="internalNotes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={MAX_NOTES_LENGTH}
            rows={4}
            placeholder="Observações do Felipe sobre este pedido, visíveis só no admin..."
            className={fieldClass}
          />
          <div className="mt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={handleSaveNotes}
              disabled={savingNotes || !notesDirty}
              className="rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-medium text-[#010B1A] transition hover:bg-[#B37D3F] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {savingNotes ? "Salvando..." : "Salvar nota"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
