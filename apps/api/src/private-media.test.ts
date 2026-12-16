import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_MEDIA_BYTES, PrivateMediaVault } from "./private-media.js";

const actor = { tenantId: "10000000-0000-4000-8000-000000000001",
  objectId: "20000000-0000-4000-8000-000000000001", roles: ["Operations"] };
const tracking = "30000000-0000-4000-8000-000000000001";
const roots: string[] = [];

async function fixture(now?: () => number) {
  const root = resolve(".private", `vault-test-${randomUUID()}`);
  roots.push(root);
  return { root, vault: await PrivateMediaVault.open(root, now) };
}
async function png() {
  return sharp({ create: { width: 3, height: 2, channels: 3, background: "red" } }).png().toBuffer();
}
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true }))); });

describe("private photo vault", () => {
  it("strips EXIF/GPS, auto-orients and persists only JPEG plus reusable private key", async () => {
    const { vault, root } = await fixture();
    const image = await sharp(await png()).withMetadata({ orientation: 6,
      exif: { IFD0: { Artist: "private-name" }, IFD3: { GPSLatitudeRef: "N" } } }).jpeg().toBuffer();
    const result = await vault.stage(image, "image/jpeg", actor, tracking);
    const bytes = await vault.readReference(result.reference);
    const metadata = await sharp(bytes).metadata();
    expect(metadata).toMatchObject({ format: "jpeg", width: 2, height: 3 });
    expect(metadata.exif).toBeUndefined();
    expect(metadata.xmp).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect(bytes.includes(Buffer.from("private-name"))).toBe(false);
    expect(await readdir(root)).toEqual(expect.arrayContaining([".signing-key", `${result.id}.jpg`]));
    expect((await readdir(root)).length).toBe(2);
    const reopened = await PrivateMediaVault.open(root);
    expect(reopened.authorizeDraft(result.id, result.ticket, actor)).toBe(tracking);
    expect(await reopened.readReference(result.reference)).toEqual(bytes);
    expect(await readFile(join(root, ".signing-key"))).toHaveLength(32);
  });

  it("binds tickets to actor, tenant, draft and parcel, rejects forgery and expiry without deleting", async () => {
    let now = Date.now();
    const { vault, root } = await fixture(() => now);
    const result = await vault.stage(await png(), "image/png", actor, tracking);
    expect(vault.authorizeDraft(result.id, result.ticket, actor)).toBe(tracking);
    expect(() => vault.authorizeDraft(result.id, result.ticket, { ...actor, objectId: tracking })).toThrow();
    expect(() => vault.authorizeDraft(result.id, result.ticket, { ...actor, tenantId: tracking })).toThrow();
    expect(() => vault.authorizeDraft(randomUUID(), result.ticket, actor)).toThrow();
    const [payload, signature] = result.ticket.split(".");
    const claims = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8"));
    claims.trackingNumber = actor.objectId;
    const forged = `${Buffer.from(JSON.stringify(claims)).toString("base64url")}.${signature}`;
    expect(() => vault.authorizeDraft(result.id, forged, actor)).toThrow();
    expect(() => vault.authorizeDraft(result.id, `${payload}.${"A".repeat(43)}`, actor)).toThrow();
    now += 15 * 60_000;
    expect(() => vault.authorizeDraft(result.id, result.ticket, actor)).toThrow();
    expect(await readdir(root)).toContain(`${result.id}.jpg`);
  });

  it("rejects foreign or corrupt signing keys instead of replacing them", async () => {
    const { root } = await fixture();
    await writeFile(join(root, ".signing-key"), "corrupt");
    await expect(PrivateMediaVault.open(root)).rejects.toThrow("Invalid private media signing key");
    expect(await readFile(join(root, ".signing-key"), "utf8")).toBe("corrupt");
  });

  it("rejects MIME disguise, corrupt allowed signatures, oversized bytes and excessive decoded pixels", async () => {
    const { vault, root } = await fixture();
    await expect(vault.stage(await png(), "image/jpeg", actor, tracking)).rejects.toMatchObject({ status: 415 });
    await expect(vault.stage(Buffer.from("<svg/>"), "image/png", actor, tracking)).rejects.toMatchObject({ status: 415 });
    await expect(vault.stage(Buffer.from([0xff, 0xd8, 0xff, 0, 0]), "image/jpeg", actor, tracking))
      .rejects.toMatchObject({ status: 422 });
    await expect(vault.stage(Buffer.alloc(MAX_MEDIA_BYTES + 1), "image/png", actor, tracking))
      .rejects.toMatchObject({ status: 413 });
    const large = await sharp({ create: { width: 5000, height: 4001, channels: 3, background: "white" } }).png().toBuffer();
    await expect(vault.stage(large, "image/png", actor, tracking)).rejects.toMatchObject({ status: 413 });
    expect(await readdir(root)).toEqual([".signing-key"]);
  });

  it("accepts WebP stills but refuses animated/multipage WebP", async () => {
    const { vault } = await fixture();
    const still = await sharp(await png()).webp().toBuffer();
    await expect(vault.stage(still, "image/webp", actor, tracking)).resolves.toMatchObject({ outcome: "staged" });
    const pixels = Buffer.alloc(2 * 4 * 3);
    for (let index = 0; index < 8; index++) pixels[index * 3 + (index < 4 ? 0 : 2)] = 255;
    const animated = await sharp(pixels, { raw: { width: 2, height: 4, pageHeight: 2, channels: 3 } })
      .webp({ loop: 0, delay: [100, 100] }).toBuffer();
    expect((await sharp(animated, { animated: true }).metadata()).pages).toBe(2);
    await expect(vault.stage(animated, "image/webp", actor, tracking)).rejects.toMatchObject({ status: 422 });
  });

  it("refuses APNG even when the decoder reports only its first frame", async () => {
    const { vault } = await fixture();
    const image = await png();
    function chunk(type: string, data: Buffer) {
      const body = Buffer.concat([Buffer.from(type), data]);
      let crc = 0xffffffff;
      for (const byte of body) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      }
      const size = Buffer.alloc(4);
      size.writeUInt32BE(data.length);
      const checksum = Buffer.alloc(4);
      checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
      return Buffer.concat([size, body, checksum]);
    }
    const animationControl = Buffer.alloc(8);
    animationControl.writeUInt32BE(2);
    function frame(sequence: number) {
      const control = Buffer.alloc(26);
      control.writeUInt32BE(sequence);
      control.writeUInt32BE(3, 4);
      control.writeUInt32BE(2, 8);
      control.writeUInt16BE(1, 20);
      control.writeUInt16BE(10, 22);
      return chunk("fcTL", control);
    }
    const imageChunks: Buffer[] = [];
    for (let offset = 8; offset + 12 <= image.length;) {
      const size = image.readUInt32BE(offset);
      if (image.toString("ascii", offset + 4, offset + 8) === "IDAT") {
        imageChunks.push(image.subarray(offset + 8, offset + 8 + size));
      }
      offset += size + 12;
    }
    const frameData = Buffer.alloc(4);
    frameData.writeUInt32BE(2);
    const animated = Buffer.concat([image.subarray(0, 33), chunk("acTL", animationControl), frame(0),
      chunk("IDAT", Buffer.concat(imageChunks)), frame(1),
      chunk("fdAT", Buffer.concat([frameData, ...imageChunks])), chunk("IEND", Buffer.alloc(0))]);
    expect((await sharp(animated).metadata()).format).toBe("png");
    await expect(vault.stage(animated, "image/png", actor, tracking)).rejects.toMatchObject({ status: 422 });
  });

  it("does not follow arbitrary paths/URLs or read nonregular owned files", async () => {
    const { vault, root } = await fixture();
    for (const reference of ["https://example.test/a.jpg", "..\\secret", "private-media:v1:..\\secret"]) {
      await expect(vault.readReference(reference)).rejects.toMatchObject({ status: 409 });
    }
    const id = randomUUID();
    await mkdir(join(root, `${id}.jpg`));
    await expect(vault.readReference(`private-media:v1:${id}`)).rejects.toThrow("Unsafe private media file");
  });

  it("refuses a symlink/junction masquerading as an owned media file or vault root", async () => {
    const { vault, root } = await fixture();
    const directory = join(root, "linked-directory");
    await mkdir(directory);
    const id = randomUUID();
    const link = join(root, `${id}.jpg`);
    await symlink(directory, link, "junction");
    await expect(vault.readReference(`private-media:v1:${id}`)).rejects.toThrow("Unsafe private media file");
    await expect(PrivateMediaVault.open(link)).rejects.toThrow("Unsafe media root");
  });
});
