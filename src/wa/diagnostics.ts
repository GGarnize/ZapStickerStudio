import { constants } from 'node:os';

export const messages = {
  'bot-number': 'Configure ZSS_DELIVERY_BOT_NUMBER com o número internacional da conta secundária usando apenas dígitos.',
  'bot-recipients': 'Confira ZSS_DELIVERY_TEST_RECIPIENTS. Informe somente destinatários de teste distintos da conta do bot.',
  'bot-platform': 'A sessão do bot requer Windows DPAPI.',
  'bot-terminal': 'Execute --pair em um terminal interativo para exibir o QR localmente.',
  'bot-session-required': 'A sessão do bot ainda não tem identidade vinculada. Execute --pair.',
  'bot-account-mismatch': 'A identidade da sessão não corresponde à conta secundária configurada.',
  'bot-qr-existing': 'O WhatsApp pediu um novo QR para uma sessão com identidade. Confira o vínculo antes de autorizar sua substituição.',
  'worker-start': 'Iniciando auxiliar do WhatsApp.',
  'worker-ready': 'Auxiliar pronto para conexão manual.',
  dependencies: 'Dependências do WhatsApp ausentes na raiz.',
  'offline-check': 'Falha na validação offline do encoder Baileys.',
  'worker-init': 'Falha ao inicializar o auxiliar.',
  'worker-crash': 'Exceção não tratada no auxiliar.',
  'worker-spawn': 'Não foi possível iniciar o Node.js do auxiliar.',
  'worker-exit': 'Auxiliar WhatsApp encerrou inesperadamente.',
  'ipc-timeout': 'Auxiliar sem resposta no canal local.',
  'ipc-error': 'Canal local do WhatsApp indisponível.',
  'local-environment': 'Ambiente local do auxiliar indisponível.',
  'lock-busy': 'Sessão em uso ou bloqueio residual. Verifique o processo proprietário do lock.',
  'backend-lock-verification': 'Não foi possível comprovar a identidade do processo ou reservar o lock local.',
  'backend-lock-mutex': 'Outra instância ainda está verificando ou recuperando este lock.',
  'lock-error': 'Não foi possível reservar a sessão DPAPI.',
  'lock-recovered': 'Lock residual liberado.',
  'dpapi-read': 'Não foi possível abrir a sessão DPAPI deste usuário do Windows.',
  'dpapi-write': 'Não foi possível gravar a sessão DPAPI.',
  connecting: 'Conectando ao WhatsApp…',
  dns: 'Falha na resolução DNS do WhatsApp.',
  tls: 'Falha de TLS na conexão com o WhatsApp.',
  websocket: 'Falha no transporte WebSocket do WhatsApp.',
  handshake: 'Falha na negociação da conexão com o WhatsApp.',
  'transport-open': 'WebSocket aberto. Iniciando negociação com o WhatsApp.',
  'remote-rejection': 'O WhatsApp recusou a conexão.',
  'socket-closed': 'Conexão encerrada pelo WhatsApp.',
  timeout: 'Tempo esgotado ao conectar ao WhatsApp.',
  qr: 'QR recebido.',
  'qr-expired': 'QR expirado. Aguardando renovação…',
  'qr-render': 'Não foi possível gerar ou renderizar o QR.',
  paired: 'QR escaneado. Concluindo o vínculo…',
  restart: 'Concluindo a transição do pareamento…',
  'restart-refused': 'O WhatsApp solicitou reinício fora da transição permitida.',
  connected: 'Conectado pelo WhatsApp.',
  revoked: 'Vínculo revogado. Verifique em Aparelhos conectados.',
  invalid: 'Sessão inválida. Verifique em Aparelhos conectados.',
  disconnect: 'Conexão local fechada.',
  'panel-close': 'Pareamento cancelado ao fechar o painel.',
  'pairing-cancel': 'Pareamento cancelado manualmente.',
  'user-disconnect': 'Sessão desconectada manualmente.',
  shutdown: 'Encerramento local do aplicativo.',
  'shutdown-timeout': 'Auxiliar não concluiu o encerramento no prazo.',
  'cleanup-error': 'Falha ao concluir o encerramento local.',
  'connection-error': 'A conexão não pôde ser concluída.',
} as const;

