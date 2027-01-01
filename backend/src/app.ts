import express from "express";
import cors from "cors";
import { env } from "./lib/env";
import { errorHandler } from "./middleware/errorHandler";
import { authRouter } from "./routes/auth.routes";
import { categoryRouter } from "./routes/category.routes";
import { orderRouter } from "./routes/order.routes";
import { productRouter } from "./routes/product.routes";
import { productOrderRouter } from "./routes/productOrder.routes";
import { productExportRouter } from "./routes/productExport.routes";
import { productIdentificationRouter } from "./routes/productIdentification.routes";
import { imageRouter } from "./routes/upload.routes";
import { imageTreatmentRouter } from "./routes/imageTreatment.routes";
import { imageTreatmentRawRouter } from "./routes/imageTreatmentRaw.routes";
import { adminUserRouter } from "./routes/adminUser.routes";
import { exchangeRateRouter } from "./routes/exchangeRate.routes";
import { shippingRouter } from "./routes/shipping.routes";
import { shippingAdminRouter } from "./routes/shippingAdmin.routes";
import { catalogJobRouter } from "./routes/catalogJob.routes";
import { sitemapRouter } from "./routes/sitemap.routes";
import { previewRouter } from "./routes/preview.routes";
import { feedRouter } from "./routes/feed.routes";
import { categoryAdminRouter } from "./routes/categoryAdmin.routes";
import { productBulkCategoryRouter } from "./routes/productBulkCategory.routes";
import { productCategoryExportRouter } from "./routes/productCategoryExport.routes";
import { checkoutRouter } from "./routes/checkout.routes";
import { paymentWebhookRouter } from "./routes/paymentWebhook.routes";
import { mlExportRouter } from "./routes/mlExport.routes";
import { orderAdminRouter } from "./routes/orderAdmin.routes";

export function createApp() {
  const app = express();

  // Produção roda atrás do edge proxy do Railway: sem isto, req.ip devolve o
  // IP interno do proxy para TODO tráfego (todo mundo cairia no mesmo bucket
  // dos rate limiters por IP, ver middleware/rateLimit.ts). "1" confia só no
  // hop mais próximo do Express (o próprio edge do Railway) — Express então
  // usa o ÚLTIMO IP de X-Forwarded-For antes desse hop confiável como req.ip,
  // ignorando qualquer prefixo que o cliente tenha forjado no header. Nunca
  // usar `true` (confiaria em qualquer hop, inclusive um X-Forwarded-For
  // inteiramente forjado pelo cliente) nem um número maior sem confirmar
  // quantos proxies o Railway de fato coloca na frente (ver CONTEXT.md,
  // seção "Rate limit por IP — trust proxy").
  app.set("trust proxy", 1);

  app.use(cors({ origin: env.CORS_ORIGIN }));

  // Webhook de pagamento (feat/pagamento-checkout-api): precisa do corpo
  // CRU (a assinatura é calculada sobre os bytes exatos) — por isso montado
  // AQUI, antes do express.json() global. O próprio router usa express.raw()
  // só nesta rota; nenhuma outra rota é afetada.
  app.use("/api/payments/webhook", paymentWebhookRouter);

  app.use(express.json());

  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.use("/api/auth", authRouter);
  app.use("/api/admin-users", adminUserRouter);
  app.use("/api/categories", categoryRouter);
  app.use("/api/exchange-rate", exchangeRateRouter);
  app.use("/api/sitemap.xml", sitemapRouter);
  app.use("/api/preview", previewRouter);
  app.use("/api/feeds", feedRouter);
  // Antes de /api/products: /api/admin/products/export tem prefixo próprio,
  // não colide com as rotas públicas/admin de produto em "/api/products".
  app.use("/api/admin/products", productExportRouter);
  app.use("/api/admin/products", productOrderRouter);
  app.use("/api/admin/products", productIdentificationRouter);
  app.use("/api/admin/products", productBulkCategoryRouter);
  app.use("/api/admin/products", productCategoryExportRouter);
  app.use("/api/shipping", shippingRouter);
  app.use("/api/admin/shipping", shippingAdminRouter);
  app.use("/api/admin/catalog", catalogJobRouter);
  app.use("/api/admin/mercadolivre", mlExportRouter);
  app.use("/api/admin/categories", categoryAdminRouter);
  app.use("/api/admin/orders", orderAdminRouter);
  app.use("/api/products", productRouter);
  app.use("/api/orders", orderRouter);
  app.use("/api/checkout", checkoutRouter);
  app.use("/api/products/:productId/images", imageRouter);
  app.use("/api/products/:productId/images/:imageId", imageTreatmentRouter);
  app.use("/api/images", imageTreatmentRawRouter);

  app.use(errorHandler);

  return app;
}
