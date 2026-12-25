import * as grpc from "@grpc/grpc-js";

/** Abre a porta sem criptografia e retorna o número dela. */
export function bindInsecure(server: grpc.Server, address: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.bindAsync(address, grpc.ServerCredentials.createInsecure(), (error, port) => {
      if (error) reject(error);
      else if (port === 0) reject(new Error("no port bound"));
      else resolve(port);
    });
  });
}

/** Para de aceitar chamadas e aguarda as atuais; retorna `false` se não terminarem em `graceMs`. */
export async function drainWithin(server: grpc.Server, graceMs: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const drained = new Promise<boolean>((resolve) => server.tryShutdown((error) => resolve(!error)));
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), graceMs);
  });

  try {
    return await Promise.race([drained, expired]);
  } finally {
    clearTimeout(timer);
  }
}
