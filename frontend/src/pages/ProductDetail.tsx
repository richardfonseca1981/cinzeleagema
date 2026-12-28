import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api, ApiError } from "../lib/api";
import type { Product } from "../types";
import { PublicHeader } from "../components/landing/PublicHeader";
import { WhatsAppFloatingButton } from "../components/landing/WhatsAppFloatingButton";
import { Seo, SITE_URL } from "../components/Seo";
import { formatPrice, formatWeightSize, localizeCategoryName, localizeProductName, localizeText } from "../lib/format";
import { WHATSAPP_HREF, buildPriceInquiryHref } from "../lib/whatsapp";
import { useCart } from "../lib/cart";
import { useExchangeRate } from "../lib/exchangeRate";
import { useToast } from "../components/Toast";
import { ProductGallery } from "../components/ProductGallery";
import { galleryItemsFromImages } from "../lib/gallery";
import { buildBreadcrumbJsonLd, buildProductJsonLd, buildProductJsonLdDescription } from "../lib/jsonLd";
import { trackEvent } from "../lib/analytics";
import { resolveEducationalBlocks } from "../lib/educationalContent";

export function ProductDetail() {
  const { t, i18n } = useTranslation();
  const { slugComId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { addItem } = useCart();
  const { showToast } = useToast();
  const exchangeRate = useExchangeRate();
  const [product, setProduct] = useState<Product | null>(null);
  const [canonicalSlug, setCanonicalSlug] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const weightSize = product ? formatWeightSize(product.weightGrams, product.sizeCm, i18n.language) : null;
  const displayName = product ? localizeProductName(product, i18n.language, t) : "";
  const displayDescription = product
    ? localizeText(product.description ?? "", product.descriptionEn, i18n.language)
    : "";
  // Conteúdo educativo fixo (feat/conteudo-mineral-tipo-peca) — NUNCA deriva
  // de dado cadastrado (description/identification), só do NOME da peça (ver
  // lib/educationalContent.ts). Mostrado ABAIXO da descrição existente, que
  // continua igual (sem filtro, sem esconder aviso legal/"Curadoria
  // Exclusiva" — essa decisão fica fora deste PR).
  const educational = product ? resolveEducationalBlocks(product.name) : { pieceType: null, minerals: [] };
  // Preço null = "Consulte o valor" — nunca entra em carrinho/total.
  const price = product?.price ?? null;
  const priceInquiryHref = price === null ? buildPriceInquiryHref(t("priceInquiry.message", { name: displayName })) : null;

  // Busca SEMPRE pelo sufixo do id (ver api.getProductBySlug) — atende tanto
  // o slug novo quanto a URL antiga (cuid puro). Quando o parâmetro da URL
  // não bate com o canonicalSlug devolvido (peça renomeada depois do link
  // ser compartilhado, ou link antigo por id), redireciona em vez de
  // renderizar: evita indexar/mostrar duas URLs para a mesma peça.
  useEffect(() => {
    if (!slugComId) return;
    setLoading(true);
    setNotFound(false);
    api
      .getProductBySlug(slugComId)
      .then(({ product, canonicalSlug, available }) => {
        if (slugComId.toLowerCase() !== canonicalSlug) {
          // Preserva a query string (ex.: utm_* de um link compartilhado,
          // ver lib/utm.ts) — sem isso, o redirect pro slug canônico apagava
          // a atribuição de campanha antes do primeiro page_view correto.
          navigate(`/catalogo/${canonicalSlug}${location.search}`, { replace: true });
          return;
        }
        setProduct(product);
        setCanonicalSlug(canonicalSlug);
        setAvailable(available);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) setNotFound(true);
      })
      .finally(() => setLoading(false));
  }, [slugComId, location.search, navigate]);

  // view_item uma vez por peça carregada — nunca dado pessoal, só o que já é
  // público na própria página (ver CONTEXT.md "SEO — Rodada 3: eventos").
  useEffect(() => {
    if (!product) return;
    trackEvent("view_item", {
      item_id: product.sku ?? product.id,
      item_name: product.name,
      item_category: product.category?.name ?? null,
      ...(product.price !== null ? { price: Number(product.price), currency: "BRL" } : {}),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id]);

  function handleAdd() {
    if (!product || price === null) return;
    addItem(
      {
        productId: product.id,
        name: product.name,
        nameEn: product.nameEn,
        sku: product.sku,
        unitPrice: Number(price),
        imageUrl: galleryItemsFromImages(product.images)[0]?.url ?? null,
        weightGrams: Number(product.weightGrams),
        sizeCm: Number(product.sizeCm),
      },
      quantity
    );
    trackEvent("add_to_cart", {
      item_id: product.sku ?? product.id,
      item_name: product.name,
      price: Number(price),
      currency: "BRL",
      quantity,
    });
    showToast("success", t("productCard.addedToast"));
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#1A1A1A]">
      {product && canonicalSlug && (
        <Seo
          title={`${displayName} — ${t("seo.product.titleSuffix")}`}
          description={
            weightSize
              ? t("seo.product.descriptionWithMeasurements", { name: displayName, weightSize })
              : t("seo.product.description", { name: displayName })
          }
          path={`/catalogo/${canonicalSlug}`}
          noindex={!available}
          jsonLd={[
            buildBreadcrumbJsonLd([
              { name: t("seo.breadcrumb.home"), url: SITE_URL },
              { name: t("seo.breadcrumb.catalog"), url: `${SITE_URL}/catalogo` },
              { name: displayName, url: `${SITE_URL}/catalogo/${canonicalSlug}` },
            ]),
            // Peça indisponível ou sem preço real ("Consulte o valor"): sem
            // Product JSON-LD, mesma decisão de routes/preview.routes.ts no
            // backend (nunca inventa nem omite um Offer que o schema exige).
            ...(available && price !== null
              ? [
                  buildProductJsonLd({
                    name: displayName,
                    description: buildProductJsonLdDescription({
                      name: displayName,
                      categoryName: product.category ? localizeCategoryName(t, product.category.name) : null,
                      weightSize,
                    }),
                    sku: product.sku,
                    price: Number(price),
                    productImageUrl: galleryItemsFromImages(product.images)[0]?.url ?? `${SITE_URL}/og-default.jpg`,
                    canonicalUrl: `${SITE_URL}/catalogo/${canonicalSlug}`,
                  }),
                ]
              : []),
          ]}
        />
      )}
      <PublicHeader />
      <div className="mx-auto max-w-4xl px-4 py-8">
        <Link to="/catalogo" className="text-sm font-medium text-[#5F84BA] hover:underline">
          {t("productDetail.back")}
        </Link>

        {loading && <p className="mt-6 text-[#64748B]">{t("productDetail.loading")}</p>}
        {notFound && <p className="mt-6 text-[#64748B]">{t("productDetail.notFound")}</p>}

        {product && (
          <div className="mt-6 grid gap-8 sm:grid-cols-2">
            <ProductGallery items={galleryItemsFromImages(product.images)} name={displayName} />

            <div>
              {(product.category || product.subcategory) && (
                <p className="text-sm font-medium uppercase tracking-wide text-[#94A3B8]">
                  {[
                    product.category && localizeCategoryName(t, product.category.name),
                    product.subcategory && localizeCategoryName(t, product.subcategory.name),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              <h1 className="mt-1 text-2xl font-bold">{displayName}</h1>
              {displayDescription && <p className="mt-4 text-[#1A1A1A]">{displayDescription}</p>}

              {(educational.pieceType || educational.minerals.length > 0) && (
                <div className="mt-6 space-y-4 border-t border-[#E2E8F0] pt-4">
                  {educational.pieceType && (
                    <section data-testid="about-piece-type">
                      <h2 className="text-base font-semibold text-[#1A1A1A]">{t("productDetail.aboutPieceTypeTitle")}</h2>
                      <p className="mt-2 text-sm text-[#64748B]">
                        {localizeText(educational.pieceType.pt, educational.pieceType.en, i18n.language)}
                      </p>
                    </section>
                  )}
                  {educational.minerals.length > 0 && (
                    <section data-testid="about-minerals">
                      <h2 className="text-base font-semibold text-[#1A1A1A]">
                        {educational.minerals.length > 1
                          ? t("productDetail.aboutMineralsTitle")
                          : t("productDetail.aboutMineralTitle")}
                      </h2>
                      {educational.minerals.map((mineral) => (
                        <p key={mineral.key} className="mt-2 text-sm text-[#64748B]">
                          {localizeText(mineral.pt, mineral.en, i18n.language)}
                        </p>
                      ))}
                    </section>
                  )}
                </div>
              )}

              {weightSize && <p className="mt-4 text-sm text-[#64748B]">{weightSize}</p>}
              <p className="mt-2 text-2xl font-bold text-[#C78F50]">
                {price !== null ? formatPrice(price, i18n.language, exchangeRate) : t("productCard.priceOnRequest")}
              </p>

              {!available ? (
                // Peça vendida/indisponível (ver available: isEligibleForSitemap
                // no backend) — nunca oferece compra nem "consultar preço" pelo
                // WhatsApp, mesmo com link direto pra página (fix/peca-vendida-
                // apos-pagamento).
                <p
                  data-testid="product-sold"
                  className="mt-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-sm font-semibold text-[#64748B]"
                >
                  {t("productDetail.sold")}
                </p>
              ) : price !== null ? (
                <>
                  <div className="mt-6 flex items-center gap-3">
                    <label htmlFor="quantity" className="text-sm font-medium text-[#1A1A1A]">
                      {t("productDetail.quantity")}
                    </label>
                    <input
                      id="quantity"
                      type="number"
                      min={1}
                      value={quantity}
                      onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))}
                      className="w-20 rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none transition focus:border-[#C78F50] focus:ring-2 focus:ring-[#C78F50]/20"
                    />
                  </div>

                  <button
                    onClick={handleAdd}
                    className="mt-4 w-full rounded-lg bg-[#C78F50] px-4 py-3 font-semibold text-[#010B1A] transition hover:bg-[#B37D3F] sm:w-auto"
                  >
                    {t("productCard.addToOrder")}
                  </button>
                </>
              ) : (
                priceInquiryHref && (
                  <a
                    href={priceInquiryHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackEvent("whatsapp_click", { origin: "price_inquiry", page: location.pathname })}
                    className="mt-4 inline-block w-full rounded-lg border border-[#C78F50] px-4 py-3 text-center font-semibold text-[#C78F50] transition hover:bg-[#C78F50]/10 sm:w-auto"
                  >
                    {t("productCard.askPrice")}
                  </a>
                )
              )}
            </div>
          </div>
        )}
      </div>
      <WhatsAppFloatingButton whatsappHref={WHATSAPP_HREF} />
    </div>
  );
}
