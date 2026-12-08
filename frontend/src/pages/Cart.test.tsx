import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "../i18n";
import { Cart } from "./Cart";
import { CartProvider } from "../lib/cart";
import { ConsentProvider } from "../lib/consent";
import { ExchangeRateProvider } from "../lib/exchangeRate";
import type { CartItem } from "../types";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: { ...actual.api, lookupPostalCode: vi.fn() } };
});

const CART_ITEM: CartItem = {
  productId: "p1",
  name: "Ametista",
  nameEn: null,
  sku: "SKU-1",
  unitPrice: 100,
  imageUrl: null,
  weightGrams: 500,
  sizeCm: 10,
  quantity: 1,
};

function seedCart(items: CartItem[]) {
  localStorage.setItem("cinzeleagema_cart", JSON.stringify(items));
}

function renderCart() {
  return render(
    <MemoryRouter initialEntries={["/carrinho"]}>
      <ConsentProvider>
        <CartProvider>
          <ExchangeRateProvider>
            <Cart />
          </ExchangeRateProvider>
        </CartProvider>
      </ConsentProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("Cart — botão 'Pagar com Pix' (feat/pagamento-checkout-frontend)", () => {
  it("VITE_PAYMENTS_ENABLED desligada (padrão): botão não aparece — carrinho idêntico ao de antes desta PR", () => {
    vi.stubEnv("VITE_PAYMENTS_ENABLED", "");
    seedCart([CART_ITEM]);
    renderCart();
    expect(screen.queryByTestId("pix-checkout-entry")).not.toBeInTheDocument();
  });

  it("VITE_PAYMENTS_ENABLED='true': botão aparece e está habilitado com quantidade 1", () => {
    vi.stubEnv("VITE_PAYMENTS_ENABLED", "true");
    seedCart([CART_ITEM]);
    renderCart();
    const button = screen.getByText("Pagar com Pix") as HTMLButtonElement;
    expect(button).toBeInTheDocument();
    expect(button).not.toBeDisabled();
  });

  it("item com quantidade > 1: botão desabilitado e aviso exibido", () => {
    vi.stubEnv("VITE_PAYMENTS_ENABLED", "true");
    seedCart([{ ...CART_ITEM, quantity: 2 }]);
    renderCart();
    expect(screen.getByText("Pagar com Pix")).toBeDisabled();
    expect(screen.getByTestId("pix-quantity-blocked")).toBeInTheDocument();
  });
});
