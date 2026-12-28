import { FormEvent, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useCart } from "../lib/cart";
import { api, ApiError } from "../lib/api";
import { localizeProductName } from "../lib/format";
import { maskCpfCnpj, isValidCpfOrCnpj } from "../lib/payments/documentValidator";
import { BRAZIL_UFS } from "../lib/payments/brazilStates";
import { savePixSession } from "../lib/payments/session";
import { trackEvent } from "../lib/analytics";
import { PublicHeader } from "../components/landing/PublicHeader";
import { WhatsAppFloatingButton } from "../components/landing/WhatsAppFloatingButton";
import { WHATSAPP_HREF } from "../lib/whatsapp";

// Máscara simples de telefone BR (10 ou 11 dígitos) — o checkout de
// pagamento é só Brasil (ver backend checkout.schema.ts), diferente de
// lib/phone.ts (normalizePhone), que também aceita formato internacional
// para o fluxo do WhatsApp.
function maskBrazilianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  const ddd = digits.slice(0, 2);
  const rest = digits.slice(2);
  if (!ddd) return "";
  if (!rest) return `(${ddd}`;
  const splitAt = rest.length > 4 ? rest.length - 4 : rest.length;
  const first = rest.slice(0, splitAt);
  const last = rest.slice(splitAt);
  return last ? `(${ddd}) ${first}-${last}` : `(${ddd}) ${first}`;
}

