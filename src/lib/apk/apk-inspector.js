import { inflateSync } from "fflate";

export const DEFAULT_APK_LIMIT_BYTES = 150 * 1024 * 1024;
export const MAX_MANIFEST_BYTES = 5 * 1024 * 1024;
const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_SIGNATURE = 0x02014b50;
const ZIP_LOCAL_SIGNATURE = 0x04034b50;
const ANDROID_XML_TYPE = 0x0003;
const STRING_POOL_TYPE = 0x0001;
const START_ELEMENT_TYPE = 0x0102;
const UTF8_FLAG = 0x00000100;
const INVALID_INDEX = 0xffffffff;

// CRC-32/ISO-HDLC for ZIP entry integrity; implemented locally because
// fflate exposes DEFLATE helpers but not a crc32 named export.
const CRC32_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let current = value;
  for (let bit = 0; bit < 8; bit += 1) {
    current = (current & 1) ? (0xedb88320 ^ (current >>> 1)) : (current >>> 1);
  }
  return current >>> 0;
});

function crc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) {
    checksum = CRC32_TABLE[(checksum ^ byte) & 0xff] ^ (checksum >>> 8);
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

export class ApkValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ApkValidationError";
    this.code = code;
  }
}

function invalid(code, message) {
  throw new ApkValidationError(code, message);
}

function viewOf(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function assertRange(bytes, start, length, code = "APK_CORRUPT_ARCHIVE") {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(length) ||
    start < 0 ||
    length < 0 ||
    start + length > bytes.byteLength
  ) {
    invalid(code, "El archivo APK está dañado o incompleto.");
  }
}

function findEndOfCentralDirectory(bytes) {
  const view = viewOf(bytes);
  const minimum = Math.max(0, bytes.byteLength - 22 - 0xffff);

  for (let offset = bytes.byteLength - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) !== ZIP_EOCD_SIGNATURE) continue;

    const commentLength = view.getUint16(offset + 20, true);
    if (offset + 22 + commentLength !== bytes.byteLength) continue;

    return offset;
  }

  invalid("APK_NOT_ZIP", "El archivo no contiene una estructura ZIP válida.");
}

function findManifestEntry(bytes) {
  const view = viewOf(bytes);
  const eocdOffset = findEndOfCentralDirectory(bytes);

  assertRange(bytes, eocdOffset, 22);
  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const centralDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralSize = view.getUint32(eocdOffset + 12, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);

  if (
    diskNumber !== 0 ||
    centralDisk !== 0 ||
    entriesOnDisk !== totalEntries ||
    totalEntries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    invalid("APK_UNSUPPORTED_ZIP", "El APK usa una variante ZIP no compatible.");
  }

  assertRange(bytes, centralOffset, centralSize);
  if (centralOffset + centralSize > eocdOffset) {
    invalid("APK_CORRUPT_ARCHIVE", "La tabla ZIP del APK está dañada.");
  }

  let cursor = centralOffset;
  let manifestEntry = null;

  for (let index = 0; index < totalEntries; index += 1) {
    assertRange(bytes, cursor, 46);
    if (view.getUint32(cursor, true) !== ZIP_CENTRAL_SIGNATURE) {
      invalid("APK_CORRUPT_ARCHIVE", "La tabla ZIP del APK está dañada.");
    }

    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const expectedCrc32 = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const recordLength = 46 + nameLength + extraLength + commentLength;

    assertRange(bytes, cursor, recordLength);
    const fileNameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    const fileName = new TextDecoder().decode(fileNameBytes);

    if (fileName === "AndroidManifest.xml") {
      if (manifestEntry) {
        invalid("APK_DUPLICATE_MANIFEST", "El APK contiene más de un manifiesto Android.");
      }
      manifestEntry = {
        flags,
        compressionMethod,
        expectedCrc32,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      };
    }

    cursor += recordLength;
  }

  if (cursor !== centralOffset + centralSize) {
    invalid("APK_CORRUPT_ARCHIVE", "La tabla ZIP del APK tiene un tamaño inconsistente.");
  }

  if (!manifestEntry) {
    invalid("APK_MANIFEST_MISSING", "No se encontró AndroidManifest.xml en el archivo.");
  }

  return manifestEntry;
}

