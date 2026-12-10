import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { MercadoLivreExport } from "./MercadoLivreExport";
import { ToastProvider } from "../components/Toast";
import type { MlGenerateResult, MlPauseAlertItem, MlPreviewItem, MlTemplateStatus, Product } from "../types";

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getCatalogOptions: vi.fn().mockResolvedValue({ categories: [] }),
      listProducts: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 100 }),
      getMlTemplateStatus: vi.fn().mockResolvedValue({ template: null }),
      getMlPauseAlerts: vi.fn().mockResolvedValue({ items: [] }),
      getMlPreview: vi.fn(),
      getMlSuggestions: vi.fn(),
      confirmMlFields: vi.fn(),
      generateMlExport: vi.fn(),
      markMlExported: vi.fn(),
      markSoldOnMl: vi.fn(),
    },
    uploadMlTemplate: vi.fn(),
    downloadMlExport: vi.fn(),
  };
});

import { api, ApiError, downloadMlExport, uploadMlTemplate } from "../lib/api";

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/admin/mercado-livre"]}>
      <ToastProvider>
        <MercadoLivreExport />
      </ToastProvider>
    </MemoryRouter>
  );
}

function makeProduct(overrides: Partial<Product> & { id: string }): Product {
  return {
    name: null,
    slug: `slug-${overrides.id}`,
    description: null,
    nameEn: null,
    descriptionEn: null,
    categoryId: null,
    subcategoryId: null,
    category: null,
    subcategory: null,
    price: null,
    sku: null,
    weightGrams: "0",
    sizeCm: "0",
    packageLengthCm: null,
    packageWidthCm: null,
    packageHeightCm: null,
    realLengthCm: null,
    realWidthCm: null,
    realHeightCm: null,
    trackStock: false,
    stockQty: null,
    images: [],
    active: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makePreviewItem(overrides: Partial<MlPreviewItem> & { productId: string }): MlPreviewItem {
  return {
    name: "Peça",
    thumbnailUrl: null,
    price: "100",
    color: null,
    gemstoneName: null,
    shape: null,
    cutTreatment: null,
    blocking: false,
    reasons: [],
    ...overrides,
  };
}

function templateStatus(overrides: Partial<MlTemplateStatus> = {}): MlTemplateStatus {
  return { id: "t1", uploadedAt: "2026-12-01T10:00:00.000Z", usedAt: null, sheetName: "Pedra Preciosa e Semipreciosa", ...overrides };
}

beforeEach(() => {
  vi.mocked(api.listProducts).mockReset().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 100 });
  vi.mocked(api.getCatalogOptions).mockReset().mockResolvedValue({ categories: [] });
  vi.mocked(api.getMlTemplateStatus).mockReset().mockResolvedValue({ template: null });
  vi.mocked(api.getMlPauseAlerts).mockReset().mockResolvedValue({ items: [] });
  vi.mocked(api.getMlPreview).mockReset();
  vi.mocked(api.getMlSuggestions).mockReset();
  vi.mocked(api.confirmMlFields).mockReset();
  vi.mocked(api.generateMlExport).mockReset();
  vi.mocked(api.markMlExported).mockReset();
  vi.mocked(api.markSoldOnMl).mockReset();
  vi.mocked(uploadMlTemplate).mockReset();
  vi.mocked(downloadMlExport).mockReset();
  vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn(() => "blob:mock-url"), revokeObjectURL: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("MercadoLivreExport — seleção (passo 1)", () => {
  it("nada vem pré-selecionado: botão de analisar começa desabilitado", async () => {
    renderPage();
    await waitFor(() => expect(screen.getByRole("button", { name: /Analisar/ })).toBeDisabled());
  });

  it("'Selecionar todas as prontas' seleciona só as peças sem pendência bloqueante", async () => {
    vi.mocked(api.listProducts).mockResolvedValue({
      items: [makeProduct({ id: "p1", name: "Pronta" }), makeProduct({ id: "p2", name: "Com pendência" })],
      total: 2,
      page: 1,
      pageSize: 100,
    });
    vi.mocked(api.getMlPreview).mockResolvedValue({
      items: [makePreviewItem({ productId: "p1", blocking: false }), makePreviewItem({ productId: "p2", blocking: true })],
    });

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Selecionar todas as prontas" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Analisar 1 peça selecionada" })).toBeInTheDocument());
    expect(api.getMlPreview).toHaveBeenCalledWith(["p1", "p2"]);
  });
});

