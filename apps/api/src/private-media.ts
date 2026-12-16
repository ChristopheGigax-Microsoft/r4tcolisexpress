import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, unlink, writeFile } from "node:fs/promises";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import type { Principal } from "./authentication.js";

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
export const MAX_MEDIA_PIXELS = 20_000_000;
const uuid = z.uuid();
const referencePattern = /^private-media:v1:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
const claimsSchema = z.object({
  version: z.literal(1), id: uuid, trackingNumber: uuid, tenantId: uuid, objectId: uuid,
  expiresAt: z.number().int().positive(),
}).strict();

/** Expected client failures only; filesystem and integrity failures remain server errors. */
export class PrivateMediaProblem extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

function denied(): never {
  throw new PrivateMediaProblem(403, "MEDIA_TICKET_INVALID", "Autorisation temporaire invalide ou expirée.");
}

function imageFormat(bytes: Buffer): "jpeg" | "png" | "webp" | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "png";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  return undefined;
}

/** Checks the signature before decoding; output is an oriented, metadata-free single JPEG. */
async function normalize(bytes: Buffer, contentType: string): Promise<Buffer> {
  if (bytes.length > MAX_MEDIA_BYTES) {
    throw new PrivateMediaProblem(413, "MEDIA_TOO_LARGE", "La photo dépasse 5 Mio.");
  }
  const format = imageFormat(bytes);
  if (!format || contentType !== `image/${format}`) {
    throw new PrivateMediaProblem(415, "MEDIA_FORMAT_INVALID", "Photo JPEG, PNG ou WebP conforme requise.");
  }
  // libvips can expose only the first APNG frame, so metadata.pages alone is insufficient.
  if (format === "png") {
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      if (bytes.toString("ascii", offset + 4, offset + 8) === "acTL") {
        throw new PrivateMediaProblem(422, "MEDIA_IMAGE_INVALID", "Photo fixe à une seule page requise.");
      }
      if (length > bytes.length - offset - 12) break;
      offset += length + 12;
    }
  }
  let output: Buffer;
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_MEDIA_PIXELS, failOn: "warning", animated: true });
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) !== 1) {
      throw new PrivateMediaProblem(422, "MEDIA_IMAGE_INVALID", "Photo fixe à une seule page requise.");
    }
    if (!metadata.width || !metadata.height || metadata.width * metadata.height > MAX_MEDIA_PIXELS) {
      throw new PrivateMediaProblem(413, "MEDIA_PIXELS_EXCEEDED", "La photo dépasse 20 millions de pixels.");
    }
    output = await image.rotate().jpeg({ quality: 85 }).toBuffer();
  } catch (error) {
    if (error instanceof PrivateMediaProblem) throw error;
    if (error instanceof Error && /pixel limit/i.test(error.message)) {
      throw new PrivateMediaProblem(413, "MEDIA_PIXELS_EXCEEDED", "La photo dépasse 20 millions de pixels.");
    }
    throw new PrivateMediaProblem(422, "MEDIA_IMAGE_INVALID", "La photo ne peut pas être décodée.");
  }
  if (output.length > MAX_MEDIA_BYTES) {
    throw new PrivateMediaProblem(413, "MEDIA_TOO_LARGE", "La photo réencodée dépasse 5 Mio.");
  }
  return output;
}

/**
 * Stores only private JPEG content and one signing key, never business metadata.
 * TTL restricts draft access, not retention: orphan/linked files are never automatically deleted.
 * The host must protect the directory with OS ACLs (POSIX modes alone do not secure Windows).
 * Transactional proof consumption and SQL-coordinated cleanup are deliberately not implemented.
 */
export class PrivateMediaVault {
  private constructor(
    private readonly root: string,
    private readonly key: Buffer,
    private readonly now: () => number,
  ) {}

