import fs from "fs";
import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { Prisma } from "@prisma/client";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { HttpError } from "../middleware/errorHandler";
import { prisma } from "../lib/prisma";
import {
  mlConfirmFieldsSchema,
  mlGenerateSchema,
  mlMarkExportedSchema,
  mlPendenciesSchema,
  mlPreviewSchema,
  mlSuggestSchema,
} from "../schemas/mercadolivre.schema";
import { proposeMlFieldsBulk, saveMlFieldsBulk } from "../lib/mercadolivre/mlFieldSuggestion";
import { computeMlPendencies, type MlPendencyProductInput } from "../lib/mercadolivre/pendencies";
import {
  getCurrentMlTemplate,
  getCurrentMlTemplateStatus,
  getMlTemplateBuffer,
  markMlTemplateUsed,
  ML_TEMPLATE_MAX_UPLOAD_BYTES,
  uploadMlTemplate,
} from "../lib/mercadolivre/mlTemplate";
import { generateMlWorkbook } from "../lib/mercadolivre/xlsxGenerator";
import { getMlGenerationBatch, storeMlGenerationBatch } from "../lib/mercadolivre/mlGenerationBatch";
import type { MlRowProductInput } from "../lib/mercadolivre/rowMapping";

export const mlExportRouter = Router();

mlExportRouter.use(requireAuth);

// Seleção completa usada tanto nas pendências quanto na geração — um único
// select evita repetir a lista de campos em dois lugares.
const ML_PRODUCT_SELECT = {
  id: true,
  name: true,
  description: true,
  sku: true,
  price: true,
  color: true,
  gemstoneName: true,
  shape: true,
  cutTreatment: true,
  weightGrams: true,
  realHeightCm: true,
  realLengthCm: true,
  realWidthCm: true,
  category: { select: { name: true } },
  images: { orderBy: { position: "asc" as const }, take: 1, select: { url: true } },
} as const;

type MlProductRow = Prisma.ProductGetPayload<{ select: typeof ML_PRODUCT_SELECT }>;

function toRowInput(product: MlProductRow): MlRowProductInput {
  return product;
}

function toPendencyInput(product: MlProductRow): MlPendencyProductInput {
  return product;
}

// --- Modelo (planilha baixada do ML) ---------------------------------

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: ML_TEMPLATE_MAX_UPLOAD_BYTES, files: 1 } });

function receiveTemplateFile(req: Request, res: Response, next: NextFunction) {
  upload.single("file")(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      return next(new HttpError(413, "Arquivo muito grande para ser o modelo do Mercado Livre."));
    }
    next(err);
  });
}

mlExportRouter.post(
  "/template",
  receiveTemplateFile,
  asyncHandler(async (req, res) => {
    if (!req.file) throw new HttpError(400, "Arquivo do modelo ausente");
    const status = await uploadMlTemplate(req.file.buffer);
    res.status(201).json(status);
  })
);

mlExportRouter.get(
  "/template",
  asyncHandler(async (_req, res) => {
    const status = await getCurrentMlTemplateStatus();
    res.json({ template: status });
  })
);

// --- Sugestão/confirmação dos campos (color/gemstoneName/shape/cutTreatment) ---

mlExportRouter.post(
  "/suggestions",
  asyncHandler(async (req, res) => {
    const { productIds } = mlSuggestSchema.parse(req.body);
    const suggestions = await proposeMlFieldsBulk(productIds);
    res.json({ suggestions });
  })
);

mlExportRouter.patch(
  "/fields",
  asyncHandler(async (req, res) => {
    const { items } = mlConfirmFieldsSchema.parse(req.body);
    const updated = await saveMlFieldsBulk(items);
    res.json({ updated });
  })
);

// --- Pendências (pré-visualização, ANTES de gerar) ---------------------

mlExportRouter.post(
  "/pendencies",
  asyncHandler(async (req, res) => {
    const { productIds, overrides } = mlPendenciesSchema.parse(req.body);
    const products = await prisma.product.findMany({ where: { id: { in: productIds } }, select: ML_PRODUCT_SELECT });

    const overridesByProductId = Object.fromEntries(
      Object.entries(overrides).map(([id, o]) => [id, { title: o.title, description: o.description }])
    );
    const pendencies = computeMlPendencies(products.map(toPendencyInput), overridesByProductId);
    res.json({ pendencies });
  })
);

// --- Pré-visualização (miniatura, campos atuais, pendências) — uma única
// chamada para a grade da tela do admin montar tudo que precisa por peça.

