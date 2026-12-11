import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { Pagination } from "../components/Pagination";
import { clampPage, totalPages } from "../lib/pagination";
import type { AdminOrderListItem, OrderStatus } from "../types";

const DEFAULT_PAGE_SIZE = 20;

const STATUS_LABELS: Record<OrderStatus, string> = {
  criado: "Criado (WhatsApp)",
  aguardando_pagamento: "Aguardando pagamento",
  pago: "Pago",
  enviado: "Enviado",
  entregue: "Entregue",
  expirado: "Expirado",
  cancelado: "Cancelado",
  reembolsado: "Reembolsado",
};

const STATUS_OPTIONS = Object.keys(STATUS_LABELS) as OrderStatus[];

const fieldClass =
  "rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#C78F50] focus:ring-2 focus:ring-[#C78F50]/20";

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

function formatCurrency(value: number): string {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function channelLabel(channel: string): string {
  return channel === "whatsapp" ? "WhatsApp" : channel;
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

function StatusBadge({ status }: { status: OrderStatus }) {
  const isPago = status === "pago";
  const isTerminalNegativo = status === "expirado" || status === "cancelado";
  const className = isPago
    ? "border-[#22C55E] bg-[#F0FDF4] text-[#15803D]"
    : isTerminalNegativo
      ? "border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]"
      : "border-[#5F84BA] bg-[#EFF4FB] text-[#2C5282]";
  return <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${className}`}>{STATUS_LABELS[status]}</span>;
}

function ManualReviewBadge({ reason }: { reason: string | null }) {
  return (
    <span
      title={reason ?? undefined}
      className="rounded-full border border-[#EF4444] bg-[#FEF2F2] px-2 py-0.5 text-xs font-medium text-[#B91C1C]"
    >
      Revisão manual
    </span>
  );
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
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  function update(patch: { status?: string; channel?: string; page?: number }) {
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
      // Trocar um filtro sempre volta para a página 1 (a página atual pode
      // não existir mais no resultado filtrado).
      const nextPage = patch.page ?? 1;
      if (nextPage > 1) next.set("page", String(nextPage));
      else next.delete("page");
      return next;
    });
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);

    api
      .listOrders({
        status: status || undefined,
        channel: channel || undefined,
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
  }, [status, channel, page, reloadTick]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pages = totalPages(total, data?.pageSize ?? DEFAULT_PAGE_SIZE);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-[#1A1A1A]">Pedidos</h1>
      </div>

      <div className="mb-4 flex flex-wrap gap-3">
        <select
          value={status}
          onChange={(e) => update({ status: e.target.value })}
          aria-label="Filtrar por status"
          className={fieldClass}
        >
          <option value="">Todos os status</option>
          {STATUS_OPTIONS.map((value) => (
            <option key={value} value={value}>
              {STATUS_LABELS[value]}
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
        </select>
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
                <td colSpan={8} className="px-4 py-6 text-center text-[#64748B]">
                  Carregando...
                </td>
              </tr>
            )}
            {!loading && !loadError && items.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center">
                  <p className="font-medium text-[#1A1A1A]">
                    {status || channel ? "Nenhum pedido encontrado" : "Nenhum pedido registrado ainda"}
                  </p>
                  <p className="mt-1 text-sm text-[#64748B]">
                    {status || channel ? "Tente ajustar os filtros." : "Pedidos do WhatsApp e do checkout aparecem aqui conforme chegam."}
                  </p>
                </td>
              </tr>
            )}
            {items.map((order) => (
              <tr key={order.id} className="border-t border-[#E2E8F0]">
                <td className="px-4 py-2 text-[#64748B]">{formatDateTime(order.createdAt)}</td>
                <td className="px-4 py-2 text-[#1A1A1A]">{order.customerName}</td>
                <td className="px-4 py-2 text-[#64748B]">{order.customerPhone}</td>
                <td className="px-4 py-2 text-[#64748B]">{channelLabel(order.channel)}</td>
                <td className="px-4 py-2 text-[#64748B]">{order.documentMasked ?? "—"}</td>
                <td className="px-4 py-2 text-[#1A1A1A]">{formatCurrency(order.total)}</td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={order.status} />
                    {order.requiresManualReview && <ManualReviewBadge reason={order.manualReviewReason} />}
                  </div>
                </td>
                <td className="px-4 py-2"></td>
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
            <p className="font-medium text-[#1A1A1A]">{status || channel ? "Nenhum pedido encontrado" : "Nenhum pedido registrado ainda"}</p>
            <p className="mt-1 text-sm text-[#64748B]">
              {status || channel ? "Tente ajustar os filtros." : "Pedidos do WhatsApp e do checkout aparecem aqui conforme chegam."}
            </p>
          </div>
        )}
        {items.map((order) => (
          <div
            key={order.id}
            className={`rounded-lg border border-[#E2E8F0] bg-white p-4 transition-opacity ${loading && data ? "opacity-60" : ""}`}
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <p className="font-medium text-[#1A1A1A]">{order.customerName}</p>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <StatusBadge status={order.status} />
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