function extractManifest(bytes, entry) {
  const view = viewOf(bytes);

  if ((entry.flags & 0x0001) !== 0) {
    invalid("APK_ENCRYPTED", "El APK contiene entradas cifradas no compatibles.");
  }

  if (entry.uncompressedSize > MAX_MANIFEST_BYTES) {
    invalid("APK_MANIFEST_TOO_LARGE", "El manifiesto Android supera el límite permitido.");
  }

  assertRange(bytes, entry.localHeaderOffset, 30);
  if (view.getUint32(entry.localHeaderOffset, true) !== ZIP_LOCAL_SIGNATURE) {
    invalid("APK_CORRUPT_ARCHIVE", "La cabecera de AndroidManifest.xml está dañada.");
  }

  const localNameLength = view.getUint16(entry.localHeaderOffset + 26, true);
  const localExtraLength = view.getUint16(entry.localHeaderOffset + 28, true);
  const dataOffset = entry.localHeaderOffset + 30 + localNameLength + localExtraLength;
  assertRange(bytes, dataOffset, entry.compressedSize);

  const compressed = bytes.subarray(dataOffset, dataOffset + entry.compressedSize);
  let manifest;

  try {
    if (entry.compressionMethod === 0) {
      manifest = compressed.slice();
    } else if (entry.compressionMethod === 8) {
      // The ZIP directory declares the uncompressed size. Supplying a fixed
      // output buffer bounds memory even if a hostile APK is a DEFLATE bomb.
      manifest = inflateSync(compressed, { out: new Uint8Array(entry.uncompressedSize) });
    } else {
      invalid("APK_UNSUPPORTED_COMPRESSION", "El APK usa un método de compresión no compatible.");
    }
  } catch (error) {
    if (error instanceof ApkValidationError) throw error;
    invalid("APK_MANIFEST_DECOMPRESSION_FAILED", "No se pudo leer el manifiesto Android.");
  }

  if (manifest.byteLength !== entry.uncompressedSize) {
    invalid("APK_CORRUPT_MANIFEST", "El tamaño del manifiesto Android no coincide.");
  }

  if ((crc32(manifest) >>> 0) !== entry.expectedCrc32) {
    invalid("APK_CHECKSUM_MISMATCH", "La comprobación de integridad del manifiesto falló.");
  }

  return manifest;
}

function readLength8(bytes, view, offset) {
  assertRange(bytes, offset, 1, "APK_INVALID_MANIFEST");
  const first = bytes[offset];
  if ((first & 0x80) === 0) return { length: first, next: offset + 1 };

  assertRange(bytes, offset, 2, "APK_INVALID_MANIFEST");
  return {
    length: ((first & 0x7f) << 8) | bytes[offset + 1],
    next: offset + 2,
  };
}

function readLength16(bytes, view, offset) {
  assertRange(bytes, offset, 2, "APK_INVALID_MANIFEST");
  const first = view.getUint16(offset, true);
  if ((first & 0x8000) === 0) return { length: first, next: offset + 2 };

  assertRange(bytes, offset, 4, "APK_INVALID_MANIFEST");
  return {
    length: ((first & 0x7fff) << 16) | view.getUint16(offset + 2, true),
    next: offset + 4,
  };
}

