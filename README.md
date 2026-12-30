# Runner de casos de teste do Correcta

Serviço gRPC em Bun/TypeScript que recebe pedidos de execução do Evaluation Testcase Worker e devolve os eventos
por streaming. O `SandboxedExecutionEngine` compila o código C com gcc e roda cada caso de teste em um sandbox: o
isolate ou, em desenvolvimento, um sandbox local sem isolamento. O estado das execuções fica em memória, então
`Cancel` e `GetExecutionStatus` só conhecem execuções iniciadas por este processo.

## Como executar

```bash
bun install
bun run proto:gen    # gera src/generated/ a partir de proto/runner.proto
bun run start        # escuta em 0.0.0.0:50051
bun run test         # regenera os tipos e roda bun test
bun run typecheck    # regenera os tipos e roda tsc
```

Rode `proto:gen` sempre que editar `proto/runner.proto`. O `proto-loader-gen-types` (que vem com o
`@grpc/proto-loader`) gera os tipos com as mesmas opções que `src/proto/runner-definition.ts` passa ao `loadSync`.
Os arquivos gerados só contêm tipos: `bun run start` e a imagem Docker funcionam sem eles.

### Docker

```bash
docker build -t correcta/evaluation-testcase-runner:dev .
docker run --rm --privileged -p 50051:50051 correcta/evaluation-testcase-runner:dev
```

O contêiner roda como root e precisa ser privilegiado. O `docker/entrypoint.sh` move o runner para um cgroup folha
e cria `/sys/fs/cgroup/isolate` com o controlador de memória, usado pelo `isolate --cg` (configuração em
`docker/isolate.cf`). Montar o tmpfs de cada caixa também exige `CAP_SYS_ADMIN`. Com `RUNNER_SANDBOX=local`, o
entrypoint não configura cgroups.

A imagem traz o isolate 2.7 de `vendor/isolate/isolate`, um binário versionado neste repositório. O commit de
origem e o checksum estão em `vendor/isolate/SOURCE`. Para reconstruí-lo, por exemplo após trocar a imagem base
`oven/bun`, rode `scripts/build-isolate.sh` e faça commit do resultado. O script compila com Docker dentro da imagem
base, para que o binário use as mesmas versões de glibc, libcap e libseccomp.

O isolate é GPL-2.0 (`vendor/isolate/LICENSE`): quem recebe a imagem tem direito ao código-fonte dele.

### Teste rápido

