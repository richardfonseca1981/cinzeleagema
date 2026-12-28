import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { Pagination } from "../components/Pagination";
import { clampPage, totalPages } from "../lib/pagination";
import { ManualReviewBadge, ORDER_STATUS_LABELS, OrderStatusBadge } from "../components/OrderStatusBadge";
import type { AdminOrderListItem, OrderStatus } from "../types";

const DEFAULT_PAGE_SIZE = 20;
// Debounce da busca por número (feat/order-number) — mesma ideia de
// ProductList.tsx (busca por texto), mas sem o ref de "confirmação" dele:
// aqui não existe carga assíncrona de categorias disputando com o usuário
// digitando, então o debounce simples já evita 1 requisição por tecla.
const ORDER_NUMBER_SEARCH_DEBOUNCE_MS = 300;

const STATUS_OPTIONS = Object.keys(ORDER_STATUS_LABELS) as OrderStatus[];

const fieldClass =
  "rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#C78F50] focus:ring-2 focus:ring-[#C78F50]/20";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

function formatCurrency(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function channelLabel(channel: string): string {
  if (channel === "whatsapp") return "WhatsApp";
  if (channel === "pix") return "Pix (checkout)";
  return channel;
}

// "#1001" — ou o cuid (truncado, só pra não quebrar o layout) se por algum
// motivo `orderNumber` não vier (pedido anterior à migration desta coluna,
// se algum dia existir; a coluna é NOT NULL para tudo criado depois dela —
// feat/order-number). Defensivo de propósito, mesmo a API sempre devolver
// um número hoje.
function orderLabel(order: Pick<AdminOrderListItem, "id" | "orderNumber">): string {
  return order.orderNumber ? `#${order.orderNumber}` : order.id.slice(0, 8);
}

// "Mostrando 1–20 de 45 pedidos" — mesma lógica de lib/pagination.ts
// (rangeText), só com o substantivo certo (lá é fixo em "produto(s)").
function orderRangeText(page: number, pageSize: number, total: number): string {
  if (!(total > 0)) return "Nenhum pedido";
  const current = clampPage(page, totalPages(total, pageSize));
  const start = (current - 1) * pageSize + 1;
  const end = Math.min(current * pageSize, total);
  return `Mostrando ${start}–${end} de ${total} pedido${total === 1 ? "" : "s"}`;
}

interface PageData {
  items: AdminOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export function OrderList() {
  const [searchParams, setSearchParams] = useSearchParams();
  const status = (searchParams.get("status") as OrderStatus | null) ?? "";
  const channel = searchParams.get("channel") ?? "";
  const orderNumberParam = searchParams.get("orderNumber") ?? "";
  const manualReviewOnly = searchParams.get("requiresManualReview") === "true";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  // Campo de busca por número — estado local para não disparar 1 requisição
  // por tecla (debounce abaixo); sincronizado de volta com a URL quando ela
  // muda por fora (Voltar/F5), mesma ideia de ProductList.tsx.
  const [orderNumberInput, setOrderNumberInput] = useState(orderNumberParam);
  const committedOrderNumberRef = useRef(orderNumberParam);

  function update(patch: { status?: string; channel?: string; orderNumber?: string; requiresManualReview?: boolean; page?: number }) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (patch.status !== undefined) {
        if (patch.status) next.set("status", patch.status);
        else next.delete("status");
      }
      if (patch.channel !== undefined) {
        if (patch.channel) next.set("channel", patch.channel);
        else next.delete("channel");
      }
      if (patch.orderNumber !== undefined) {
        if (patch.orderNumber) next.set("orderNumber", patch.orderNumber);
        else next.delete("orderNumber");
      }
      if (patch.requiresManualReview !== undefined) {
        if (patch.requiresManualReview) next.set("requiresManualReview", "true");
        else next.delete("requiresManualReview");
      }
      // Trocar um filtro sempre volta para a página 1 (a página atual pode
      // não existir mais no resultado filtrado).
      const nextPage = patch.page ?? 1;
      if (nextPage > 1) next.set("page", String(nextPage));
      else next.delete("page");
      return next;
    });
  }

  useEffect(() => {
    if (orderNumberParam === committedOrderNumberRef.current) return;
    committedOrderNumberRef.current = orderNumberParam;
    setOrderNumberInput(orderNumberParam);
  }, [orderNumberParam]);

  useEffect(() => {
    // Só dígitos (mesmo texto de erro do input abaixo) — qualquer outra
    // coisa (vazio, letras, "0", número negativo) limpa o filtro em vez de
    // mandar uma busca inválida pro backend (z.coerce.number().positive()).
    const digitsOnly = /^[1-9]\d*$/.test(orderNumberInput.trim()) ? orderNumberInput.trim() : "";
    if (digitsOnly === orderNumberParam) return;
    const timer = setTimeout(() => {
      committedOrderNumberRef.current = digitsOnly;
      update({ orderNumber: digitsOnly });
    }, ORDER_NUMBER_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderNumberInput]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);

    api
      .listOrders({
        status: status || undefined,
        channel: channel || undefined,
        orderNumber: orderNumberParam ? Number(orderNumberParam) : undefined,
        requiresManualReview: manualReviewOnly || undefined,
        page,
        pageSize: DEFAULT_PAGE_SIZE,
      })
      .then((res) => {
        if (cancelled) return;
        setData({ items: res.items, total: res.total, page: res.page, pageSize: res.pageSize });
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, channel, orderNumberParam, manualReviewOnly, page, reloadTick]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = totalPages(total, data?.pageSize ?? DEFAULT_PAGE_SIZE);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-[#1A1A1A]">Pedidos</h1>
      </div>

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          type="text"
          inputMode="numeric"
          value={orderNumberInput}
          onChange={(e) => setOrderNumberInput(e.target.value)}
          placeholder="Buscar por nº do pedido"
          aria-label="Buscar por número do pedido"
          className={fieldClass}
        />
        <select
          value={status}
          onChange={(e) => update({ status: e.target.value })}
          aria-label="Filtrar por status"
          className={fieldClass}
        >
          <option value="">Todos os status</option>
          {STATUS_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {ORDER_STATUS_LABELS[value]}
            </option>
          ))}
        </select>
        <select
          value={channel}
          onChange={(e) => update({ channel: e.target.value })}
          aria-label="Filtrar por canal"
          className={fieldClass}
        >
          <option value="">Todos os canais</option>
          <option value="whatsapp">WhatsApp</option>
          {/* fix/checkout-canal-pix: POST /api/checkout agora grava channel="pix" */}
          <option value="pix">Pix (checkout)</option>
        </select>
        <label className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm">
          <input
            type="checkbox"
            checked={manualReviewOnly}
            onChange={(e) => update({ requiresManualReview: e.target.checked })}
          />
          Revisão manual
        </label>
      </div>

      {loadError && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#EF4444] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
          <span>Não foi possível carregar os pedidos.</span>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="rounded-lg border border-[#EF4444] px-3 py-1 font-medium transition hover:bg-white"
          >
            Tentar novamente
          </button>
        </div>
      )}

      <div className="hidden overflow-x-auto rounded-lg border border-[#E2E8F0] bg-white sm:block" aria-busy={loading}>
        {loading && data && (
          <p className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-1.5 text-xs text-[#64748B]" role="status">
            Atualizando...
          </p>
        )}
        <table className={`w-full text-left text-sm transition-opacity ${loading && data ? "opacity-60" : ""}`}>
          <thead className="bg-[#F8FAFC] text-[#64748B]">
            <tr>
              <th className="px-4 py-2">Nº</th>
              <th className="px-4 py-2">Data</th>
              <th className="px-4 py-2">Cliente</th>
              <th className="px-4 py-2">Telefone</th>
              <th className="px-4 py-2">Canal</th>
              <th className="px-4 py-2">Documento</th>
              <th className="px-4 py-2">Total</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && !data && (
              <tr>
                <td colSpan={9} className="px-4 py-6 text-center text-[#64748B]">
                  Carregando...
                </td>
              </tr>
            )}
            {!loading && !loadError && items.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center">
                  <p className="font-medium text-[#1A1A1A]">
                    {status || channel || orderNumberParam || manualReviewOnly ? "Nenhum pedido encontrado" : "Nenhum pedido registrado ainda"}
                  </p>
                  <p className="mt-1 text-sm text-[#64748B]">
                    {status || channel || orderNumberParam || manualReviewOnly
                    ? "Tente ajustar os filtros."
                    : "Pedidos do WhatsApp e do checkout aparecem aqui conforme chegam."}
                  </p>
                </td>
              </tr>
            )}
            {items.map((order) => (
              <tr key={order.id} className="border-t border-[#E2E8F0]">
                <td className="px-4 py-2 text-[#1A1A1A]">{orderLabel(order)}</td>
                <td className="px-4 py-2 text-[#64748B]">{formatDateTime(order.createdAt)}</td>
                <td className="px-4 py-2 text-[#1A1A1A]">{order.customerName}</td>
                <td className="px-4 py-2 text-[#64748B]">{order.customerPhone}</td>
                <td className="px-4 py-2 text-[#64748B]">{channelLabel(order.channel)}</td>
                <td className="px-4 py-2 text-[#64748B]">{order.documentMasked ?? "—"}</td>
                <td className="px-4 py-2 text-[#1A1A1A]">{formatCurrency(order.total)}</td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <OrderStatusBadge status={order.status} />
                    {order.requiresManualReview && <ManualReviewBadge reason={order.manualReviewReason} />}
                  </div>
                </td>
                <td className="px-4 py-2 text-right">
                  <Link to={`/admin/pedidos/${order.id}`} state={{ from: `?${searchParams.toString()}` }} className="text-[#5F84BA] hover:underline">
                    Ver detalhe
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Abaixo de 640px: mesmas linhas em formato de card (sem scroll horizontal). */}
      <div className="space-y-3 sm:hidden" aria-busy={loading}>
        {loading && !data && <p className="px-1 py-6 text-center text-sm text-[#64748B]">Carregando...</p>}
        {!loading && !loadError && items.length === 0 && (
          <div className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-10 text-center">
            <p className="font-medium text-[#1A1A1A]">
              {status || channel || orderNumberParam || manualReviewOnly ? "Nenhum pedido encontrado" : "Nenhum pedido registrado ainda"}
            </p>
            <p className="mt-1 text-sm text-[#64748B]">
              {status || channel || orderNumberParam || manualReviewOnly
                ? "Tente ajustar os filtros."
                : "Pedidos do WhatsApp e do checkout aparecem aqui conforme chegam."}
            </p>
          </div>
        )}
        {items.map((order) => (
          <div
            key={order.id}
            className={`rounded-lg border border-[#E2E8F0] bg-white p-4 transition-opacity ${loading && data ? "opacity-60" : ""}`}
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <p className="font-medium text-[#1A1A1A]">
                {orderLabel(order)} · {order.customerName}
              </p>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <OrderStatusBadge status={order.status} />
                {order.requiresManualReview && <ManualReviewBadge reason={order.manualReviewReason} />}
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              <div>
                <dt className="text-[#64748B]">Data</dt>
                <dd className="text-[#1A1A1A]">{formatDateTime(order.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-[#64748B]">Telefone</dt>
                <dd className="text-[#1A1A1A]">{order.customerPhone}</dd>
              </div>
              <div>
                <dt className="text-[#64748B]">Canal</dt>
                <dd className="text-[#1A1A1A]">{channelLabel(order.channel)}</dd>
              </div>
              <div>
                <dt className="text-[#64748B]">Documento</dt>
                <dd className="text-[#1A1A1A]">{order.documentMasked ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-[#64748B]">Total</dt>
                <dd className="text-[#1A1A1A]">{formatCurrency(order.total)}</dd>
              </div>
            </dl>
            <div className="mt-3 border-t border-[#E2E8F0] pt-3 text-sm">
              <Link to={`/admin/pedidos/${order.id}`} state={{ from: `?${searchParams.toString()}` }} className="text-[#5F84BA] hover:underline">
                Ver detalhe
              </Link>
            </div>
          </div>
        ))}
      </div>

      {data && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[#64748B]" aria-live="polite">
            {orderRangeText(data.page, data.pageSize, total)}
          </p>
          <Pagination page={page} pages={pages} onChange={(p) => update({ page: p })} disabled={loading} />
        </div>
      )}
    </div>
  );
}