function parseStringPool(bytes, chunkOffset, chunkSize, headerSize) {
  const view = viewOf(bytes);
  if (headerSize < 28 || chunkSize < headerSize) {
    invalid("APK_INVALID_MANIFEST", "La tabla de cadenas del manifiesto no es válida.");
  }

  const stringCount = view.getUint32(chunkOffset + 8, true);
  const flags = view.getUint32(chunkOffset + 16, true);
  const stringsStart = view.getUint32(chunkOffset + 20, true);
  const offsetsStart = chunkOffset + headerSize;
  const isUtf8 = (flags & UTF8_FLAG) !== 0;

  if (stringCount > 100000) {
    invalid("APK_INVALID_MANIFEST", "El manifiesto contiene demasiadas cadenas.");
  }

  assertRange(bytes, offsetsStart, stringCount * 4, "APK_INVALID_MANIFEST");
  if (stringsStart < headerSize || stringsStart > chunkSize) {
    invalid("APK_INVALID_MANIFEST", "La tabla de cadenas del manifiesto está dañada.");
  }

  const stringDataStart = chunkOffset + stringsStart;
  const stringDataEnd = chunkOffset + chunkSize;
  const strings = [];

  for (let index = 0; index < stringCount; index += 1) {
    const relativeOffset = view.getUint32(offsetsStart + index * 4, true);
    const stringOffset = stringDataStart + relativeOffset;
    if (stringOffset < stringDataStart || stringOffset >= stringDataEnd) {
      invalid("APK_INVALID_MANIFEST", "Un desplazamiento de cadena está fuera del manifiesto.");
    }

    if (isUtf8) {
      const utf16Length = readLength8(bytes, view, stringOffset);
      const utf8Length = readLength8(bytes, view, utf16Length.next);
      const start = utf8Length.next;
      assertRange(bytes, start, utf8Length.length, "APK_INVALID_MANIFEST");
      if (start + utf8Length.length > stringDataEnd) {
        invalid("APK_INVALID_MANIFEST", "Una cadena UTF-8 está truncada.");
      }
      strings.push(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(start, start + utf8Length.length)));
    } else {
      const utf16Length = readLength16(bytes, view, stringOffset);
      const byteLength = utf16Length.length * 2;
      assertRange(bytes, utf16Length.next, byteLength, "APK_INVALID_MANIFEST");
      if (utf16Length.next + byteLength > stringDataEnd) {
        invalid("APK_INVALID_MANIFEST", "Una cadena UTF-16 está truncada.");
      }
      strings.push(new TextDecoder("utf-16le", { fatal: true }).decode(bytes.subarray(utf16Length.next, utf16Length.next + byteLength)));
    }
  }

  return strings;
}

function getString(strings, index) {
  if (index === INVALID_INDEX) return null;
  if (!Number.isInteger(index) || index < 0 || index >= strings.length) {
    invalid("APK_INVALID_MANIFEST", "El manifiesto contiene una referencia a cadena no válida.");
  }
  return strings[index];
}

function parseAttribute(bytes, view, offset, strings) {
  const nameIndex = view.getUint32(offset + 4, true);
  const rawValueIndex = view.getUint32(offset + 8, true);
  const type = bytes[offset + 15];
  const data = view.getUint32(offset + 16, true);

  let value = getString(strings, rawValueIndex);
  if (value === null) {
    if (type === 0x03) value = getString(strings, data);
    else if (type >= 0x10 && type <= 0x1f) value = data;
  }

  return {
    name: getString(strings, nameIndex),
    value,
    type,
    data,
  };
}

function parseManifestXml(bytes) {
  const view = viewOf(bytes);
  assertRange(bytes, 0, 8, "APK_INVALID_MANIFEST");

  if (view.getUint16(0, true) !== ANDROID_XML_TYPE) {
    invalid("APK_MANIFEST_NOT_BINARY_XML", "AndroidManifest.xml no tiene el formato binario Android esperado.");
  }

  const documentHeaderSize = view.getUint16(2, true);
  const documentSize = view.getUint32(4, true);
  if (documentHeaderSize < 8 || documentSize > bytes.byteLength || documentSize < documentHeaderSize) {
    invalid("APK_INVALID_MANIFEST", "La cabecera de AndroidManifest.xml no es válida.");
  }

  let cursor = documentHeaderSize;
  let strings = null;
  let manifestAttributes = null;
  let sdkAttributes = null;

  while (cursor < documentSize) {
    assertRange(bytes, cursor, 8, "APK_INVALID_MANIFEST");
    const type = view.getUint16(cursor, true);
    const headerSize = view.getUint16(cursor + 2, true);
    const chunkSize = view.getUint32(cursor + 4, true);

    if (headerSize < 8 || chunkSize < headerSize || cursor + chunkSize > documentSize) {
      invalid("APK_INVALID_MANIFEST", "El manifiesto contiene un bloque inválido.");
    }

    if (type === STRING_POOL_TYPE) {
      strings = parseStringPool(bytes, cursor, chunkSize, headerSize);
    } else if (type === START_ELEMENT_TYPE) {
      if (!strings || headerSize < 16 || chunkSize < 36) {
        invalid("APK_INVALID_MANIFEST", "El manifiesto contiene un elemento sin tabla de cadenas.");
      }

      const extensionOffset = cursor + 16;
      const elementName = getString(strings, view.getUint32(extensionOffset + 4, true));
      const attributeStart = view.getUint16(extensionOffset + 8, true);
      const attributeSize = view.getUint16(extensionOffset + 10, true);
      const attributeCount = view.getUint16(extensionOffset + 12, true);
      const attributesOffset = extensionOffset + attributeStart;

      if (attributeSize < 20 || attributeCount > 1000) {
        invalid("APK_INVALID_MANIFEST", "Los atributos del manifiesto no son válidos.");
      }
      assertRange(bytes, attributesOffset, attributeCount * attributeSize, "APK_INVALID_MANIFEST");
      if (attributesOffset + attributeCount * attributeSize > cursor + chunkSize) {
        invalid("APK_INVALID_MANIFEST", "Los atributos del manifiesto exceden su bloque.");
      }

      const attributes = {};
      for (let index = 0; index < attributeCount; index += 1) {
        const attribute = parseAttribute(
          bytes,
          view,
          attributesOffset + index * attributeSize,
          strings,
        );
        if (attribute.name) attributes[attribute.name] = attribute.value;
      }

      if (elementName === "manifest") manifestAttributes = attributes;
      if (elementName === "uses-sdk") sdkAttributes = attributes;
    }

    cursor += chunkSize;
  }

  if (!manifestAttributes) {
    invalid("APK_MANIFEST_INVALID_ROOT", "No se encontró el elemento manifest del APK.");
  }

  const packageName = manifestAttributes.package;
  if (
    typeof packageName !== "string" ||
    !/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+$/.test(packageName)
  ) {
    invalid("APK_PACKAGE_INVALID", "El identificador de paquete Android no es válido.");
  }

  const asInteger = (value) => {
    if (Number.isInteger(value)) return value;
    if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
    return null;
  };

  return {
    packageName,
    versionName: typeof manifestAttributes.versionName === "string" ? manifestAttributes.versionName : null,
    versionCode: asInteger(manifestAttributes.versionCode),
    versionCodeMajor: asInteger(manifestAttributes.versionCodeMajor),
    minSdkVersion: sdkAttributes ? asInteger(sdkAttributes.minSdkVersion) : null,
    targetSdkVersion: sdkAttributes ? asInteger(sdkAttributes.targetSdkVersion) : null,
  };
}

