import { findAllFields, parseRawFields } from './protobuf.ts';
import { STICKER_AUDIO_FIELD, withStickerAudio } from './sticker-audio.ts';

// Esquema observado em Baileys#2932 e nos repositórios MIT consultados; ausente do WAProto rc14 e do upstream 7.0.1.
// Message.134 (FutureProofMessage) -> .1 (Message) -> .26 (StickerMessage) -> .26 (AudioMessage)
export const SOUND_ENVELOPE_FIELD = 134;
export const FUTURE_PROOF_MESSAGE_FIELD = 1;
export const MESSAGE_STICKER_FIELD = 26;
export const STICKER_UNKNOWN_FIELD_24 = 24; // varint, sempre 0 nas amostras
export const MESSAGE_DEVICE_SENT_FIELD = 31; // Baileys rc14: Message.deviceSentMessage
export const DEVICE_SENT_MESSAGE_FIELD = 2; // DeviceSentMessage.message
export const MESSAGE_CONTEXT_INFO_FIELD = 35;

export type WireVariantId = 'envelope134' | 'envelope134-ptt' | 'legacy26';
export type WireVariant = { id: WireVariantId; envelope: boolean; ptt: boolean; sidecar: boolean; description: string; omitField24?: true };

export const WIRE_VARIANTS: Record<WireVariantId, WireVariant> = {
  envelope134: { id: 'envelope134', envelope: true, ptt: false, sidecar: true, description: 'Envelope 134, ptt ausente, sidecar (padrão V4.5)' },
  'envelope134-ptt': { id: 'envelope134-ptt', envelope: true, ptt: true, sidecar: true, description: 'Envelope 134 com ptt=true (comparação)' },
  legacy26: { id: 'legacy26', envelope: false, ptt: true, sidecar: false, description: 'V4.4: áudio no campo 26 do StickerMessage, ptt=true (comparação offline)' },
};
export const DEFAULT_WIRE_VARIANT: WireVariantId = 'envelope134';

export function resolveWireVariant(setting?: string): WireVariant {
  if (!setting) return WIRE_VARIANTS[DEFAULT_WIRE_VARIANT];
  if (!Object.hasOwn(WIRE_VARIANTS, setting)) throw new Error(`Variante de envio inválida: ${setting}.`);
  return WIRE_VARIANTS[setting as WireVariantId];
}

type ProtoNamespace = { Message: any };
type Writer = { uint32(value: number): Writer; bytes(value: Uint8Array): Writer };

function varint(value: number): Buffer {
  const bytes: number[] = [];
  do { const next = value & 0x7f; value = Math.floor(value / 128); bytes.push(value ? next | 0x80 : next); } while (value);
  return Buffer.from(bytes);
}

function bytesField(field: number, payload: Uint8Array): Buffer {
  return Buffer.concat([varint((field << 3) | 2), varint(payload.length), Buffer.from(payload)]);
}

export function soundEnvelopePayload(stickerBytes: Uint8Array, audioBytes: Uint8Array, omitField24 = false): Buffer {
  const field24 = omitField24 ? Buffer.alloc(0) : Buffer.concat([varint(STICKER_UNKNOWN_FIELD_24 << 3), varint(0)]);
  const sticker = Buffer.concat([stickerBytes, field24, bytesField(STICKER_AUDIO_FIELD, audioBytes)]);
  return bytesField(FUTURE_PROOF_MESSAGE_FIELD, bytesField(MESSAGE_STICKER_FIELD, sticker));
}

// Exclusão mútua: só uma preparação por vez altera o encoder, e sempre restaurado no finally.
let active = false;

async function withEnvelope<T>(proto: ProtoNamespace, stickerHash: Uint8Array, audioBytes: Uint8Array, action: () => Promise<T> | T,
  omitField24 = false): Promise<T> {
  const message = proto.Message;
  const original = message.encode;
  const hash = Buffer.from(stickerHash);
  message.encode = function patched(content: any, writer?: Writer) {
    const sticker = content?.stickerMessage;
    if (!sticker?.fileSha256 || !Buffer.from(sticker.fileSha256).equals(hash)) return original.call(this, content, writer);
    // Também cobre deviceSentMessage: o encoder gerado chama Message.encode para a mensagem aninhada.
    const { stickerMessage: _removed, ...rest } = content;
    const stickerBytes = message.StickerMessage.encode(sticker).finish();
    const result: Writer = original.call(this, rest, writer);
    return result.uint32((SOUND_ENVELOPE_FIELD << 3) | 2).bytes(soundEnvelopePayload(stickerBytes, audioBytes, omitField24));
  };
  try { return await action(); }
  finally { message.encode = original; }
}

export async function withSoundStickerWire<T>(
  proto: ProtoNamespace,
  variant: WireVariant,
  stickerHash: Uint8Array,
  audioBytes: Uint8Array,
  action: () => Promise<T> | T,
): Promise<T> {
  if (active) throw new Error('Outra preparação de figurinha sonora já está em andamento.');
  active = true;
  try {
    return await (variant.envelope
      ? withEnvelope(proto, stickerHash, audioBytes, action, variant.omitField24)
      : withStickerAudio(proto, stickerHash, audioBytes, action));
  } finally { active = false; }
}

function singleBytes(data: Uint8Array, field: number, label: string): Uint8Array {
  const found = findAllFields(parseRawFields(data), field).filter((item) => item.wire === 2);
  const payload = found[0]?.payload;
  if (found.length !== 1 || !payload) throw new Error(`${label}: esperado exatamente um campo ${field}.`);
  return payload;
}

/** Valida os bytes de um Message já serializado (fronteira anterior à criptografia). Retorna o StickerMessage codificado. */
export function assertEnvelopeBytes(encoded: Uint8Array, audio: Uint8Array, label: string, omitField24 = false): Uint8Array {
  const top = parseRawFields(encoded);
  if (findAllFields(top, MESSAGE_STICKER_FIELD).length) throw new Error(`${label}: stickerMessage duplicado no nível superior.`);
  const futureProof = singleBytes(encoded, SOUND_ENVELOPE_FIELD, label);
  const inner = singleBytes(futureProof, FUTURE_PROOF_MESSAGE_FIELD, label);
  const sticker = singleBytes(inner, MESSAGE_STICKER_FIELD, label);
  const stickerFields = parseRawFields(sticker);
  const field24 = findAllFields(stickerFields, STICKER_UNKNOWN_FIELD_24);
  if (omitField24 ? field24.length !== 0 : field24.length !== 1 || field24[0]?.wire !== 0 || field24[0]?.value !== 0) {
    throw new Error(`${label}: campo 24 divergente da variante.`);
  }
  if (!Buffer.from(singleBytes(sticker, STICKER_AUDIO_FIELD, label)).equals(Buffer.from(audio))) throw new Error(`${label}: áudio divergente no envelope.`);
  if (findAllFields(parseRawFields(inner), MESSAGE_STICKER_FIELD).length !== 1) throw new Error(`${label}: Message interno inválido.`);
  return sticker;
}

export function hasTopLevelField(encoded: Uint8Array, field: number): boolean {
  return findAllFields(parseRawFields(encoded), field).length > 0;
}
