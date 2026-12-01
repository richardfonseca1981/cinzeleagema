import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().default(3334),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL é obrigatório"),
  CORS_ORIGIN: z
    .string()
    .min(1)
    .default("http://localhost:5174,http://localhost:5173,https://cinzeleagema.com.br,https://www.cinzeleagema.com.br")
    .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean)),
  JWT_SECRET: z.string().min(1, "JWT_SECRET é obrigatório"),
  JWT_EXPIRES_IN: z.string().default("8h"),
  R2_ACCOUNT_ID: z.string().optional().default(""),
  R2_ACCESS_KEY_ID: z.string().optional().default(""),
  R2_SECRET_ACCESS_KEY: z.string().optional().default(""),
  R2_BUCKET_NAME: z.string().optional().default(""),
  R2_ENDPOINT: z.string().optional().default(""),
  R2_PUBLIC_URL: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  REMBG_SERVICE_URL: z.string().optional().default("http://localhost:8001"),
  REMBG_SERVICE_SECRET: z.string().optional().default(""),

  // Frete nacional (Melhor Envio, só o endpoint de cálculo — ver
  // lib/shipping/melhorEnvioProvider.ts). Tudo opcional no boot: sem token
  // ou CEP de origem, POST /api/shipping/quote responde "indisponível"
  // (reason "not_configured") em vez de derrubar o servidor.
  MELHOR_ENVIO_TOKEN: z.string().optional().default(""),
  // Formato exigido pela Melhor Envio: "Nome da aplicação (email técnico)".
  MELHOR_ENVIO_USER_AGENT: z.string().optional().default(""),
  MELHOR_ENVIO_SANDBOX: z
    .string()
    .optional()
    .default("false")
    .transform((value) => value === "true" || value === "1"),
  SHIPPING_ORIGIN_CEP: z
    .string()
    .optional()
    .default("")
    .refine((value) => value === "" || /^\d{8}$/.test(value), "SHIPPING_ORIGIN_CEP deve ter 8 dígitos"),
  // Caixa fixa única usada em todo pedido (decisão do cliente — sem cadastro
  // de caixa; ver lib/shipping/shipment.ts). Comprimento x largura x altura.
  SHIPPING_BOX_LENGTH_CM: z.coerce.number().positive().optional().default(40),
  SHIPPING_BOX_WIDTH_CM: z.coerce.number().positive().optional().default(30),
  SHIPPING_BOX_HEIGHT_CM: z.coerce.number().positive().optional().default(25),
  // Peso da embalagem vazia (gramas), somado uma vez ao peso das peças.
  SHIPPING_PACKAGING_WEIGHT_G: z.coerce.number().positive().optional().default(300),

  // Caixas extras (feat/frete-caixa-por-peca, ver lib/shipping/shipment.ts) —
  // só usadas quando a peça (pedido de 1 item) tem as 3 medidas reais E não
  // cabe na caixa padrão pela regra do cubo de sempre. Nunca mudam o
  // resultado de quem já cota hoje. G2, G3, então G4 (feat/frete-caixa-g4),
  // nessa ordem (a menor que servir).
  SHIPPING_BOX_G2_LENGTH_CM: z.coerce.number().positive().optional().default(50),
  SHIPPING_BOX_G2_WIDTH_CM: z.coerce.number().positive().optional().default(30),
  SHIPPING_BOX_G2_HEIGHT_CM: z.coerce.number().positive().optional().default(25),
  SHIPPING_BOX_G2_PACKAGING_WEIGHT_G: z.coerce.number().positive().optional().default(500),
  SHIPPING_BOX_G3_LENGTH_CM: z.coerce.number().positive().optional().default(65),
  SHIPPING_BOX_G3_WIDTH_CM: z.coerce.number().positive().optional().default(45),
  SHIPPING_BOX_G3_HEIGHT_CM: z.coerce.number().positive().optional().default(25),
  SHIPPING_BOX_G3_PACKAGING_WEIGHT_G: z.coerce.number().positive().optional().default(500),
  // Decisão do dono (feat/frete-caixa-g4): testada DEPOIS de G3, mesma folga
  // de SHIPPING_BOX_EXTRA_MARGIN_CM. Maior lado (70cm) dentro do limite de
  // transportadora (PACKAGE_MAX_SIDE_CM=105, ver lib/shipping/limits.ts), mas
  // a tarifa real dos Correios para pacote com lado >=70cm é A CONFIRMAR na
  // cotação real (Melhor Envio) — este código não simula tarifa, só decide
  // a caixa e consulta o provedor de verdade.
  SHIPPING_BOX_G4_LENGTH_CM: z.coerce.number().positive().optional().default(70),
  SHIPPING_BOX_G4_WIDTH_CM: z.coerce.number().positive().optional().default(40),
  SHIPPING_BOX_G4_HEIGHT_CM: z.coerce.number().positive().optional().default(30),
  SHIPPING_BOX_G4_PACKAGING_WEIGHT_G: z.coerce.number().positive().optional().default(500),
  // Folga por lado (cm) somada 2x a cada medida real da peça (frente + fundo
  // do espaço dentro da caixa) antes de comparar com as caixas G2/G3/G4.
  SHIPPING_BOX_EXTRA_MARGIN_CM: z.coerce.number().nonnegative().optional().default(5),

  // Base das URLs absolutas do sitemap público (ver routes/sitemap.routes.ts)
  // — sempre o host com "www", mesmo domínio do <link rel="canonical"> do
  // frontend (VITE_SITE_URL). Sem barra final.
  PUBLIC_SITE_URL: z.string().optional().default("https://www.cinzeleagema.com.br"),

  // Aviso por e-mail de pedido novo (ver lib/email.ts, lib/orderNotification.ts).
  // Tudo opcional: sem ORDER_NOTIFY_EMAIL ou sem as credenciais SMTP, POST
  // /api/orders só não envia o e-mail — nunca falha nem atrasa a resposta.
  ORDER_NOTIFY_EMAIL: z.string().optional().default(""),
  SMTP_HOST: z.string().optional().default(""),
  SMTP_PORT: z.coerce.number().optional().default(587),
  SMTP_USER: z.string().optional().default(""),
  SMTP_PASSWORD: z.string().optional().default(""),
  // Endereço do remetente; se vazio, usa SMTP_USER na hora de enviar.
  SMTP_FROM: z.string().optional().default(""),
});

export const env = envSchema.parse(process.env);