/**
 * Inspect an APK supplied as bytes. This parses the APK's ZIP directory,
 * validates the Android manifest checksum, and extracts basic manifest data.
 * It is not malware scanning or Android signature verification.
 */
export function inspectApkBytes(input, {
  fileName = "application.apk",
  maxSizeBytes = DEFAULT_APK_LIMIT_BYTES,
} = {}) {
  const bytes = input instanceof Uint8Array
    ? input
    : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : null;

  if (!bytes) {
    invalid("APK_INVALID_INPUT", "Se esperaba un archivo binario para inspeccionar.");
  }

  if (typeof fileName !== "string" || !fileName.toLowerCase().endsWith(".apk")) {
    invalid("APK_NOT_INSTALLABLE", "Solo se pueden ejecutar archivos APK; un AAB necesita conversión previa.");
  }

  if (!Number.isInteger(maxSizeBytes) || maxSizeBytes <= 0) {
    throw new TypeError("maxSizeBytes must be a positive integer.");
  }

  if (bytes.byteLength === 0) {
    invalid("APK_EMPTY", "El archivo APK está vacío.");
  }

  if (bytes.byteLength > maxSizeBytes) {
    invalid("APK_TOO_LARGE", "El archivo APK supera el límite de tamaño permitido.");
  }

  assertRange(bytes, 0, 4);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    invalid("APK_NOT_ZIP", "El archivo no comienza con la firma ZIP de un APK.");
  }

  const entry = findManifestEntry(bytes);
  const manifest = extractManifest(bytes, entry);
  const metadata = parseManifestXml(manifest);

  return {
    valid: true,
    fileName,
    sizeBytes: bytes.byteLength,
    ...metadata,
  };
}

export async function inspectApkFile(file, options = {}) {
  if (!file || typeof file.arrayBuffer !== "function") {
    invalid("APK_INVALID_INPUT", "Se esperaba un archivo seleccionable válido.");
  }

  const fileName = options.fileName || file.name;
  const maxSizeBytes = options.maxSizeBytes ?? DEFAULT_APK_LIMIT_BYTES;

  if (Number.isFinite(file.size) && file.size > maxSizeBytes) {
    invalid("APK_TOO_LARGE", "El archivo APK supera el límite de tamaño permitido.");
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  return inspectApkBytes(bytes, { fileName, maxSizeBytes });
}
