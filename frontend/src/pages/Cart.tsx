import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useCart } from "../lib/cart";
import { formatPrice, formatWeightSize, localizeProductName } from "../lib/format";
import { computeOrderTotals, formatCents } from "../lib/shipping/money";
import { canProceedToCheckout, insuranceBlocksProceeding } from "../lib/shipping/confirmFlow";
import { shippingAmountBRL } from "../lib/shipping/summary";
import { useShippingController } from "../lib/shipping/useShippingController";
import { OrderSummary } from "../components/shipping/OrderSummary";
import { ShippingCalculator } from "../components/shipping/ShippingCalculator";
import { useExchangeRate } from "../lib/exchangeRate";
import { PublicHeader } from "../components/landing/PublicHeader";
import { WhatsAppFloatingButton } from "../components/landing/WhatsAppFloatingButton";
import { WHATSAPP_HREF } from "../lib/whatsapp";
import { ProductImage } from "../components/ProductImage";
import { isPaymentsEnabled } from "../lib/payments/flags";

export function Cart() {
  const { t, i18n } = useTranslation();
  const { items, removeItem, updateQuantity } = useCart();
  const navigate = useNavigate();
  const exchangeRate = useExchangeRate();
  const shipping = useShippingController(items);
  // Subtotal, frete e total somam exatamente (centavos inteiros já arredondados).
  const totals = computeOrderTotals(
    items.map((i) => i.unitPrice * i.quantity),
    shippingAmountBRL(shipping.summary),
    i18n.language,
    exchangeRate
  );

  const insuranceBlocked = insuranceBlocksProceeding(shipping.summary);
  const canProceed = canProceedToCheckout(shipping.summary) && !insuranceBlocked;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#1A1A1A]">
      <PublicHeader />
      <div className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-2xl font-bold">{t("cart.title")}</h1>

        {items.length === 0 ? (
          <div className="mt-6 rounded-lg border border-[#E2E8F0] bg-white p-8 text-center">
            <p className="text-[#64748B]">{t("cart.empty")}</p>
            <Link
              to="/catalogo"
              className="mt-4 inline-block rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-semibold text-[#010B1A] transition hover:bg-[#B37D3F]"
            >
              {t("cart.viewCatalog")}
            </Link>
          </div>
        ) : (
          <>
            <div id="cart-items" className="mt-6 divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-white">
              {items.map((item, index) => {
                const itemName = localizeProductName(item, i18n.language, t);
                const weightSize = formatWeightSize(item.weightGrams, item.sizeCm, i18n.language);

                return (
                  <div key={item.productId} className="flex flex-wrap items-center gap-4 p-4">
                    <ProductImage variant="thumb" src={item.imageUrl} alt={itemName} />
                    <div className="min-w-[140px] flex-1">
                      <p className="font-medium text-[#1A1A1A]">{itemName}</p>
                      {weightSize && <p className="text-xs text-[#94A3B8]">{weightSize}</p>}
                      <p className="text-sm text-[#64748B]">
                        {formatPrice(item.unitPrice, i18n.language, exchangeRate)} {t("cart.perUnit")}
                      </p>
                    </div>
                    <input
                      type="number"
                      min={1}
                      value={item.quantity}
                      onChange={(e) => updateQuantity(item.productId, Math.max(1, Number(e.target.value)))}
                      className="w-16 rounded-lg border border-[#E2E8F0] px-2 py-1 text-center text-sm outline-none transition focus:border-[#C78F50] focus:ring-2 focus:ring-[#C78F50]/20"
                    />
                    <p className="w-24 text-right font-semibold text-[#1A1A1A]">
                      {formatCents(totals.lineCents[index], i18n.language, exchangeRate)}
                    </p>
                    <button
                      onClick={() => removeItem(item.productId)}
                      className="text-sm text-[#64748B] transition hover:text-[#DC2626]"
                    >
                      {t("cart.remove")}
                    </button>
                  </div>
                );
              })}
            </div>

            <ShippingCalculator
              controller={shipping}
              items={items}
              exchangeRate={exchangeRate}
              onCloseArranged={() => navigate("/finalizar")}
            />

            <div className="mt-6">
              <OrderSummary totals={totals} summary={shipping.summary} exchangeRate={exchangeRate} />
            </div>

            {/* O pedido só avança com frete cotado ou "a combinar" permitido. */}
            <button
              onClick={() => navigate("/finalizar")}
              disabled={!canProceed}
              className="mt-6 w-full rounded-lg bg-[#C78F50] px-4 py-3 font-semibold text-[#010B1A] transition hover:bg-[#B37D3F] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("cart.checkout")}
            </button>
            {!canProceed && insuranceBlocked && (
              <p className="mt-2 text-center text-sm text-[#64748B]" data-testid="insurance-blocks-proceed">
                {t("shipping.insurance.acknowledgeToProceed")}
              </p>
            )}
            {!canProceed && !insuranceBlocked && (
              <p className="mt-2 text-center text-sm text-[#64748B]" data-testid="calculate-to-continue">
                {t("shipping.proceed.calculateFirst")}
              </p>
            )}

            {/* Pagamento pelo site (Pix) — feat/pagamento-checkout-frontend,
                só aparece com VITE_PAYMENTS_ENABLED=true (padrão: desligado,
                site idêntico ao de hoje). Independente do estado do frete do
                fluxo WhatsApp acima: o checkout de pagamento cota o frete
                (somente PAC) no próprio backend, sem depender desta cotação. */}
            {isPaymentsEnabled() && (
              <div className="mt-3" data-testid="pix-checkout-entry">
                <button
                  onClick={() => navigate("/checkout")}
                  disabled={items.some((item) => item.quantity > 1)}
                  className="w-full rounded-lg border border-[#C78F50] px-4 py-3 font-semibold text-[#C78F50] transition hover:bg-[#FFF7ED] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {t("cart.payWithPix")}
                </button>
                {items.some((item) => item.quantity > 1) && (
                  <p className="mt-2 text-center text-sm text-[#64748B]" data-testid="pix-quantity-blocked">
                    {t("cart.payWithPixQuantityBlocked")}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <WhatsAppFloatingButton whatsappHref={WHATSAPP_HREF} />
    </div>
  );
}
