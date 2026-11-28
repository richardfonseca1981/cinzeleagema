import { NextFunction, Request, Response } from "express";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

// Limitador simples por IP, em memória (sem infra de rate limit existente
// no projeto para reaproveitar). Não é distribuído — reinicia a cada deploy
// e não compartilha estado entre instâncias, suficiente para o volume atual
// do site.
export interface IpRateLimiter {
  (req: Request, res: Response, next: NextFunction): void;
  // Só para os testes: um arquivo de teste inteiro compartilha a mesma
  // instância (módulo carregado uma vez) e pode acumular requisições de
  // várias suítes até passar do limite — sem isso, suítes que batem bastante
  // em POST /quote ficariam frágeis à ordem/quantidade de outros testes.
  __resetForTests(): void;
}

export function createIpRateLimiter(options: RateLimitOptions): IpRateLimiter {
  const buckets = new Map<string, Bucket>();

  const rateLimit = ((req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const bucket = buckets.get(key);

    if (!bucket || now > bucket.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      return next();
    }

    if (bucket.count >= options.max) {
      return res.status(429).json({ error: "Muitas requisições, tente novamente em alguns instantes" });
    }

    bucket.count += 1;
    next();
  }) as IpRateLimiter;

  rateLimit.__resetForTests = () => buckets.clear();
  return rateLimit;
}
