import { findBytesField, parseRawFields } from './protobuf.ts';

export const STICKER_AUDIO_FIELD = 26;
export const STICKER_AUDIO_TAG = (STICKER_AUDIO_FIELD << 3) | 2;
const MESSAGE_STICKER_FIELD = 26;

type ProtoNamespace = { Message: any };

export async function withStickerAudio<T>(proto: ProtoNamespace, stickerHash: Uint8Array, audioBytes: Uint8Array, action: () => Promise<T> | T): Promise<T> {
  const encoder = proto.Message.StickerMessage;
  const original = encoder.encode;
  encoder.encode = function patched(message: any, writer?: any) {
    const result = original.call(this, message, writer);
    if (message?.fileSha256 && Buffer.from(message.fileSha256).equals(Buffer.from(stickerHash))) result.uint32(STICKER_AUDIO_TAG).bytes(audioBytes);
    return result;
  };
  try { return await action(); }
  finally { encoder.encode = original; }
}

export function embeddedAudioSize(encodedMessage: Uint8Array): number | null {
  const sticker = findBytesField(parseRawFields(encodedMessage), MESSAGE_STICKER_FIELD);
  if (!sticker) return null;
  return findBytesField(parseRawFields(sticker), STICKER_AUDIO_FIELD)?.length ?? null;
}

function varint(value: number): Buffer {
  const bytes: number[] = [];
  do { const next = value & 0x7f; value = Math.floor(value / 128); bytes.push(value ? next | 0x80 : next); } while (value);
  return Buffer.from(bytes);
}

function bytesField(field: number, payload: Uint8Array): Buffer {
  return Buffer.concat([varint((field << 3) | 2), varint(payload.length), Buffer.from(payload)]);
}

class FixtureWriter {
  private chunks: Buffer[] = [];
  uint32(value: number) { this.chunks.push(varint(value)); return this; }
  bytes(payload: Uint8Array) { this.chunks.push(varint(payload.length), Buffer.from(payload)); return this; }
  finish() { return Buffer.concat(this.chunks); }
}

export async function verifyLocalSerialization(): Promise<number> {
  const audioBytes = bytesField(2, Buffer.from('audio/ogg; codecs=opus'));
  const stickerHash = Buffer.alloc(32, 0x11);
  const fixtureProto: ProtoNamespace = { Message: {} };
  fixtureProto.Message.StickerMessage = {
    encode(message: any, writer = new FixtureWriter()) {
      if (message.fileSha256) writer.uint32((2 << 3) | 2).bytes(message.fileSha256);
      return writer;
    },
  };
  fixtureProto.Message.encode = (message: any, writer = new FixtureWriter()) => {
    if (message.stickerMessage) {
      const stickerBytes = fixtureProto.Message.StickerMessage.encode(message.stickerMessage).finish();
      writer.uint32((MESSAGE_STICKER_FIELD << 3) | 2).bytes(stickerBytes);
    }
    return writer;
  };
  const original = fixtureProto.Message.StickerMessage.encode;
  const size = await withStickerAudio(fixtureProto, stickerHash, audioBytes, () => {
    const encodedMessage = fixtureProto.Message.encode({ stickerMessage: { fileSha256: stickerHash } }).finish();
    const embeddedSize = embeddedAudioSize(encodedMessage);
    if (embeddedSize !== audioBytes.length) throw new Error('Falha no teste local de serialização do campo 26.');
    return embeddedSize;
  });
  if (fixtureProto.Message.StickerMessage.encode !== original) throw new Error('O encoder protobuf não foi restaurado após o teste.');
  return size;
}
