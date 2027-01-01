import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";

import {
  ApkValidationError,
  DEFAULT_APK_LIMIT_BYTES,
  inspectApkBytes,
  inspectApkFile,
} from "../../src/lib/apk/apk-inspector.js";

const STRINGS = [
  "manifest",
  "package",
  "com.example.app",
  "versionCode",
  "versionName",
  "1.2.3",
  "uses-sdk",
  "minSdkVersion",
  "targetSdkVersion",
];

function write16(view, offset, value) {
  view.setUint16(offset, value, true);
}
function write32(view, offset, value) {
  view.setUint32(offset, value >>> 0, true);
}
function writeLength8(value) {
  if (value < 0x80) return [value];
  return [(value >>> 8) | 0x80, value & 0xff];
}

function makeStringPool(strings) {
  const encoded = [];
  const offsets = [];
  let dataLength = 0;

  for (const value of strings) {
    const bytes = strToU8(value);
    const data = [
      ...writeLength8(value.length),
      ...writeLength8(bytes.length),
      ...bytes,
      0,
    ];
    offsets.push(dataLength);
    encoded.push(...data);
    dataLength += data.length;
  }

  const headerSize = 28;
  const stringsStart = headerSize + strings.length * 4;
  const chunkSize = stringsStart + dataLength;
  const bytes = new Uint8Array(chunkSize);
  const view = new DataView(bytes.buffer);

  write16(view, 0, 0x0001);
  write16(view, 2, headerSize);
  write32(view, 4, chunkSize);
  write32(view, 8, strings.length);
  write32(view, 12, 0);
  write32(view, 16, 0x00000100);
  write32(view, 20, stringsStart);
  write32(view, 24, 0);

  offsets.forEach((offset, index) => write32(view, headerSize + index * 4, offset));
  bytes.set(encoded, stringsStart);
  return bytes;
}

function makeStartElement(nameIndex, attributes = []) {
  const headerSize = 16;
  const extensionSize = 20;
  const attributeSize = 20;
  const chunkSize = headerSize + extensionSize + attributes.length * attributeSize;
  const bytes = new Uint8Array(chunkSize);
  const view = new DataView(bytes.buffer);

  write16(view, 0, 0x0102);
  write16(view, 2, headerSize);
  write32(view, 4, chunkSize);
  write32(view, 8, 1);
  write32(view, 12, 0xffffffff);
  write32(view, 16, 0xffffffff);
  write32(view, 20, nameIndex);
  write16(view, 24, extensionSize);
  write16(view, 26, attributeSize);
  write16(view, 28, attributes.length);
  write16(view, 30, 0);
  write16(view, 32, 0);
  write16(view, 34, 0);

  attributes.forEach((attribute, index) => {
    const offset = headerSize + extensionSize + index * attributeSize;
    write32(view, offset, 0xffffffff);
    write32(view, offset + 4, attribute.nameIndex);
    write32(view, offset + 8, attribute.rawIndex ?? 0xffffffff);
    write16(view, offset + 12, 8);
    bytes[offset + 14] = 0;
    bytes[offset + 15] = attribute.type;
    write32(view, offset + 16, attribute.data);
  });

  return bytes;
}

function makeManifest() {
  const stringPool = makeStringPool(STRINGS);
  const manifest = makeStartElement(0, [
    { nameIndex: 1, type: 0x03, data: 2 },
    { nameIndex: 3, type: 0x10, data: 42 },
    { nameIndex: 4, type: 0x03, data: 5 },
  ]);
  const sdk = makeStartElement(6, [
    { nameIndex: 7, type: 0x10, data: 23 },
    { nameIndex: 8, type: 0x10, data: 35 },
  ]);

  const size = 8 + stringPool.length + manifest.length + sdk.length;
  const result = new Uint8Array(size);
  const view = new DataView(result.buffer);
  write16(view, 0, 0x0003);
  write16(view, 2, 8);
  write32(view, 4, size);

  let cursor = 8;
  result.set(stringPool, cursor);
  cursor += stringPool.length;
  result.set(manifest, cursor);
  cursor += manifest.length;
  result.set(sdk, cursor);
  return result;
}

function makeApk(manifest = makeManifest()) {
  return zipSync({
    "AndroidManifest.xml": manifest,
    "classes.dex": strToU8("dex-test-data"),
    "resources.arsc": strToU8("resource-test-data"),
  });
}