export type Category = keyof typeof messages;
export type Phase = 'startup' | 'lock' | 'session' | 'before-qr' | 'handshake' | 'qr' | 'pairing' | 'restart' | 'connected' | 'closing';
export type Origin = 'desktop' | 'worker' | 'service' | 'socket' | 'renderer' | 'cli';
export type Cause = {
  category: Category; phase: Phase; origin: Origin; error?: boolean;
  code?: number; exitCode?: number | null; signal?: NodeJS.Signals | null;
  ownerPid?: number; ownerState?: 'pid-present' | 'pid-absent' | 'unknown';
};
export type Diagnostic = Cause & {
  timestamp: string; attemptId: string | null; sequence: number; pid: number; state: string;
  message: string;
};

const phases: readonly Phase[] = ['startup', 'lock', 'session', 'before-qr', 'handshake', 'qr', 'pairing', 'restart', 'connected', 'closing'];
const origins: readonly Origin[] = ['desktop', 'worker', 'service', 'socket', 'renderer', 'cli'];
const states = ['unavailable', 'disconnected', 'waiting-qr', 'connecting', 'connected', 'sending', 'error'];

function disconnectCode(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 999;
}

export function diagnostic(cause: Cause, state: string, attemptId: string | null, sequence: number, pid: number): Diagnostic | undefined {
  const { category, origin, phase, error, code, exitCode, signal, ownerPid, ownerState } = cause;
  if (!Object.hasOwn(messages, category) || !phases.includes(phase) || !origins.includes(origin) || !states.includes(state)) return;
  return {
    category, origin, phase, error: error === true,
    timestamp: new Date().toISOString(), attemptId, sequence, pid, state, message: messages[category],
    ...(disconnectCode(code) && { code }),
    ...(category === 'lock-busy' && ownerPid && Number.isSafeInteger(ownerPid) && ownerPid > 0 && ownerPid <= 0x7fffffff && { ownerPid }),
    ...(category === 'lock-busy' && ['pid-present', 'pid-absent', 'unknown'].includes(ownerState ?? '') && { ownerState }),
    ...((exitCode === null || Number.isSafeInteger(exitCode)) && { exitCode }),
    ...((signal === null || (typeof signal === 'string' && Object.hasOwn(constants.signals, signal))) && { signal }),
  };
}

export function logDiagnostic(entry: Diagnostic) {
  console.log('[ZapSticker WhatsApp]', JSON.stringify(entry));
}

export class LocalConnectionError extends Error {
  readonly category: Category;
  readonly status?: number;
  constructor(category: Category, detail = messages[category], status?: number) {
    super(detail);
    this.category = category;
    if (disconnectCode(status)) this.status = status;
  }
}

export function socketFailure(error: unknown): { category: Category; code?: number } {
  const failure = error as { output?: { statusCode?: number }; data?: { code?: string }; code?: string; message?: string } | undefined;
  const status = failure?.output?.statusCode;
  const code = disconnectCode(status) ? status : undefined;
  const errno = failure?.data?.code ?? failure?.code;
  let category: Category = 'socket-closed';
  if (errno === 'ENOTFOUND' || errno === 'EAI_AGAIN' || errno === 'ENODATA') category = 'dns';
  else if (typeof errno === 'string' && /^(ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT)/.test(errno)) category = 'tls';
  else if (errno === 'ETIMEDOUT' || (code === 408 && failure?.message !== 'Connection was lost' && typeof errno !== 'string')) category = 'timeout';
  else if (typeof errno === 'string' || (typeof failure?.message === 'string' && failure.message.startsWith('WebSocket Error ('))) category = 'websocket';
  else if (code === 401) category = 'revoked';
  else if (code === 500) category = 'invalid';
  else if (failure?.message === 'Connection Failure' || code === 405 || code === 403 || code === 411) category = 'remote-rejection';
  return { category, code };
}