function maskPostalCode(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  return digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

interface FormState {
  name: string;
  phone: string;
  email: string;
  document: string;
  postalCode: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  insuranceIncluded: boolean;
  insuranceAcknowledgedDecline: boolean;
  termsAccepted: boolean;
}

const EMPTY_FORM: FormState = {
  name: "",
  phone: "",
  email: "",
  document: "",
  postalCode: "",
  street: "",
  number: "",
  complement: "",
  neighborhood: "",
  city: "",
  state: "",
  // Seguro marcado por padrão, mesma convenção do carrinho atual (ver
  // lib/shipping/confirmFlow.ts applyQuote) — nunca parte desmarcado.
  insuranceIncluded: true,
  insuranceAcknowledgedDecline: false,
  // Aceite dos Termos de Venda/Política de Privacidade/Política de Troca e
  // Devolução — obrigatório antes de pagar (ver checkbox abaixo). Nunca
  // marcado por padrão, diferente do seguro.
  termsAccepted: false,
};

type FieldErrors = Partial<Record<keyof FormState, boolean>>;

export function CheckoutPayment() {
  const { t, i18n } = useTranslation();
  const { items, clear } = useCart();
  const navigate = useNavigate();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // CEP → cidade/UF (mesma rota pública já usada pela calculadora de frete,
  // GET /api/shipping/postal-code/:code — nunca duplica lógica de CEP).
  useEffect(() => {
    const digits = form.postalCode.replace(/\D/g, "");
    if (digits.length !== 8) return;
    const controller = new AbortController();
    api
      .lookupPostalCode(digits, controller.signal)
      .then((res) => {
        setForm((prev) => ({
          ...prev,
          city: res.city && !prev.city ? res.city : prev.city,
          state: res.state && !prev.state ? res.state : prev.state,
        }));
      })
      .catch(() => {
        // CEP não encontrado/serviço fora do ar: segue sem preencher — o
        // comprador digita cidade/UF manualmente.
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.postalCode]);

  const anyQuantityAboveOne = useMemo(() => items.some((item) => item.quantity > 1), [items]);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: false }));
  }

  function validate(): FieldErrors {
    const next: FieldErrors = {};
    if (!form.name.trim()) next.name = true;
    if (!/^\d{10,11}$/.test(form.phone.replace(/\D/g, ""))) next.phone = true;
    if (!isValidEmail(form.email.trim())) next.email = true;
    if (!isValidCpfOrCnpj(form.document)) next.document = true;
    if (form.postalCode.replace(/\D/g, "").length !== 8) next.postalCode = true;
    if (!form.street.trim()) next.street = true;
    if (!form.number.trim()) next.number = true;
    if (!form.neighborhood.trim()) next.neighborhood = true;
    if (!form.city.trim()) next.city = true;
    if (!(BRAZIL_UFS as readonly string[]).includes(form.state)) next.state = true;
    if (!form.insuranceIncluded && !form.insuranceAcknowledgedDecline) next.insuranceAcknowledgedDecline = true;
    if (!form.termsAccepted) next.termsAccepted = true;
    return next;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;
    if (items.length === 0 || anyQuantityAboveOne) return;

    setSubmitting(true);
    try {
      const result = await api.createCheckout({
        items: items.map((item) => ({ productId: item.productId, quantity: 1 })),
        buyer: {
          name: form.name.trim(),
          phone: form.phone.replace(/\D/g, ""),
          email: form.email.trim(),
          document: form.document.replace(/\D/g, ""),
        },
        address: {
          postalCode: form.postalCode.replace(/\D/g, ""),
          street: form.street.trim(),
          number: form.number.trim(),
          complement: form.complement.trim() || null,
          neighborhood: form.neighborhood.trim(),
          city: form.city.trim(),
          state: form.state,
        },
        insurance: form.insuranceIncluded
          ? { included: true }
          : { included: false, acknowledgedDecline: true },
      });

      // Snapshot dos itens ANTES do clear() abaixo — é o único jeito de ter
      // id/sku/nome da peça disponível depois, na hora do evento GA4
      // "purchase" (ver pages/CheckoutPix.tsx): o carrinho já estará vazio, e
      // nem o resultado de POST /api/checkout nem o de GET status trazem
      // itens (ver lib/payments/session.ts).
      savePixSession(
        result,
        items.map((item) => ({ productId: item.productId, sku: item.sku, name: item.name }))
      );
      // Nunca dado pessoal no evento — só o valor e a quantidade (mesma
      // convenção de generate_lead/begin_checkout do fluxo do WhatsApp).
      trackEvent("begin_checkout", { value: Number(result.totalAmount), currency: "BRL", num_items: items.length, method: "pix" });
      clear();
      navigate(`/checkout/${result.orderId}`);
    } catch (err) {
      const code = err instanceof ApiError ? err.message : "generic";
      if (code === "peca_indisponivel") setSubmitError(t("checkoutPayment.errors.pieceUnavailable"));
      else if (code === "frete_indisponivel") setSubmitError(t("checkoutPayment.errors.shippingUnavailable"));
      else if (code === "pix_prazo_insuficiente") setSubmitError(t("checkoutPayment.errors.pixDeadlineTooSoon"));
      else if (err instanceof ApiError && err.status === 429) setSubmitError(t("checkoutPayment.errors.rateLimited"));
      else if (code === "checkout_indisponivel") setSubmitError(t("checkoutPayment.errors.unavailable"));
      else setSubmitError(t("checkoutPayment.errors.generic"));
    } finally {
      setSubmitting(false);
    }
  }

  const inputClass = (hasError?: boolean) =>
    `mt-1 w-full rounded-lg border px-3 py-2 outline-none transition focus:ring-2 focus:ring-[#C78F50]/20 ${
      hasError ? "border-[#DC2626]" : "border-[#E2E8F0] focus:border-[#C78F50]"
    }`;

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#1A1A1A]">
        <PublicHeader />
        <div className="mx-auto max-w-lg px-4 py-16 text-center">
          <p className="text-[#64748B]">{t("checkoutPayment.emptyCart")}</p>
          <Link to="/carrinho" className="mt-4 inline-block rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-semibold text-[#010B1A] transition hover:bg-[#B37D3F]">
            {t("checkoutPayment.backToCart")}
          </Link>
        </div>
        <WhatsAppFloatingButton whatsappHref={WHATSAPP_HREF} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#1A1A1A]">
      <PublicHeader />
      <div className="mx-auto max-w-lg px-4 py-8">
        <h1 className="text-2xl font-bold">{t("checkoutPayment.title")}</h1>
        <p className="mt-1 text-sm text-[#64748B]">{t("checkoutPayment.subtitle")}</p>

        <div className="mt-6 rounded-lg border border-[#E2E8F0] bg-white p-4">
          <p className="text-sm font-medium text-[#1A1A1A]">{t("checkoutPayment.itemsSummary")}</p>
          <ul className="mt-2 space-y-1 text-sm text-[#64748B]">
            {items.map((item) => (
              <li key={item.productId}>1x {localizeProductName(item, i18n.language, t)}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-[#94A3B8]">{t("checkoutPayment.shippingNotice")}</p>
        </div>

        {anyQuantityAboveOne && (
          <div className="mt-4 rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-sm text-[#991B1B]" role="alert" data-testid="quantity-unavailable">
            <p className="font-medium">{t("checkoutPayment.quantityUnavailableTitle")}</p>
            <p className="mt-1">{t("checkoutPayment.quantityUnavailableBody")}</p>
            <Link to="/carrinho" className="mt-2 inline-block font-medium underline">
              {t("checkoutPayment.backToCart")}
            </Link>
          </div>
        )}

        {!anyQuantityAboveOne && (
          <form onSubmit={handleSubmit} className="mt-6 space-y-5 rounded-lg border border-[#E2E8F0] bg-white p-4" noValidate>
            <div>
              <p className="text-sm font-semibold text-[#1A1A1A]">{t("checkoutPayment.buyerSectionTitle")}</p>
              <div className="mt-3 space-y-3">
                <div>
                  <label htmlFor="checkout-name" className="block text-sm font-medium">
                    {t("checkoutPayment.nameLabel")}
                  </label>
                  <input
                    id="checkout-name"
                    required
                    value={form.name}
                    onChange={(e) => set("name", e.target.value)}
                    aria-invalid={Boolean(errors.name)}
                    className={inputClass(errors.name)}
                  />
                  {errors.name && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.requiredError")}</p>}
                </div>
                <div>
                  <label htmlFor="checkout-phone" className="block text-sm font-medium">
                    {t("checkoutPayment.phoneLabel")}
                  </label>
                  <input
                    id="checkout-phone"
                    required
                    type="tel"
                    inputMode="tel"
                    placeholder={t("checkoutPayment.phonePlaceholder")}
                    value={form.phone}
                    onChange={(e) => set("phone", maskBrazilianPhone(e.target.value))}
                    aria-invalid={Boolean(errors.phone)}
                    className={inputClass(errors.phone)}
                  />
                  {errors.phone && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.phoneError")}</p>}
                </div>
                <div>
                  <label htmlFor="checkout-email" className="block text-sm font-medium">
                    {t("checkoutPayment.emailLabel")}
                  </label>
                  <input
                    id="checkout-email"
                    required
                    type="email"
                    value={form.email}
                    onChange={(e) => set("email", e.target.value)}
                    aria-invalid={Boolean(errors.email)}
                    className={inputClass(errors.email)}
                  />
                  {errors.email && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.emailError")}</p>}
                </div>
                <div>
                  <label htmlFor="checkout-document" className="block text-sm font-medium">
                    {t("checkoutPayment.documentLabel")}
                  </label>
                  <input
                    id="checkout-document"
                    required
                    inputMode="numeric"
                    value={form.document}
                    onChange={(e) => set("document", maskCpfCnpj(e.target.value))}
                    aria-invalid={Boolean(errors.document)}
                    className={inputClass(errors.document)}
                  />
                  {errors.document && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.documentError")}</p>}
                </div>
              </div>
            </div>

            <div>
              <p className="text-sm font-semibold text-[#1A1A1A]">{t("checkoutPayment.addressSectionTitle")}</p>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div className="col-span-2 sm:col-span-1">
                  <label htmlFor="checkout-postal" className="block text-sm font-medium">
                    {t("checkoutPayment.postalCodeLabel")}
                  </label>
                  <input
                    id="checkout-postal"
                    required
                    inputMode="numeric"
                    value={form.postalCode}
                    onChange={(e) => set("postalCode", maskPostalCode(e.target.value))}
                    aria-invalid={Boolean(errors.postalCode)}
                    className={inputClass(errors.postalCode)}
                  />
                  {errors.postalCode && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.postalCodeError")}</p>}
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label htmlFor="checkout-number" className="block text-sm font-medium">
                    {t("checkoutPayment.numberLabel")}
                  </label>
                  <input
                    id="checkout-number"
                    required
                    value={form.number}
                    onChange={(e) => set("number", e.target.value)}
                    aria-invalid={Boolean(errors.number)}
                    className={inputClass(errors.number)}
                  />
                  {errors.number && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.requiredError")}</p>}
                </div>
                <div className="col-span-2">
                  <label htmlFor="checkout-street" className="block text-sm font-medium">
                    {t("checkoutPayment.streetLabel")}
                  </label>
                  <input
                    id="checkout-street"
                    required
                    value={form.street}
                    onChange={(e) => set("street", e.target.value)}
                    aria-invalid={Boolean(errors.street)}
                    className={inputClass(errors.street)}
                  />
                  {errors.street && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.requiredError")}</p>}
                </div>
                <div className="col-span-2">
                  <label htmlFor="checkout-complement" className="block text-sm font-medium">
                    {t("checkoutPayment.complementLabel")}
                  </label>
                  <input
                    id="checkout-complement"
                    value={form.complement}
                    onChange={(e) => set("complement", e.target.value)}
                    className={inputClass()}
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label htmlFor="checkout-neighborhood" className="block text-sm font-medium">
                    {t("checkoutPayment.neighborhoodLabel")}
                  </label>
                  <input
                    id="checkout-neighborhood"
                    required
                    value={form.neighborhood}
                    onChange={(e) => set("neighborhood", e.target.value)}
                    aria-invalid={Boolean(errors.neighborhood)}
                    className={inputClass(errors.neighborhood)}
                  />
                  {errors.neighborhood && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.requiredError")}</p>}
                </div>
                <div className="col-span-1">
                  <label htmlFor="checkout-city" className="block text-sm font-medium">
                    {t("checkoutPayment.cityLabel")}
                  </label>
                  <input
                    id="checkout-city"
                    required
                    value={form.city}
                    onChange={(e) => set("city", e.target.value)}
                    aria-invalid={Boolean(errors.city)}
                    className={inputClass(errors.city)}
                  />
                  {errors.city && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.requiredError")}</p>}
                </div>
                <div className="col-span-1">
                  <label htmlFor="checkout-state" className="block text-sm font-medium">
                    {t("checkoutPayment.stateLabel")}
                  </label>
                  <select
                    id="checkout-state"
                    required
                    value={form.state}
                    onChange={(e) => set("state", e.target.value)}
                    aria-invalid={Boolean(errors.state)}
                    className={inputClass(errors.state)}
                  >
                    <option value="">{t("checkoutPayment.stateSelectPlaceholder")}</option>
                    {BRAZIL_UFS.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf}
                      </option>
                    ))}
                  </select>
                  {errors.state && <p className="mt-1 text-sm text-[#DC2626]">{t("checkoutPayment.requiredError")}</p>}
                </div>
              </div>
            </div>

            <div>
              <p className="text-sm font-semibold text-[#1A1A1A]">{t("checkoutPayment.insuranceSectionTitle")}</p>
              <label className="mt-2 flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.insuranceIncluded}
                  onChange={(e) => set("insuranceIncluded", e.target.checked)}
                  className="mt-0.5"
                />
                <span>{t("checkoutPayment.insuranceLabel")}</span>
              </label>
              {!form.insuranceIncluded && (
                <div className="mt-2 rounded-lg border border-[#F59E0B] bg-[#FFFBEB] p-3 text-sm text-[#B45309]">
                  <p>{t("checkoutPayment.insuranceDeclineAck")}</p>
                  <label className="mt-2 flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={form.insuranceAcknowledgedDecline}
                      onChange={(e) => set("insuranceAcknowledgedDecline", e.target.checked)}
                      aria-invalid={Boolean(errors.insuranceAcknowledgedDecline)}
                      className="mt-0.5"
                    />
                    <span>{t("checkoutPayment.insuranceDeclineError")}</span>
                  </label>
                </div>
              )}
            </div>

            <div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.termsAccepted}
                  onChange={(e) => set("termsAccepted", e.target.checked)}
                  aria-invalid={Boolean(errors.termsAccepted)}
                  aria-describedby={!form.termsAccepted ? "terms-required-hint" : undefined}
                  className="mt-0.5"
                />
                <span>
                  {t("checkoutPayment.termsLabelPrefix")}
                  <a href="/termos-de-venda" target="_blank" rel="noopener noreferrer" className="font-medium text-[#C78F50] underline underline-offset-2">
                    {t("checkoutPayment.termsLinkSaleTerms")}
                  </a>
                  {t("checkoutPayment.termsLabelMiddle1")}
                  <a href="/privacidade" target="_blank" rel="noopener noreferrer" className="font-medium text-[#C78F50] underline underline-offset-2">
                    {t("checkoutPayment.termsLinkPrivacy")}
                  </a>
                  {t("checkoutPayment.termsLabelMiddle2")}
                  <a href="/troca-e-devolucao" target="_blank" rel="noopener noreferrer" className="font-medium text-[#C78F50] underline underline-offset-2">
                    {t("checkoutPayment.termsLinkExchangePolicy")}
                  </a>
                  {t("checkoutPayment.termsLabelSuffix")}
                </span>
              </label>
              {!form.termsAccepted && (
                <p id="terms-required-hint" className="mt-1 text-sm text-[#DC2626]">
                  {t("checkoutPayment.termsRequiredHint")}
                </p>
              )}
            </div>

            {submitError && (
              <div className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-sm text-[#991B1B]" role="alert" data-testid="submit-error">
                <p>{submitError}</p>
                {WHATSAPP_HREF && (
                  <a href={WHATSAPP_HREF} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block font-medium underline">
                    {t("checkoutPayment.talkOnWhatsapp")}
                  </a>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !form.termsAccepted}
              className="w-full rounded-lg bg-[#C78F50] px-4 py-3 font-semibold text-[#010B1A] transition hover:bg-[#B37D3F] disabled:opacity-50"
            >
              {submitting ? t("checkoutPayment.submitting") : t("checkoutPayment.submit")}
            </button>
          </form>
        )}
      </div>
      <WhatsAppFloatingButton whatsappHref={WHATSAPP_HREF} />
    </div>
  );
}
