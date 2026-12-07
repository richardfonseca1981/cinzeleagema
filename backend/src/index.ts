import { createApp } from "./app";
import { env } from "./lib/env";
import { warmProductionShellCache } from "./lib/seo/spaShell";

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`API rodando em http://localhost:${env.PORT}`);
});

// Aquece o cache do shell da SPA já na subida do processo (ver
// lib/seo/spaShell.ts) — fire-and-forget: não atrasa o app.listen acima nem
// o healthcheck do Railway; sem isso, a primeira requisição de robô de
// busca depois de cada deploy/restart encontrava o cache vazio.
void warmProductionShellCache();
