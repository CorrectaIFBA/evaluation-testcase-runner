/** Executa um comando e retorna seu stdout; lança erro com o stderr se o código de saída não for 0. */
export async function runCommand(binary: string, args: string[]): Promise<string> {
  const child = Bun.spawn([binary, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  if (exitCode !== 0) throw new Error(`${binary} ${args.join(" ")} failed: ${stderr.trim()}`);

  return stdout;
}
