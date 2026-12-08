import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PaymentsGate } from "./PaymentsGate";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function renderGate(initialPath = "/checkout") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route
          path="/checkout"
          element={
            <PaymentsGate>
              <p data-testid="protected">tela protegida</p>
            </PaymentsGate>
          }
        />
        <Route path="/carrinho" element={<p data-testid="cart-page">carrinho</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("PaymentsGate", () => {
  it("VITE_PAYMENTS_ENABLED desligada (padrão): redireciona para /carrinho, nunca renderiza a tela protegida", () => {
    vi.stubEnv("VITE_PAYMENTS_ENABLED", "");
    renderGate();
    expect(screen.getByTestId("cart-page")).toBeInTheDocument();
    expect(screen.queryByTestId("protected")).not.toBeInTheDocument();
  });

  it("VITE_PAYMENTS_ENABLED='false' (qualquer valor que não seja 'true'): também redireciona", () => {
    vi.stubEnv("VITE_PAYMENTS_ENABLED", "false");
    renderGate();
    expect(screen.getByTestId("cart-page")).toBeInTheDocument();
  });

  it("VITE_PAYMENTS_ENABLED='true': renderiza a tela protegida normalmente", () => {
    vi.stubEnv("VITE_PAYMENTS_ENABLED", "true");
    renderGate();
    expect(screen.getByTestId("protected")).toBeInTheDocument();
    expect(screen.queryByTestId("cart-page")).not.toBeInTheDocument();
  });
});
