import { z } from "zod";
import { ML_COLOR_OPTIONS } from "../lib/mercadolivre/colorList";
import { ML_LISTING_TYPES } from "../lib/mercadolivre/rowMapping";
import { ML_MAX_PRODUCTS } from "../lib/mercadolivre/xlsxWorkbook";

const productIdsSchema = z.array(z.string().min(1)).min(1).max(ML_MAX_PRODUCTS);

export const mlSuggestSchema = z.object({ productIds: productIdsSchema });

const mlOverrideSchema = z.object({
  title: z.string().trim().min(1).optional().nullable(),
  description: z.string().trim().optional().nullable(),
});

export const mlPendenciesSchema = z.object({
  productIds: productIdsSchema,
  overrides: z.record(z.string(), mlOverrideSchema).optional().default({}),
});

// Mesmo shape de mlPendenciesSchema — endpoint próprio (POST /preview) só
// agrega, além das pendências, os dados que a grade de pré-visualização do
// admin precisa mostrar (miniatura, nome, campos atuais), para a tela não
// precisar de uma segunda chamada por peça.
export const mlPreviewSchema = mlPendenciesSchema;

export const mlColorSchema = z.enum(ML_COLOR_OPTIONS);
export const mlCutTreatmentSchema = z.enum(["Lapidado", "Em bruto"]);

const mlFieldConfirmItemSchema = z.object({
  productId: z.string().min(1),
  color: mlColorSchema.nullable(),
  gemstoneName: z.string().trim().min(1).max(100).nullable(),
  shape: z.string().trim().min(1).max(100).nullable(),
  cutTreatment: mlCutTreatmentSchema.nullable(),
});

export const mlConfirmFieldsSchema = z.object({
  items: z.array(mlFieldConfirmItemSchema).min(1).max(ML_MAX_PRODUCTS),
});

export const mlGenerateSchema = z.object({
  productIds: productIdsSchema,
  listingType: z.enum(ML_LISTING_TYPES).default("Clássico"),
  force: z.boolean().optional().default(false),
  overrides: z.record(z.string(), mlOverrideSchema).optional().default({}),
});

export const mlMarkExportedSchema = z.object({ productIds: productIdsSchema });