mlExportRouter.post(
  "/preview",
  asyncHandler(async (req, res) => {
    const { productIds, overrides } = mlPreviewSchema.parse(req.body);
    const products = await prisma.product.findMany({ where: { id: { in: productIds } }, select: ML_PRODUCT_SELECT });

    const overridesByProductId = Object.fromEntries(
      Object.entries(overrides).map(([id, o]) => [id, { title: o.title, description: o.description }])
    );
    const pendencies = computeMlPendencies(products.map(toPendencyInput), overridesByProductId);
    const pendencyByProductId = new Map(pendencies.map((p) => [p.productId, p]));

    const items = products.map((product) => ({
      productId: product.id,
      name: product.name,
      thumbnailUrl: product.images[0]?.url ?? null,
      price: product.price !== null ? product.price.toString() : null,
      color: product.color,
      gemstoneName: product.gemstoneName,
      shape: product.shape,
      cutTreatment: product.cutTreatment,
      blocking: pendencyByProductId.get(product.id)?.blocking ?? false,
      reasons: pendencyByProductId.get(product.id)?.reasons ?? [],
    }));

    res.json({ items });
  })
);

// --- Gerar o .xlsx (só entram peças sem pendência bloqueante) -----------

mlExportRouter.post(
  "/generate",
  asyncHandler(async (req, res) => {
    const { productIds, listingType, force, overrides } = mlGenerateSchema.parse(req.body);

    const template = await getCurrentMlTemplate();
    if (!template) {
      throw new HttpError(400, "Nenhum modelo do Mercado Livre foi enviado ainda — suba o modelo baixado da ML antes de gerar.");
    }

    const products = await prisma.product.findMany({ where: { id: { in: productIds } }, select: ML_PRODUCT_SELECT });
    const foundIds = new Set(products.map((p) => p.id));

    const overridesByProductId = Object.fromEntries(
      Object.entries(overrides).map(([id, o]) => [id, { title: o.title, description: o.description }])
    );
    const pendencies = computeMlPendencies(products.map(toPendencyInput), overridesByProductId);
    const pendencyByProductId = new Map(pendencies.map((p) => [p.productId, p]));

    const included = products.filter((p) => !pendencyByProductId.get(p.id)?.blocking);
    const skipped = [
      // Peças pedidas que nem existem mais no banco — tratadas como puladas
      // (motivo explícito), nunca como erro que derruba o lote inteiro.
      ...productIds.filter((id) => !foundIds.has(id)).map((id) => ({ productId: id, reasons: [{ code: "nao_encontrada" as const, message: "Peça não encontrada" }] })),
      ...pendencies.filter((p) => p.blocking).map((p) => ({ productId: p.productId, reasons: p.reasons })),
    ];

    const templateBuffer = await getMlTemplateBuffer(template.r2Key);
    const buffer = await generateMlWorkbook({
      templateBuffer,
      templateUsedAt: template.usedAt,
      force,
      items: included.map((p) => ({ product: toRowInput(p), overrides: overridesByProductId[p.id] })),
      listingType,
    });

    await markMlTemplateUsed(template.id);
    const includedProductIds = included.map((p) => p.id);
    const batchId = await storeMlGenerationBatch(buffer, includedProductIds);

    res.json({ batchId, includedProductIds, skipped });
  })
);

function saoPauloDateStamp(date: Date): string {
  const parts = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).formatToParts(
    date
  );
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

mlExportRouter.get(
  "/generate/:batchId/download",
  asyncHandler(async (req, res) => {
    const batch = getMlGenerationBatch(req.params.batchId);
    if (!batch) throw new HttpError(404, "Geração não encontrada (pode ter expirado — somem 30 min depois de prontas)");

    const filename = `mercadolivre-cinzel-${saoPauloDateStamp(new Date())}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    fs.createReadStream(batch.filePath).pipe(res);
  })
);

// --- Alerta de "pausar anúncio no ML" (peças exportadas e vendidas no site) ---

mlExportRouter.get(
  "/pause-alerts",
  asyncHandler(async (_req, res) => {
    const items = await prisma.product.findMany({
      where: { mlPauseAlertAt: { not: null } },
      select: { id: true, name: true, sku: true, mlExportedAt: true, mlPauseAlertAt: true },
      orderBy: { mlPauseAlertAt: "asc" },
    });
    res.json({ items });
  })
);

// --- "Já subi no ML": marca mlExportedAt nas peças do lote gerado -------

mlExportRouter.post(
  "/mark-exported",
  asyncHandler(async (req, res) => {
    const { productIds } = mlMarkExportedSchema.parse(req.body);
    const result = await prisma.product.updateMany({ where: { id: { in: productIds } }, data: { mlExportedAt: new Date() } });
    res.json({ updated: result.count });
  })
);
