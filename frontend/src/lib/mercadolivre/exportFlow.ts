import type { MlCutTreatment, MlFieldSuggestion, MlPreviewItem } from "../../types";

export interface MlFieldsState {
  color: string | null;
  gemstoneName: string | null;
  shape: string | null;
  cutTreatment: MlCutTreatment | null;
}

// Ids sem pendência bloqueante — usado tanto pelo atalho "Selecionar todas
// as prontas" (contra a lista de peças ativas) quanto para decidir o que
// mostrar como "pronta" na grade da pré-visualização.
export function pickReadyProductIds(items: MlPreviewItem[]): string[] {
  return items.filter((item) => !item.blocking).map((item) => item.productId);
}

// Estado inicial da grade de confirmação: os valores JÁ gravados na peça
// (podem já existir de uma exportação anterior) — nunca null "por padrão"
// quando a peça já tem o campo preenchido.
export function fieldsStateFromPreview(items: MlPreviewItem[]): Record<string, MlFieldsState> {
  const result: Record<string, MlFieldsState> = {};
  for (const item of items) {
    result[item.productId] = {
      color: item.color,
      gemstoneName: item.gemstoneName,
      shape: item.shape,
      cutTreatment: item.cutTreatment,
    };
  }
  return result;
}

// Mescla sugestões da IA no estado atual da grade SEM sobrescrever um campo
// que o admin já tinha (confirmado antes, ou editado à mão agora) — só
// preenche o que estava vazio. Devolve um objeto NOVO (nunca muta `current`).
export function mergeSuggestionsIntoFields(
  current: Record<string, MlFieldsState>,
  suggestions: Record<string, MlFieldSuggestion>
): Record<string, MlFieldsState> {
  const next: Record<string, MlFieldsState> = { ...current };
  for (const [productId, suggestion] of Object.entries(suggestions)) {
    const existing = next[productId] ?? { color: null, gemstoneName: null, shape: null, cutTreatment: null };
    next[productId] = {
      color: existing.color ?? suggestion.color,
      gemstoneName: existing.gemstoneName ?? suggestion.gemstoneName,
      shape: existing.shape ?? suggestion.shape,
      cutTreatment: existing.cutTreatment ?? suggestion.cutTreatment,
    };
  }
  return next;
}

export function buildConfirmFieldsPayload(fields: Record<string, MlFieldsState>, productIds: string[]) {
  return productIds.map((productId) => ({
    productId,
    ...(fields[productId] ?? { color: null, gemstoneName: null, shape: null, cutTreatment: null }),
  }));
}

export function formatPendencyReasons(reasons: { message: string }[]): string {
  return reasons.map((r) => r.message).join("; ");
}
