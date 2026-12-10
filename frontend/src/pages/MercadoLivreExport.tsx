import { useEffect, useState } from "react";
import { api, ApiError, downloadMlExport, uploadMlTemplate } from "../lib/api";
import { useToast } from "../components/Toast";
import { ProductPicker } from "../components/catalog/ProductPicker";
import { fetchAllActiveProducts } from "../lib/catalogProductPicker";
import { formatAdminPrice } from "../lib/adminProductFormat";
import { ML_COLOR_OPTIONS, ML_CUT_TREATMENT_OPTIONS } from "../lib/mercadolivre/colorOptions";
import { ML_BULK_MODEL_DOWNLOAD_URL, ML_BULK_UPLOAD_URL } from "../lib/mercadolivre/mlLinks";
import {
  buildConfirmFieldsPayload,
  fieldsStateFromPreview,
  formatPendencyReasons,
  mergeSuggestionsIntoFields,
  pickReadyProductIds,
  type MlFieldsState,
} from "../lib/mercadolivre/exportFlow";
import type { MlGenerateResult, MlPauseAlertItem, MlPreviewItem, MlTemplateStatus } from "../types";

const fieldClass =
  "rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#C78F50] focus:ring-2 focus:ring-[#C78F50]/20";

function StepLink({ text, href }: { text: string; href: string }) {
  if (!href) return <span>{text}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-[#C78F50] underline underline-offset-2">
      {text}
    </a>
  );
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

export function MercadoLivreExport() {
  const { showToast } = useToast();

  // Passo 1 — seleção manual (nada pré-selecionado).
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectingReady, setSelectingReady] = useState(false);

  // Passo 2 — modelo.
  const [templateStatus, setTemplateStatus] = useState<MlTemplateStatus | null>(null);
  const [templateLoading, setTemplateLoading] = useState(true);
  const [uploadingTemplate, setUploadingTemplate] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [forceTemplate, setForceTemplate] = useState(false);

  // Passo 3 — pré-visualização/pendências/confirmação em massa.
  const [previewItems, setPreviewItems] = useState<MlPreviewItem[] | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, MlFieldsState>>({});
  const [suggesting, setSuggesting] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // Passo 4 — gerar/baixar.
  const [listingType, setListingType] = useState<"Clássico" | "Premium">("Clássico");
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [generateResult, setGenerateResult] = useState<MlGenerateResult | null>(null);
  const [downloading, setDownloading] = useState(false);

  // Passo 5 — "Já subi no ML".
  const [markingExported, setMarkingExported] = useState(false);
  const [exportedConfirmed, setExportedConfirmed] = useState(false);

  // Alerta de pausar anúncio (independente dos passos acima).
  const [pauseAlerts, setPauseAlerts] = useState<MlPauseAlertItem[] | null>(null);
  const [markingSoldId, setMarkingSoldId] = useState<string | null>(null);

  useEffect(() => {
    api
      .getMlTemplateStatus()
      .then((res) => setTemplateStatus(res.template))
      .catch(() => setTemplateError("Não foi possível carregar o estado do modelo."))
      .finally(() => setTemplateLoading(false));
    api
      .getMlPauseAlerts()
      .then((res) => setPauseAlerts(res.items))
      .catch(() => setPauseAlerts([]));
  }, []);

  async function handleSelectAllReady() {
    setSelectingReady(true);
    try {
      const all = await fetchAllActiveProducts(api.listProducts);
      if (all.length === 0) {
        setSelectedIds([]);
        return;
      }
      const { items } = await api.getMlPreview(all.map((p) => p.id));
      setSelectedIds(pickReadyProductIds(items));
    } catch {
      showToast("error", "Não foi possível calcular quais peças estão prontas.");
    } finally {
      setSelectingReady(false);
    }
  }

  async function handleUploadTemplate(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingTemplate(true);
    setTemplateError(null);
    try {
      const status = await uploadMlTemplate(file);
      setTemplateStatus(status);
      setForceTemplate(false);
      showToast("success", "Modelo enviado.");
    } catch (err) {
      setTemplateError(err instanceof ApiError ? err.message : "Não foi possível enviar o modelo.");
    } finally {
      setUploadingTemplate(false);
    }
  }

  async function handlePreview() {
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const { items } = await api.getMlPreview(selectedIds);
      setPreviewItems(items);
      setFields((current) => ({ ...fieldsStateFromPreview(items), ...current }));
    } catch (err) {
      setPreviewError(err instanceof ApiError ? err.message : "Não foi possível analisar as peças selecionadas.");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleSuggest() {
    setSuggesting(true);
    try {
      const { suggestions } = await api.getMlSuggestions(selectedIds);
      setFields((current) => mergeSuggestionsIntoFields(current, suggestions));
      showToast("success", "Sugestões aplicadas — revise e confirme.");
    } catch {
      showToast("error", "Não foi possível gerar sugestões agora.");
    } finally {
      setSuggesting(false);
    }
  }

  async function handleConfirmFields() {
    setConfirming(true);
    try {
      await api.confirmMlFields(buildConfirmFieldsPayload(fields, selectedIds));
      showToast("success", "Campos confirmados.");
      await handlePreview(); // pendências podem ter mudado (ex.: cor/pedra preenchidas)
    } catch {
      showToast("error", "Não foi possível confirmar os campos.");
    } finally {
      setConfirming(false);
    }
  }

  async function handleGenerate(force: boolean) {
    setGenerating(true);
    setGenerateError(null);
    try {
      const result = await api.generateMlExport({ productIds: selectedIds, listingType, force });
      setGenerateResult(result);
      setExportedConfirmed(false);
    } catch (err) {
      setGenerateError(err instanceof ApiError ? err.message : "Não foi possível gerar a planilha.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleDownload() {
    if (!generateResult) return;
    setDownloading(true);
    try {
      const { blob, filename } = await downloadMlExport(generateResult.batchId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      showToast("error", "Não foi possível baixar a planilha.");
    } finally {
      setDownloading(false);
    }
  }

  async function handleMarkExported() {
    if (!generateResult) return;
    setMarkingExported(true);
    try {
      await api.markMlExported(generateResult.includedProductIds);
      setExportedConfirmed(true);
      showToast("success", "Peças marcadas como exportadas.");
    } catch {
      showToast("error", "Não foi possível marcar as peças como exportadas.");
    } finally {
      setMarkingExported(false);
    }
  }

  async function handleMarkSoldOnMl(productId: string) {
    setMarkingSoldId(productId);
    try {
      await api.markSoldOnMl(productId);
      setPauseAlerts((current) => (current ?? []).filter((item) => item.id !== productId));
      showToast("success", "Peça marcada como vendida no Mercado Livre.");
    } catch {
      showToast("error", "Não foi possível marcar a peça como vendida.");
    } finally {
      setMarkingSoldId(null);
    }
  }

  const isTemplateUsed = Boolean(templateStatus?.usedAt);

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-lg font-semibold text-[#1A1A1A]">Mercado Livre</h1>
        <p className="text-sm text-[#64748B]">
          Gera a planilha do "Anunciar em massa" do Mercado Livre com as peças escolhidas. Nada é publicado automaticamente — você baixa o
          arquivo e sobe ele mesmo no Mercado Livre.
        </p>
      </div>

      {pauseAlerts !== null && pauseAlerts.length > 0 && (
        <div role="alert" className="mb-5 rounded-lg border border-[#F59E0B] bg-[#FFFBEB] p-4" data-testid="pause-alerts">
          <p className="mb-2 text-sm font-semibold text-[#B45309]">
            Pausar anúncio no Mercado Livre ({pauseAlerts.length}) — vendida{pauseAlerts.length === 1 ? "" : "s"} no site depois de exportada
            {pauseAlerts.length === 1 ? "" : "s"}
          </p>
          <ul className="space-y-2">
            {pauseAlerts.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 text-sm text-[#92400E]">
                <span>
                  {item.name ?? "(sem nome)"} {item.sku ? `· ${item.sku}` : ""} — alerta em {formatDateTime(item.mlPauseAlertAt)}
                </span>
                <button
                  type="button"
                  onClick={() => handleMarkSoldOnMl(item.id)}
                  disabled={markingSoldId === item.id}
                  className="shrink-0 rounded-lg border border-[#F59E0B] px-3 py-1 font-medium text-[#B45309] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {markingSoldId === item.id ? "Marcando..." : "Vendida no ML"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold text-[#1A1A1A]">1. Escolha as peças</h2>
        <div className="mb-2">
          <button
            type="button"
            onClick={handleSelectAllReady}
            disabled={selectingReady}
            className="rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {selectingReady ? "Calculando..." : "Selecionar todas as prontas"}
          </button>
        </div>
        <ProductPicker selectedIds={selectedIds} onChangeSelected={setSelectedIds} />
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold text-[#1A1A1A]">2. Modelo do Mercado Livre</h2>
        <div className="rounded-lg border border-[#E2E8F0] bg-white p-4">
          <p className="text-sm text-[#64748B]">
            <StepLink text="Baixe o modelo novo no Mercado Livre" href={ML_BULK_MODEL_DOWNLOAD_URL} /> e suba o arquivo aqui. O Mercado Livre
            só aceita cada modelo baixado em UM envio — se já foi usado, baixe um novo antes de gerar de novo (ou force, se tiver certeza).
          </p>

          {templateLoading && <p className="mt-2 text-sm text-[#64748B]">Carregando...</p>}

          {!templateLoading && (
            <p className="mt-2 text-sm font-medium" data-testid="template-status">
              {templateStatus ? (
                <>
                  Modelo enviado em {formatDateTime(templateStatus.uploadedAt)} —{" "}
                  <span className={isTemplateUsed ? "text-[#B45309]" : "text-[#15803D]"}>{isTemplateUsed ? "já usado" : "novo, pronto para usar"}</span>
                </>
              ) : (
                <span className="text-[#64748B]">Nenhum modelo enviado ainda.</span>
              )}
            </p>
          )}

          <label className="mt-3 inline-block cursor-pointer rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm hover:bg-[#F8FAFC]">
            {uploadingTemplate ? "Enviando..." : "Enviar modelo (.xlsx)"}
            <input type="file" accept=".xlsx" className="hidden" onChange={handleUploadTemplate} disabled={uploadingTemplate} />
          </label>

          {templateError && (
            <p role="alert" className="mt-2 text-sm text-[#B91C1C]">
              {templateError}
            </p>
          )}

          {isTemplateUsed && (
            <label className="mt-3 flex items-center gap-2 text-sm text-[#92400E]">
              <input type="checkbox" checked={forceTemplate} onChange={(e) => setForceTemplate(e.target.checked)} className="accent-[#C78F50]" />
              Forçar o uso deste modelo de novo (o Mercado Livre pode rejeitar a planilha)
            </label>
          )}
        </div>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold text-[#1A1A1A]">3. Pré-visualização</h2>
        <button
          type="button"
          onClick={handlePreview}
          disabled={selectedIds.length === 0 || previewLoading}
          className="mb-3 rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-medium text-[#010B1A] transition hover:bg-[#B37D3F] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {previewLoading ? "Analisando..." : `Analisar ${selectedIds.length} peça${selectedIds.length === 1 ? "" : "s"} selecionada${selectedIds.length === 1 ? "" : "s"}`}
        </button>

        {previewError && (
          <p role="alert" className="mb-3 text-sm text-[#B91C1C]">
            {previewError}
          </p>
        )}

        {previewItems !== null && (
          <>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm text-[#64748B]">
                {previewItems.filter((i) => !i.blocking).length} pronta{previewItems.filter((i) => !i.blocking).length === 1 ? "" : "s"} ·{" "}
                {previewItems.filter((i) => i.blocking).length} com pendência
              </p>
              <button
                type="button"
                onClick={handleSuggest}
                disabled={suggesting}
                className="rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {suggesting ? "Sugerindo..." : "Sugerir cor/pedra/forma/tratamento via IA"}
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-[#E2E8F0] bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#F8FAFC] text-xs text-[#64748B]">
                  <tr>
                    <th className="px-3 py-2">Peça</th>
                    <th className="px-3 py-2">Pendências</th>
                    <th className="px-3 py-2">Cor</th>
                    <th className="px-3 py-2">Nome da pedra</th>
                    <th className="px-3 py-2">Forma</th>
                    <th className="px-3 py-2">Tratamento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {previewItems.map((item) => {
                    const row = fields[item.productId] ?? { color: null, gemstoneName: null, shape: null, cutTreatment: null };
                    return (
                      <tr key={item.productId} className={item.blocking ? "bg-[#FEF2F2]" : undefined}>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            {item.thumbnailUrl ? (
                              <img src={item.thumbnailUrl} alt="" className="h-10 w-8 shrink-0 rounded object-cover" />
                            ) : (
                              <div className="h-10 w-8 shrink-0 rounded bg-[#E2E8F0]" />
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-medium text-[#1A1A1A]">{item.name ?? "(sem nome)"}</p>
                              <p className="text-xs text-[#64748B]">{formatAdminPrice(item.price)}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-xs text-[#991B1B]">{item.blocking ? formatPendencyReasons(item.reasons) : "—"}</td>
                        <td className="px-3 py-2">
                          <select
                            value={row.color ?? ""}
                            onChange={(e) =>
                              setFields((current) => ({ ...current, [item.productId]: { ...row, color: e.target.value || null } }))
                            }
                            className={fieldClass}
                            aria-label={`Cor de ${item.name ?? item.productId}`}
                          >
                            <option value="">—</option>
                            {ML_COLOR_OPTIONS.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            value={row.gemstoneName ?? ""}
                            onChange={(e) =>
                              setFields((current) => ({ ...current, [item.productId]: { ...row, gemstoneName: e.target.value || null } }))
                            }
                            className={fieldClass}
                            aria-label={`Nome da pedra de ${item.name ?? item.productId}`}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            value={row.shape ?? ""}
                            onChange={(e) => setFields((current) => ({ ...current, [item.productId]: { ...row, shape: e.target.value || null } }))}
                            className={fieldClass}
                            aria-label={`Forma de ${item.name ?? item.productId}`}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <select
                            value={row.cutTreatment ?? ""}
                            onChange={(e) =>
                              setFields((current) => ({
                                ...current,
                                [item.productId]: { ...row, cutTreatment: (e.target.value || null) as MlFieldsState["cutTreatment"] },
                              }))
                            }
                            className={fieldClass}
                            aria-label={`Tratamento de ${item.name ?? item.productId}`}
                          >
                            <option value="">— (sem certeza)</option>
                            {ML_CUT_TREATMENT_OPTIONS.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <button
              type="button"
              onClick={handleConfirmFields}
              disabled={confirming}
              className="mt-3 rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-medium text-[#010B1A] transition hover:bg-[#B37D3F] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {confirming ? "Confirmando..." : "Confirmar campos"}
            </button>
          </>
        )}
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold text-[#1A1A1A]">4. Gerar e baixar</h2>
        <div className="mb-3 flex items-center gap-4 text-sm text-[#1A1A1A]">
          <span>Tipo de anúncio:</span>
          <label className="flex items-center gap-1">
            <input
              type="radio"
              name="listingType"
              checked={listingType === "Clássico"}
              onChange={() => setListingType("Clássico")}
              className="accent-[#C78F50]"
            />
            Clássico
          </label>
          <label className="flex items-center gap-1">
            <input
              type="radio"
              name="listingType"
              checked={listingType === "Premium"}
              onChange={() => setListingType("Premium")}
              className="accent-[#C78F50]"
            />
            Premium
          </label>
        </div>

        <button
          type="button"
          onClick={() => handleGenerate(forceTemplate)}
          disabled={selectedIds.length === 0 || generating}
          className="rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-medium text-[#010B1A] transition hover:bg-[#B37D3F] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {generating ? "Gerando..." : "Gerar planilha"}
        </button>

        {generateError && (
          <div role="alert" className="mt-3 rounded-lg border border-[#EF4444] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
            <p>{generateError}</p>
            {generateError.includes("mesmo modelo") && (
              <button
                type="button"
                onClick={() => handleGenerate(true)}
                disabled={generating}
                className="mt-2 rounded-lg border border-[#EF4444] px-3 py-1 font-medium hover:bg-white"
              >
                Forçar mesmo assim
              </button>
            )}
          </div>
        )}

        {generateResult && (
          <div className="mt-4 rounded-lg border border-[#22C55E] bg-[#F0FDF4] p-4">
            <p className="text-sm font-medium text-[#15803D]">
              Planilha pronta: {generateResult.includedProductIds.length} peça{generateResult.includedProductIds.length === 1 ? "" : "s"}
              {generateResult.skipped.length > 0 && ` · ${generateResult.skipped.length} pulada${generateResult.skipped.length === 1 ? "" : "s"}`}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={handleDownload}
                disabled={downloading}
                className="rounded-lg bg-[#C78F50] px-4 py-2 text-sm font-medium text-[#010B1A] transition hover:bg-[#B37D3F] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {downloading ? "Baixando..." : "Baixar planilha"}
              </button>
              <button
                type="button"
                onClick={handleMarkExported}
                disabled={markingExported || exportedConfirmed}
                className="rounded-lg border border-[#22C55E] px-4 py-2 text-sm font-medium text-[#15803D] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {exportedConfirmed ? "Marcado como exportado" : markingExported ? "Marcando..." : "Já subi no ML"}
              </button>
            </div>
            <p className="mt-2 text-xs text-[#64748B]">
              <StepLink text="Suba a planilha preenchida no Mercado Livre" href={ML_BULK_UPLOAD_URL} /> e, depois de confirmar que subiu, clique em
              "Já subi no ML".
            </p>

            {generateResult.skipped.length > 0 && (
              <div className="mt-3 rounded-lg border border-[#F59E0B] bg-[#FFFBEB] p-3">
                <p className="mb-1 text-xs font-semibold text-[#B45309]">Peças puladas ({generateResult.skipped.length})</p>
                <ul className="space-y-1 text-xs text-[#92400E]">
                  {generateResult.skipped.map((s) => (
                    <li key={s.productId}>
                      {s.productId} — {formatPendencyReasons(s.reasons)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