Com o [grpcurl](https://github.com/fullstorydev/grpcurl). O servidor não tem reflection, por isso o proto vai no
comando:

```bash
grpcurl -plaintext -import-path proto -proto runner.proto \
  -d '{"execution_id":"e1"}' localhost:50051 correcta.runner.v1.Runner/Cancel
```

## Configuração

| Variável | Padrão | Significado |
|---|---|---|
| `RUNNER_HOST` | `0.0.0.0` | Endereço de escuta |
| `RUNNER_PORT` | `50051` | Porta de escuta |
| `RUNNER_LOG_LEVEL` | `info` | `trace debug info warning error critical off` |
| `RUNNER_MAX_EXECUTIONS` | `4` | Execuções simultâneas; a seguinte recebe `RESOURCE_EXHAUSTED` |

Os logs usam [signale](https://github.com/klaussinani/signale), com uma linha `event=... key=value` por evento.
`SIGINT` e `SIGTERM` iniciam o encerramento gradual, com 10 s de tolerância; um segundo sinal encerra na hora. O
gRPC trafega sem criptografia: por enquanto, proteger o transporte cabe a quem faz o deploy.

### Capacidade

Com `RUNNER_MAX_EXECUTIONS` execuções em andamento, o próximo `Execute` falha na hora com `RESOURCE_EXHAUSTED`
("runner at capacity"), antes de qualquer registro. O evaluation-worker então o envia a outro runner ou o devolve à
fila de novas tentativas. A recusa parte do runner porque só ele conhece a própria carga. Assim, várias réplicas do
worker podem dividir os mesmos runners sem se coordenar.

O número de slots que o worker atribui a este runner deve ser igual a `RUNNER_MAX_EXECUTIONS`. Ele é definido pela
anotação de pod `correcta.io/runner-slots`, pelo label de contêiner `correcta.runner-slots` ou por
`ENV_RUNNER_DEFAULT_SLOTS`.

O runner lembra os ids das execuções encerradas e responde `ALREADY_EXISTS` se um deles for reutilizado. O worker envia
`<dispatcherId>:<run>`, de modo que repetir um dispatch gera um id novo.

### Limites de execução

Todo `ExecuteRequest` passa pelos limites do runner antes de chegar ao motor de execução. Limites de recursos (tempo,
memória e saída) acima do teto são recusados com `INVALID_ARGUMENT`, para que a correção nunca rode com limites
diferentes dos configurados pelo professor. Já `max_parallel_test_cases` é só uma dica de desempenho: `0` vira `1`, e
valores acima do teto são reduzidos a ele.

| Variável | Padrão | O que limita |
|---|---|---|
| `RUNNER_LANGUAGES` | `C` | Linguagens aceitas (lista separada por vírgulas; só pode restringir) |
| `RUNNER_MAX_SOURCE_BYTES` | `262144` | Tamanho de `source_code`, em bytes UTF-8 |
| `RUNNER_MAX_TEST_CASES` | `100` | Número de casos de teste |
| `RUNNER_MAX_INPUT_BYTES` | `262144` | Tamanho de `input` por caso de teste, em bytes UTF-8 |
| `RUNNER_MAX_TEST_CASE_TIME_MS` | `10000` | `time_limit_ms` por caso de teste |
| `RUNNER_MAX_TEST_CASE_MEMORY_BYTES` | `536870912` | `memory_limit_bytes` por caso de teste |
| `RUNNER_MAX_COMPILATION_TIME_MS` | `30000` | `compilation_limits.time_limit_ms` |
| `RUNNER_MAX_COMPILATION_MEMORY_BYTES` | `1073741824` | `compilation_limits.memory_limit_bytes` |
| `RUNNER_MAX_OUTPUT_BYTES` | `16777216` | `max_output_bytes` |
| `RUNNER_MAX_PARALLEL_TEST_CASES` | `4` | `max_parallel_test_cases` (reduzido ao teto) |

Todos os limites de recursos devem ser maiores que 0. O `grpc.max_receive_message_length` do servidor é calculado a
partir dos limites de código, entrada e casos de teste, com uma folga. Uma mensagem grande demais falha no transporte
com `RESOURCE_EXHAUSTED`, antes de ser decodificada.

### Harness

O `harness` é um código C opcional, compilado como segunda unidade de tradução (`harness.c`) e ligado ao `source.c` do
estudante. Serve para exercícios que pedem uma função em vez de um programa completo: o harness contém o `main`, lê a
entrada do caso de teste em stdin, chama a função do estudante (declarada nele por um protótipo) e imprime o
resultado. Com `harness` vazio, `source_code` é tratado como um programa completo.

O teto de tamanho é o mesmo de `source_code` (`RUNNER_MAX_SOURCE_BYTES`). Se o código do estudante também definir
`main`, ou um símbolo não `static` com o mesmo nome de um do harness, a ligação falha e o resultado é uma falha de
compilação.

**Não coloque segredos no harness:** as mensagens do compilador podem citar linhas dele.

## Sandbox

A compilação e cada caso de teste rodam em sandboxes separados. No máximo `RUNNER_SANDBOX_SLOTS` rodam ao mesmo tempo,
somando todas as execuções admitidas; os demais esperam em uma fila. Dentro de uma execução, até
`max_parallel_test_cases` casos rodam em paralelo.

| Variável | Padrão | Significado |
|---|---|---|
| `RUNNER_SANDBOX` | `isolate` | `isolate`, ou `local` para desenvolvimento (sem isolamento) |
| `RUNNER_SANDBOX_SLOTS` | `4` | Sandboxes simultâneos (caixas do isolate) |
| `RUNNER_ISOLATE_PATH` | `isolate` | Binário do isolate |
| `RUNNER_AUDIT_PATH` | `runner-audit` | Auxiliar que relata tentativas bloqueadas, compilado de `audit/` |
| `RUNNER_ISOLATE_FIRST_BOX_ID` | `0` | Usa as caixas de `first` a `first + slots - 1` |
| `RUNNER_ISOLATE_BOX_BYTES` | `268435456` | Tamanho do tmpfs de cada caixa (mínimo de 1 MiB) |

**Nunca use `local` com código não confiável.** Nesse modo, o gcc e os programas dos estudantes rodam com o usuário do
runner, limitados apenas por `ulimit`.

O modo `isolate` exige o isolate 2.x instalado como setuid root e cgroup v2 (`--cg`). Sem ele ou sem o `runner-audit`,
o servidor se recusa a iniciar. Se o sandbox não conseguir iniciar um programa, a execução falha com `INTERNAL`, em vez
de relatar um término normal com código de saída 126 ou 127.

### Armazenamento da caixa

Durante cada execução de programa, o diretório da caixa é um tmpfs de `RUNNER_ISOLATE_BOX_BYTES`. Nele ficam a pasta de
trabalho, o `/tmp` e o `/dev/shm` do programa, incluindo os arquivos de entrada, o binário compilado e as capturas de
stdout e stderr. O limite é de 16384 arquivos e diretórios. Quem passa do tamanho ou dessa quantidade recebe `ENOSPC`,
e por isso um programa não consegue encher o disco do nó. O `--fsize` continua limitando cada arquivo.

Para dimensionar a caixa, some o maior binário possível (64 MiB) a duas vezes `RUNNER_MAX_OUTPUT_BYTES`. As páginas do
tmpfs ocupam memória: reserve `RUNNER_SANDBOX_SLOTS × RUNNER_ISOLATE_BOX_BYTES` no limite de memória do pod. A
montagem exige `mount`, `umount` e `CAP_SYS_ADMIN` no processo do runner.

### UIDs

O isolate limita processos com `RLIMIT_NPROC`, que o kernel conta por UID na máquina inteira. Por isso, runners que
compartilham um kernel (contêineres comuns no mesmo nó, ao contrário do Kata) não podem usar os mesmos UIDs nas caixas.
A cada início, o `docker/entrypoint.sh` sorteia um bloco de 1000 UIDs entre dois milhões de blocos.

### Tentativas bloqueadas

Cada caso de teste roda sob um filtro seccomp que relata tentativas ao `runner-audit`, fora da caixa
(`audit/runner-audit.c`). Quando o caso termina, o runner registra uma linha por tentativa distinta:

```text
event=blocked_attempt execution_id=e1 testcase_id=t1 kind=network syscall=connect target=203.0.113.10:443 reason="no network" count=2
event=limit_exceeded execution_id=e1 testcase_id=t1 limit=memory_limit
```

| `kind` | O que é relatado |
|---|---|
| `process` | `fork` e threads |
| `network` | Conexão ou envio a um endereço IP, inclusive ao loopback da própria caixa |
| `file` | Abrir um arquivo oculto, somente leitura ou sem permissão; encher a caixa (`disk full`, `too many files`); arquivos que atingiram o tamanho máximo, em uma só linha com o nome do primeiro |
| `privilege` | `mount`, `ptrace`, `chroot`, `unshare`, `setuid(0)`, nós de dispositivo etc. (recusados aqui, com `EPERM`) |

São listadas no máximo 32 tentativas distintas por caso de teste; as demais são contadas em uma única linha
`kind=other`. Como o programa escolhe o conteúdo de `target`, os caracteres de controle são substituídos e o texto é
cortado em 200 caracteres. Esse registro não altera a nota nem chega ao cliente.

`limit_exceeded` cobre tempo, memória e saída. Os limites de armazenamento são percebidos pelo efeito: falta de espaço
ou um arquivo com exatamente o tamanho máximo. A checagem ocorre antes de chamadas que liberam espaço, a cada 50 ms e
no final. Um programa que enche a caixa com arquivos já removidos (`unlink`) e os fecha em menos de 50 ms pode escapar
do log, mas não do limite.

Não são relatados:

- chamadas que o filtro do próprio isolate recusa antes (`io_uring`, vsock, `keyctl`);
- operações com arquivos que não sejam de abertura;
- dispositivos cujo driver recusa a abertura, embora as permissões do arquivo a aceitem (`/dev/kmsg`);
- a compilação.

Chamadas de sistema de 32 bits escapariam do filtro, então encerram o programa.

## Organização

```text
proto/runner.proto           Contrato da API (fonte da verdade, carregado em tempo de execução)
src/main.ts                  Ponto de entrada: monta as dependências
src/shutdown.ts              Encerramento gradual em SIGINT/SIGTERM
src/generated/               Tipos TS do proto-loader-gen-types (gerados, ignorados pelo Git)
src/proto/                   Carrega o proto e reexporta os tipos gerados com nomes do lado do servidor
src/common/                  Variáveis de ambiente, limites do runner e logs com signale
src/grpc/                    Transporte: liga as RPCs ao ExecutionEngine
  server/                    GrpcServer: bind, início, encerramento gradual e tamanho máximo de mensagem
  service/                   Handlers do Runner, envio de eventos e conversão de erros em status gRPC
  validation/                Checagem do ExecuteRequest contra os limites do runner
src/execution/               Motor de execução
  engine/                    Contrato ExecutionEngine e SandboxedExecutionEngine (ciclo de vida, cancelamento, status)
  model/                     ValidatedRequest e estado armazenado da execução
  compilation/               Compilação de C no sandbox
  testing/                   Execução dos casos de teste e fila paralela
  repository/                Armazenamento do estado das execuções (em memória)
src/sandbox/                 Roda um comando sob limites
  isolate/                   Caixas do isolate, tmpfs por caixa, leitura do meta e supervisor de auditoria
  local/                     Sandbox de desenvolvimento, sem isolamento
audit/runner-audit.c         Relata o que foi recusado a um programa no sandbox (notificação seccomp ao espaço de usuário)
tests/                       Suítes bun:test (unitárias e integração gRPC no mesmo processo)
```

Cada pacote em `src/` expõe sua API pública pelo `index.ts`. Código de outro pacote importa esse índice, nunca um arquivo
interno. As dependências seguem um só sentido: `grpc` → `execution` → `sandbox` → `common`. `grpc` e `execution` também
usam `proto`.

Para trocar o motor de execução, implemente `ExecutionEngine` e passe-o ao `createRunnerService` em `src/main.ts`. O
motor sinaliza falhas esperadas lançando `EngineError`. Qualquer outro erro vira um `INTERNAL` genérico: os detalhes
vão para o log, nunca para o cliente.
