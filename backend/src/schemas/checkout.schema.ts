import { z } from "zod";
import { isValidCpfOrCnpj } from "../lib/validators/documentValidator";

function onlyDigits(raw: string): string {
  return raw.replace(/\D/g, "");
}

// Mesma lista de UFs usada em qualquer formulário de endereço (admin não tem
// um endereço de pedido hoje — lista nova, fixa, sem fonte compartilhada).
const BRAZIL_UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG",
  "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;

// Peça única: quantidade sempre 1 (diferente de createOrderSchema, o
// checkout de pagamento nunca aceita mais de 1 unidade da mesma peça).
const checkoutItemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.literal(1),
});

const checkoutBuyerSchema = z.object({
  name: z.string().trim().min(1),
  phone: z
    .string()
    .transform(onlyDigits)
    .refine((v) => v.length === 10 || v.length === 11, "Telefone inválido — informe DDD + número"),
  email: z.string().trim().email("E-mail inválido"),
  // CPF (11) ou CNPJ (14) — dígito verificador real, não só tamanho.
  document: z
    .string()
    .transform(onlyDigits)
    .refine(isValidCpfOrCnpj, "CPF/CNPJ inválido"),
});

const checkoutAddressSchema = z.object({
  postalCode: z
    .string()
    .transform(onlyDigits)
    .refine((v) => v.length === 8, "CEP inválido — informe 8 dígitos"),
  street: z.string().trim().min(1),
  number: z.string().trim().min(1),
  complement: z.string().trim().optional().nullable(),
  neighborhood: z.string().trim().min(1),
  city: z.string().trim().min(1),
  state: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v): v is (typeof BRAZIL_UFS)[number] => (BRAZIL_UFS as readonly string[]).includes(v), "UF inválida"),
});

// Mesma regra de "seguro recusado exige ciência explícita" já aplicada no
// carrinho hoje (ver frontend/src/lib/shipping/confirmFlow.ts,
// insuranceBlocksProceeding) — aqui replicada no backend porque o checkout
// de pagamento não pode confiar só na validação do navegador.
const checkoutInsuranceSchema = z
  .object({
    included: z.boolean(),
    acknowledgedDecline: z.boolean().optional(),
  })
  .refine((v) => v.included || v.acknowledgedDecline === true, {
    message: "É necessário confirmar a recusa do seguro antes de continuar",
  });

export const checkoutSchema = z.object({
  items: z.array(checkoutItemSchema).min(1),
  buyer: checkoutBuyerSchema,
  address: checkoutAddressSchema,
  insurance: checkoutInsuranceSchema,
});

export type CheckoutInput = z.infer<typeof checkoutSchema>;