describe("MercadoLivreExport — modelo (passo 2)", () => {
  it("sem modelo enviado: mostra 'Nenhum modelo enviado ainda'", async () => {
    renderPage();
    await screen.findByText("Nenhum modelo enviado ainda.");
  });

  it("modelo novo (usedAt null): mostra 'novo, pronto para usar', sem checkbox de forçar", async () => {
    vi.mocked(api.getMlTemplateStatus).mockResolvedValue({ template: templateStatus() });
    renderPage();
    await screen.findByText(/novo, pronto para usar/);
    expect(screen.queryByText(/Forçar o uso deste modelo/)).not.toBeInTheDocument();
  });

  it("modelo já usado: mostra 'já usado' e o checkbox de forçar aparece", async () => {
    vi.mocked(api.getMlTemplateStatus).mockResolvedValue({ template: templateStatus({ usedAt: "2026-12-02T10:00:00.000Z" }) });
    renderPage();
    await screen.findByText(/já usado/);
    expect(screen.getByText(/Forçar o uso deste modelo de novo/)).toBeInTheDocument();
  });

  it("envia um modelo novo pelo input de arquivo", async () => {
    vi.mocked(uploadMlTemplate).mockResolvedValue(templateStatus());
    renderPage();
    await screen.findByText("Nenhum modelo enviado ainda.");

    const file = new File(["conteudo"], "modelo.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const input = screen.getByLabelText(/Enviar modelo/) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(uploadMlTemplate).toHaveBeenCalledWith(file));
    await screen.findByText(/novo, pronto para usar/);
  });
});

describe("MercadoLivreExport — pré-visualização e confirmação (passo 3)", () => {
  async function selectOneProduct() {
    vi.mocked(api.listProducts).mockResolvedValue({ items: [makeProduct({ id: "p1", name: "Ametista" })], total: 1, page: 1, pageSize: 100 });
    renderPage();
    const picker = await screen.findByText("Ametista");
    fireEvent.click(within(picker.closest("li")!).getByRole("checkbox"));
  }

  it("analisa a seleção e mostra pendência com o motivo", async () => {
    vi.mocked(api.getMlPreview).mockResolvedValue({
      items: [makePreviewItem({ productId: "p1", name: "Ametista", blocking: true, reasons: [{ code: "sem_cor", message: "Sem cor definida" }] })],
    });
    await selectOneProduct();

    fireEvent.click(screen.getByRole("button", { name: /Analisar/ }));

    await screen.findByText("Sem cor definida");
    expect(screen.getByText(/0 pronta/)).toBeInTheDocument();
    expect(screen.getByText(/1 com pendência/)).toBeInTheDocument();
  });

  it("sugere via IA: preenche os campos vazios da grade", async () => {
    vi.mocked(api.getMlPreview).mockResolvedValue({ items: [makePreviewItem({ productId: "p1", name: "Ametista" })] });
    vi.mocked(api.getMlSuggestions).mockResolvedValue({
      suggestions: { p1: { color: "Violeta", gemstoneName: "Ametista", shape: "Ponta bruta", cutTreatment: "Em bruto" } },
    });
    await selectOneProduct();
    fireEvent.click(screen.getByRole("button", { name: /Analisar/ }));
    await screen.findByText(/1 pronta/);

    fireEvent.click(screen.getByRole("button", { name: /Sugerir cor/ }));

    await waitFor(() => expect((screen.getByLabelText("Cor de Ametista") as HTMLSelectElement).value).toBe("Violeta"));
    expect((screen.getByLabelText("Nome da pedra de Ametista") as HTMLInputElement).value).toBe("Ametista");
    expect((screen.getByLabelText("Tratamento de Ametista") as HTMLSelectElement).value).toBe("Em bruto");
  });

  it("confirma os campos em massa e reanalisa as pendências", async () => {
    vi.mocked(api.getMlPreview)
      .mockResolvedValueOnce({
        items: [makePreviewItem({ productId: "p1", name: "Ametista", blocking: true, reasons: [{ code: "sem_cor", message: "Sem cor definida" }] })],
      })
      .mockResolvedValueOnce({ items: [makePreviewItem({ productId: "p1", name: "Ametista", color: "Violeta", blocking: false })] });
    vi.mocked(api.confirmMlFields).mockResolvedValue({ updated: 1 });
    await selectOneProduct();
    fireEvent.click(screen.getByRole("button", { name: /Analisar/ }));
    await screen.findByText("Sem cor definida");

    fireEvent.change(screen.getByLabelText("Cor de Ametista"), { target: { value: "Violeta" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar campos" }));

    await waitFor(() =>
      expect(api.confirmMlFields).toHaveBeenCalledWith([{ productId: "p1", color: "Violeta", gemstoneName: null, shape: null, cutTreatment: null }])
    );
    await waitFor(() => expect(api.getMlPreview).toHaveBeenCalledTimes(2));
    await screen.findByText(/1 pronta/);
  });
});

describe("MercadoLivreExport — gerar/baixar/marcar exportado (passos 4 e 5)", () => {
  function generateResult(overrides: Partial<MlGenerateResult> = {}): MlGenerateResult {
    return { batchId: "batch-1", includedProductIds: ["p1"], skipped: [], ...overrides };
  }

  async function selectOneAndGenerate() {
    vi.mocked(api.listProducts).mockResolvedValue({ items: [makeProduct({ id: "p1", name: "Ametista" })], total: 1, page: 1, pageSize: 100 });
    renderPage();
    const picker = await screen.findByText("Ametista");
    fireEvent.click(within(picker.closest("li")!).getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Gerar planilha" }));
  }

  it("gera a planilha e mostra o resultado com as peças incluídas", async () => {
    vi.mocked(api.generateMlExport).mockResolvedValue(generateResult());
    await selectOneAndGenerate();

    await screen.findByText(/Planilha pronta: 1 peça/);
    expect(api.generateMlExport).toHaveBeenCalledWith({ productIds: ["p1"], listingType: "Clássico", force: false });
  });

  it("modelo já usado (409): mostra a mensagem e o botão 'Forçar mesmo assim', que refaz a chamada com force=true", async () => {
    vi.mocked(api.generateMlExport)
      .mockRejectedValueOnce(new ApiError(409, "O Mercado Livre não aceita o mesmo modelo duas vezes. Baixe um novo."))
      .mockResolvedValueOnce(generateResult());
    await selectOneAndGenerate();

    await screen.findByText(/não aceita o mesmo modelo duas vezes/);
    fireEvent.click(screen.getByRole("button", { name: "Forçar mesmo assim" }));

    await waitFor(() => expect(api.generateMlExport).toHaveBeenLastCalledWith({ productIds: ["p1"], listingType: "Clássico", force: true }));
    await screen.findByText(/Planilha pronta/);
  });

  it("baixa a planilha ao clicar em Baixar planilha", async () => {
    vi.mocked(api.generateMlExport).mockResolvedValue(generateResult());
    vi.mocked(downloadMlExport).mockResolvedValue({ blob: new Blob(["xlsx"]), filename: "mercadolivre-cinzel-2026-12-10.xlsx" });
    await selectOneAndGenerate();
    await screen.findByText(/Planilha pronta/);

    fireEvent.click(screen.getByRole("button", { name: "Baixar planilha" }));

    await waitFor(() => expect(downloadMlExport).toHaveBeenCalledWith("batch-1"));
  });

  it("'Já subi no ML' marca as peças incluídas como exportadas", async () => {
    vi.mocked(api.generateMlExport).mockResolvedValue(generateResult({ includedProductIds: ["p1", "p2"] }));
    vi.mocked(api.markMlExported).mockResolvedValue({ updated: 2 });
    await selectOneAndGenerate();
    await screen.findByText(/Planilha pronta/);

    fireEvent.click(screen.getByRole("button", { name: "Já subi no ML" }));

    await waitFor(() => expect(api.markMlExported).toHaveBeenCalledWith(["p1", "p2"]));
    await screen.findByRole("button", { name: "Marcado como exportado" });
  });

  it("peças puladas aparecem listadas com o motivo", async () => {
    vi.mocked(api.generateMlExport).mockResolvedValue(
      generateResult({ skipped: [{ productId: "p2", reasons: [{ code: "sem_foto", message: "Peça sem foto" }] }] })
    );
    await selectOneAndGenerate();

    await screen.findByText(/1 pulada/);
    expect(screen.getByText(/Peça sem foto/)).toBeInTheDocument();
  });
});

describe("MercadoLivreExport — alerta de pausar anúncio", () => {
  function pauseAlertItem(overrides: Partial<MlPauseAlertItem> & { id: string }): MlPauseAlertItem {
    return { name: "Peça exportada", sku: "SKU-1", mlExportedAt: "2026-12-01T10:00:00.000Z", mlPauseAlertAt: "2026-12-05T10:00:00.000Z", ...overrides };
  }

  it("mostra o alerta com as peças vendidas depois de exportadas", async () => {
    vi.mocked(api.getMlPauseAlerts).mockResolvedValue({ items: [pauseAlertItem({ id: "p1", name: "Ametista Bruta" })] });
    renderPage();
    await screen.findByText(/Ametista Bruta/);
    expect(screen.getByTestId("pause-alerts")).toHaveTextContent("Pausar anúncio no Mercado Livre (1)");
  });

  it("'Vendida no ML' marca a peça e remove do alerta", async () => {
    vi.mocked(api.getMlPauseAlerts).mockResolvedValue({ items: [pauseAlertItem({ id: "p1", name: "Ametista Bruta" })] });
    vi.mocked(api.markSoldOnMl).mockResolvedValue(makeProduct({ id: "p1", active: false }));
    renderPage();
    await screen.findByText(/Ametista Bruta/);

    fireEvent.click(screen.getByRole("button", { name: "Vendida no ML" }));

    await waitFor(() => expect(api.markSoldOnMl).toHaveBeenCalledWith("p1"));
    await waitFor(() => expect(screen.queryByText(/Ametista Bruta/)).not.toBeInTheDocument());
  });

  it("sem nenhuma peça alertada: não mostra o painel", async () => {
    renderPage();
    await waitFor(() => expect(api.getMlPauseAlerts).toHaveBeenCalled());
    expect(screen.queryByTestId("pause-alerts")).not.toBeInTheDocument();
  });
});