  /** Initializes a private, non-served local directory; reuses its exclusive-created 256-bit key. */
  static async open(root: string, now: () => number = Date.now): Promise<PrivateMediaVault> {
    const absolute = resolve(root);
    await mkdir(absolute, { recursive: true, mode: 0o700 });
    const info = await lstat(absolute);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Unsafe media root");
    const canonical = await realpath(absolute);
    const keyPath = join(canonical, ".signing-key");
    try {
      await writeFile(keyPath, randomBytes(32), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const vault = new PrivateMediaVault(canonical, Buffer.alloc(0), now);
    const key = await vault.readOwned(".signing-key", 32);
    if (key.length !== 32) throw new Error("Invalid private media signing key");
    return new PrivateMediaVault(canonical, key, now);
  }

  /**
   * Validates/reencodes before exclusive creation. Confirmation means staging only, never delivery.
   * Returned ticket is actor/parcel/draft-bound and must be transported in a header, never a URL.
   */
  async stage(bytes: Buffer, contentType: string, actor: Principal, trackingNumber: string) {
    const normalized = await normalize(bytes, contentType);
    const id = randomUUID();
    const expiresAt = this.now() + 15 * 60_000;
    const claims = claimsSchema.parse({ version: 1, id, trackingNumber,
      tenantId: actor.tenantId, objectId: actor.objectId, expiresAt });
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const signature = createHmac("sha256", this.key).update(payload).digest("base64url");
    await writeFile(join(this.root, `${id}.jpg`), normalized, { flag: "wx", mode: 0o600 });
    return { id, reference: `private-media:v1:${id}`, ticket: `${payload}.${signature}`,
      trackingNumber, expiresAt: new Date(expiresAt).toISOString(), outcome: "staged" as const };
  }

  /** Removes a fresh stage only when the caller has confirmed that SQL did not register it. */
  async discardUnregistered(id: string): Promise<void> {
    await unlink(join(this.root, `${uuid.parse(id)}.jpg`));
  }

  /** Checks the staged bytes without exposing credentials. Absence does not invalidate a committed replay. */
  async hasPhoto(id: string): Promise<boolean> {
    try { return (await this.readReference(`private-media:v1:${uuid.parse(id)}`)).length > 0; }
    catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
      throw error;
    }
  }

  /** Verifies before returning the parcel claim; does not read an image or mutate SQL. */
  authorizeDraft(id: string, ticket: string, actor: Principal): string {
    if (!uuid.safeParse(id).success || ticket.length > 2048) return denied();
    const parts = ticket.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1] ||
        !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return denied();
    const expected = createHmac("sha256", this.key).update(parts[0]).digest();
    const supplied = Buffer.from(parts[1], "base64url");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return denied();
    let claims: z.infer<typeof claimsSchema>;
    try { claims = claimsSchema.parse(JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"))); }
    catch { return denied(); }
    if (claims.id !== id || claims.objectId !== actor.objectId || claims.tenantId !== actor.tenantId ||
        claims.expiresAt <= this.now()) return denied();
    return claims.trackingNumber;
  }

  /** Only accepts this vault's opaque reference syntax; callers must first authorize its SQL relation. */
  async readReference(reference: string): Promise<Buffer> {
    const match = referencePattern.exec(reference);
    if (!match?.[1]) {
      throw new PrivateMediaProblem(409, "MEDIA_REFERENCE_UNSUPPORTED",
        "Cette preuve ne contient pas de référence photo privée locale compatible.");
    }
    return this.readOwned(`${match[1]}.jpg`, MAX_MEDIA_BYTES);
  }

  /** Refuses links, paths outside the canonical root, nonregular files and replacement races. */
  private async readOwned(name: string, maximumBytes: number): Promise<Buffer> {
    const path = join(this.root, name);
    const before = await lstat(path);
    if (before.isSymbolicLink() || !before.isFile() || before.size > maximumBytes ||
        dirname(await realpath(path)) !== this.root) throw new Error("Unsafe private media file");
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const actual = await handle.stat();
      if (!actual.isFile() || actual.dev !== before.dev || actual.ino !== before.ino ||
          actual.size > maximumBytes) throw new Error("Private media file changed");
      const bytes = await handle.readFile();
      if (bytes.length > maximumBytes) throw new Error("Private media file exceeds limit");
      return bytes;
    } finally { await handle.close(); }
  }
}
