export interface ImageAsset {
  data: string;
  mimeType: string;
  width: number;
  height: number;
  sha256: string;
}

/** Resolve once to bytes shared by preview and export. This never generates an image. */
export async function readImageAsset(url: string, hostFetch?: () => Promise<string>): Promise<ImageAsset> {
  let response: Response;
  try { response = await fetch(url, { signal: AbortSignal.timeout(15000), credentials: 'omit' }); }
  catch (error) {
    if (!hostFetch) throw error;
    const readableUrl = await hostFetch();
    response = await fetch(readableUrl, { signal: AbortSignal.timeout(15000), credentials: 'omit' });
  }
  if (!response.ok) throw new Error(`图片读取失败（HTTP ${response.status}）。`);
  const mimeType = (response.headers.get('content-type') ?? '').split(';')[0].trim();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) throw new Error('图片类型不受支持。');
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 8 * 1024 * 1024) throw new Error('图片为空或超过本地验证的 8 MiB 限制。');
  const blob = new Blob([bytes], { type: mimeType });
  const bitmap = await createImageBitmap(blob);
  const width = bitmap.width;
  const height = bitmap.height;
  bitmap.close();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  const data = await new Promise<string>((accept, reject) => {
    const reader = new FileReader();
    reader.onload = () => accept(reader.result as string);
    reader.onerror = () => reject(new Error('图片字节转换失败。'));
    reader.readAsDataURL(blob);
  });
  return { data, mimeType, width, height, sha256 };
}
