export type RawField = { field: number; wire: number; payload?: Uint8Array; value?: number };

function readVarint(buffer: Uint8Array, offset: number): { value: number; offset: number } {
  let value = 0;
  let shift = 0;
  while (offset < buffer.length && shift <= 49) {
    const byte = buffer[offset++]!;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return { value, offset };
    shift += 7;
  }
  throw new Error('Varint protobuf inválido.');
}

export function parseRawFields(buffer: Uint8Array): RawField[] {
  const fields: RawField[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    const tag = readVarint(buffer, offset); offset = tag.offset;
    const field = tag.value >>> 3;
    const wire = tag.value & 7;
    if (!field) throw new Error('Campo protobuf inválido.');
    if (wire === 0) { const varint = readVarint(buffer, offset); offset = varint.offset; fields.push({ field, wire, value: varint.value }); continue; }
    if (wire === 1) { offset += 8; fields.push({ field, wire }); continue; }
    if (wire === 5) { offset += 4; fields.push({ field, wire }); continue; }
    if (wire !== 2) throw new Error(`Wire type protobuf não suportado: ${wire}.`);
    const length = readVarint(buffer, offset); offset = length.offset;
    const end = offset + length.value;
    if (end > buffer.length) throw new Error('Campo protobuf truncado.');
    fields.push({ field, wire, payload: buffer.slice(offset, end) });
    offset = end;
  }
  return fields;
}

export function findAllFields(fields: RawField[], field: number): RawField[] {
  return fields.filter((item) => item.field === field);
}

export function findBytesField(fields: RawField[], field: number): Uint8Array | undefined {
  return fields.find((item) => item.field === field && item.wire === 2)?.payload;
}

