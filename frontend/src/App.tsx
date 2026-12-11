import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Landing } from "./pages/Landing";
import { Login } from "./pages/Login";
import { ProductList } from "./pages/ProductList";
import { ProductOrder } from "./pages/ProductOrder";
import { ProductCategorization } from "./pages/ProductCategorization";
import { ProductForm } from "./pages/ProductForm";
import { CatalogGenerator } from "./pages/CatalogGenerator";
import { MercadoLivreExport } from "./pages/MercadoLivreExport";
import { OrderList } from "./pages/OrderList";
import { OrderDetail } from "./pages/OrderDetail";
import { AdminUsers } from "./pages/AdminUsers";
import { Shipping } from "./pages/Shipping";
import { Catalog } from "./pages/Catalog";
import { ProductDetail } from "./pages/ProductDetail";
import { Cart } from "./pages/Cart";
import { Checkout } from "./pages/Checkout";
import { CheckoutPayment } from "./pages/CheckoutPayment";
import { CheckoutPix } from "./pages/CheckoutPix";
import { Privacy } from "./pages/Privacy";
import { ExchangePolicy } from "./pages/ExchangePolicy";
import { SaleTerms } from "./pages/SaleTerms";
import { AdminLayout } from "./components/AdminLayout";
import { ConsentBanner } from "./components/ConsentBanner";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { RouteTracker } from "./components/RouteTracker";
import { ToastProvider } from "./components/Toast";
import { PaymentsGate } from "./components/payments/PaymentsGate";
import { CartProvider } from "./lib/cart";
import { ConsentProvider } from "./lib/consent";
import { ExchangeRateProvider } from "./lib/exchangeRate";

export default function App() {
  return (
    <BrowserRouter>
      <RouteTracker />
      <ConsentProvider>
        <CartProvider>
          <ExchangeRateProvider>
            <ToastProvider>
              <Routes>
                <Route path="/" element={<Landing />} />

                <Route path="/catalogo" element={<Catalog />} />
                <Route path="/catalogo/:slugComId" element={<ProductDetail />} />
                <Route path="/carrinho" element={<Cart />} />
                <Route path="/finalizar" element={<Checkout />} />
                <Route
                  path="/checkout"
                  element={
                    <PaymentsGate>
                      <CheckoutPayment />
                    </PaymentsGate>
                  }
                />
                <Route
                  path="/checkout/:orderId"
                  element={
                    <PaymentsGate>
                      <CheckoutPix />
                    </PaymentsGate>
                  }
                />
                <Route path="/privacidade" element={<Privacy />} />
                <Route path="/troca-e-devolucao" element={<ExchangePolicy />} />
                <Route path="/termos-de-venda" element={<SaleTerms />} />

                <Route path="/admin" element={<Login />} />
                <Route path="/login" element={<Navigate to="/admin" replace />} />

                <Route element={<ProtectedRoute />}>
                  <Route element={<AdminLayout />}>
                    <Route path="/admin/produtos" element={<ProductList />} />
                    <Route path="/admin/produtos/ordem" element={<ProductOrder />} />
                    <Route path="/admin/produtos/categorizar" element={<ProductCategorization />} />
                    <Route path="/admin/produtos/novo" element={<ProductForm />} />
                    <Route path="/admin/produtos/:id" element={<ProductForm />} />
                    <Route path="/admin/catalogo" element={<CatalogGenerator />} />
                    <Route path="/admin/mercado-livre" element={<MercadoLivreExport />} />
                    <Route path="/admin/pedidos" element={<OrderList />} />
                    <Route path="/admin/pedidos/:id" element={<OrderDetail />} />
                    <Route path="/admin/frete" element={<Shipping />} />
                    <Route path="/admin/usuarios" element={<AdminUsers />} />
                  </Route>
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
              <ConsentBanner />
            </ToastProvider>
          </ExchangeRateProvider>
        </CartProvider>
      </ConsentProvider>
    </BrowserRouter>
  );
}