test("extracts the package name, version and SDK levels from a valid APK", () => {
  const result = inspectApkBytes(makeApk(), { fileName: "demo.apk" });

  assert.equal(result.valid, true);
  assert.equal(result.packageName, "com.example.app");
  assert.equal(result.versionCode, 42);
  assert.equal(result.versionName, "1.2.3");
  assert.equal(result.minSdkVersion, 23);
  assert.equal(result.targetSdkVersion, 35);
});

test("rejects AAB files for direct Android device installation", () => {
  assert.throws(
    () => inspectApkBytes(makeApk(), { fileName: "demo.aab" }),
    { code: "APK_NOT_INSTALLABLE" },
  );
});

test("rejects a file whose name looks like APK but is not ZIP", () => {
  assert.throws(
    () => inspectApkBytes(strToU8("not a real apk"), { fileName: "fake.apk" }),
    { code: "APK_NOT_ZIP" },
  );
});

test("rejects a ZIP archive without AndroidManifest.xml", () => {
  const fake = zipSync({ "classes.dex": strToU8("dex") });
  assert.throws(
    () => inspectApkBytes(fake, { fileName: "missing-manifest.apk" }),
    { code: "APK_MANIFEST_MISSING" },
  );
});

test("rejects corrupt or oversized files before parsing them", () => {
  assert.throws(
    () => inspectApkBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
      fileName: "oversize.apk",
      maxSizeBytes: 3,
    }),
    { code: "APK_TOO_LARGE" },
  );
  assert.throws(
    () => inspectApkBytes(new Uint8Array(), { fileName: "empty.apk" }),
    { code: "APK_EMPTY" },
  );
});

test("rejects a non-binary Android manifest", () => {
  const fake = makeApk(strToU8("<manifest package='com.example.app'/>"));
  assert.throws(
    () => inspectApkBytes(fake, { fileName: "plain-xml.apk" }),
    { code: "APK_MANIFEST_NOT_BINARY_XML" },
  );
});

test("rejects a manifest whose ZIP CRC-32 does not match the central directory", () => {
  const apk = makeApk();
  const view = new DataView(apk.buffer, apk.byteOffset, apk.byteLength);
  const decoder = new TextDecoder();
  let changed = false;

  for (let offset = 0; offset <= apk.byteLength - 46; offset += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const nameStart = offset + 46;
    const name = decoder.decode(apk.subarray(nameStart, nameStart + nameLength));
    if (name !== "AndroidManifest.xml") {
      offset += 45 + nameLength + extraLength + commentLength;
      continue;
    }
    write32(view, offset + 16, view.getUint32(offset + 16, true) ^ 1);
    changed = true;
    break;
  }

  assert.equal(changed, true, "the test archive must contain the Android manifest entry");
  assert.throws(() => inspectApkBytes(apk, { fileName: "tampered.apk" }), {
    code: "APK_CHECKSUM_MISMATCH",
  });
});
test("rejects a manifest with an invalid package id", () => {
  const strings = [...STRINGS];
  strings[2] = "bad package";
  const badManifest = (() => {
    const pool = makeStringPool(strings);
    const root = makeStartElement(0, [
      { nameIndex: 1, type: 0x03, data: 2 },
    ]);
    const output = new Uint8Array(8 + pool.length + root.length);
    const view = new DataView(output.buffer);
    write16(view, 0, 0x0003);
    write16(view, 2, 8);
    write32(view, 4, output.length);
    output.set(pool, 8);
    output.set(root, 8 + pool.length);
    return output;
  })();

  assert.throws(
    () => inspectApkBytes(makeApk(badManifest), { fileName: "bad-package.apk" }),
    { code: "APK_PACKAGE_INVALID" },
  );
});

test("can inspect browser File-like objects and applies the configured size limit", async () => {
  const apk = makeApk();
  const file = {
    name: "selected.apk",
    size: apk.byteLength,
    arrayBuffer: async () => apk.buffer.slice(apk.byteOffset, apk.byteOffset + apk.byteLength),
  };
  const result = await inspectApkFile(file);
  assert.equal(result.packageName, "com.example.app");

  await assert.rejects(
    () => inspectApkFile(file, { maxSizeBytes: 1 }),
    { code: "APK_TOO_LARGE" },
  );
});

test("uses the established 150 MB upload limit by default", () => {
  assert.equal(DEFAULT_APK_LIMIT_BYTES, 150 * 1024 * 1024);
});
