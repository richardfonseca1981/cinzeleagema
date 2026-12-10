import { prisma } from "../prisma";
import { HttpError } from "../../middleware/errorHandler";
import { generateMlFieldSuggestion, isAnthropicConfigured } from "../claude";
import { isMlColorOption } from "./colorList";

export interface MlFieldSuggestion {
  color: string | null;
  gemstoneName: string | null;
  shape: string | null;
  cutTreatment: "Lapidado" | "Em bruto" | null;
}

function isCutTreatment(value: string | undefined): value is "Lapidado" | "Em bruto" {
  return value === "Lapidado" || value === "Em bruto";
}

// Passo 1 (bulk): propõe os 4 campos a partir de nome/descrição/categoria —
// SÓ TEXTO, nunca fotos (ver claude.ts) — não grava nada. Uma peça sem
// sugestão possível (IA indisponível/erro) devolve todos os campos null em
// vez de derrubar o lote inteiro — o admin preenche essa à mão.
export async function proposeMlFieldsBulk(productIds: string[]): Promise<Record<string, MlFieldSuggestion>> {
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    include: { category: true, subcategory: true },
  });
  if (products.length === 0) throw new HttpError(404, "Nenhuma das peças informadas foi encontrada");

  const configured = isAnthropicConfigured();
  const result: Record<string, MlFieldSuggestion> = {};

  for (const product of products) {
    if (!configured) {
      result[product.id] = { color: null, gemstoneName: null, shape: null, cutTreatment: null };
      continue;
    }
    try {
      const raw = await generateMlFieldSuggestion({
        name: product.name,
        description: product.description,
        category: product.category?.name ?? null,
        subcategory: product.subcategory?.name ?? null,
      });
      result[product.id] = {
        color: isMlColorOption(raw.color) ? raw.color : null,
        gemstoneName: raw.gemstoneName?.trim() || null,
        shape: raw.shape?.trim() || null,
        cutTreatment: isCutTreatment(raw.cutTreatment) ? raw.cutTreatment : null,
      };
    } catch {
      // Falha pontual (rede/resposta inesperada) NUNCA derruba o lote —
      // mesmo princípio de translateProductText (devolve "sem sugestão"
      // em vez de propagar erro), diferente de productIdentification (que
      // lança) porque aqui é sempre uma chamada em lote, não de 1 peça só.
      result[product.id] = { color: null, gemstoneName: null, shape: null, cutTreatment: null };
    }
  }

  return result;
}

export interface MlFieldConfirmItem {
  productId: string;
  color: string | null;
  gemstoneName: string | null;
  shape: string | null;
  cutTreatment: "Lapidado" | "Em bruto" | null;
}

// Passo 2 (bulk): grava os campos revisados/confirmados pelo admin na peça —
// mesmo valor passa a ser reaproveitado em exportações futuras (sem precisar
// sugerir/confirmar de novo), a menos que a peça mude.
export async function saveMlFieldsBulk(items: MlFieldConfirmItem[]): Promise<number> {
  const result = await prisma.$transaction(
    items.map((item) =>
      prisma.product.update({
        where: { id: item.productId },
        data: { color: item.color, gemstoneName: item.gemstoneName, shape: item.shape, cutTreatment: item.cutTreatment },
      })
    )
  );
  return result.length;
}
