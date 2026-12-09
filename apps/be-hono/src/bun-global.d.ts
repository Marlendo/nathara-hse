/**
 * Deklarasi minimal global `Bun` — TANPA dep `@types/bun`
 * (dep baru di luar allow-list SA-HSE-0011 §12 DILARANG).
 */
declare const Bun: {
  serve(options: {
    fetch: (request: Request) => Response | Promise<Response>;
    port: number;
    hostname?: string;
  }): { hostname: string; port: number; stop: () => void };
};
