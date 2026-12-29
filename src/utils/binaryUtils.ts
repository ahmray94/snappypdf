/**
 * Lightweight binary / base64 / canvas encoding helpers shared across SnappyPDF.
 */

export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(""));
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(",");
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return base64ToBytes(b64);
}

export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

/**
 * Encodes a canvas directly to compressed binary bytes via toBlob() -> ArrayBuffer,
 * avoiding intermediate base64 string allocation and atob() copies.
 */
export async function canvasToImageBytes(
  canvas: HTMLCanvasElement,
  mime: "image/jpeg" | "image/png" = "image/jpeg",
  quality = 0.88
): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mime, mime === "image/jpeg" ? quality : undefined)
  );
  if (blob) {
    return new Uint8Array(await blob.arrayBuffer());
  }
  const fallbackUrl =
    mime === "image/jpeg" ? canvas.toDataURL(mime, quality) : canvas.toDataURL(mime);
  return dataUrlToBytes(fallbackUrl);
}
