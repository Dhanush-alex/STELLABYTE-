import { generateSafeId } from './validation.ts';
import type { AttachedFile } from '../types/chat.ts';

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

const MAX_IMAGE_DIMENSION = 1600;
const MAX_RAW_IMAGE_BYTES = 12 * 1024 * 1024; // accept up to 12 MB raw photos before client-side compression
const MAX_ENCODED_BASE64_BYTES = 2_400_000; // keep encoded image comfortably under serverless body limits

export function isImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);
}

export function looksBinaryText(text: string): boolean {
  if (!text) return false;
  const sample = text.slice(0, 4096);
  let controlCount = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if (code === 0) return true;
    // Count non-whitespace control chars (ASCII 1..8, 14..31, 65533 replacement char)
    if ((code >= 1 && code <= 8) || (code >= 14 && code <= 31) || code === 0xfffd) {
      controlCount++;
    }
  }
  return sample.length > 0 && controlCount / sample.length > 0.05;
}

function normalizeMimeType(mime: string): AllowedImageMimeType {
  if (mime === 'image/png' || mime === 'image/webp' || mime === 'image/gif' || mime === 'image/jpeg') {
    return mime;
  }
  return 'image/jpeg';
}

function dataUrlToParts(dataUrl: string): { mimeType: AllowedImageMimeType; base64: string } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('Could not process this image format.');
  }
  return {
    mimeType: normalizeMimeType(match[1].toLowerCase()),
    base64: match[2],
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode this image. Please try a JPG, PNG, or WebP photo.'));
    img.src = src;
  });
}

/**
 * Loads, resizes, and compresses a user photo on the client so it uploads quickly,
 * stays comfortably within serverless request limits, and renders cleanly as a thumbnail.
 */
export async function processImageFile(file: File): Promise<AttachedFile> {
  if (file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error(`"${file.name}" is larger than 12 MB. Please choose a smaller photo.`);
  }

  const originalDataUrl = await readFileAsDataUrl(file);

  // Preserve small GIFs (e.g., animations) untouched when within payload limits
  if (file.type === 'image/gif' && file.size <= 1.2 * 1024 * 1024) {
    const { mimeType, base64 } = dataUrlToParts(originalDataUrl);
    return {
      kind: 'image',
      id: generateSafeId('img'),
      name: file.name || 'image.gif',
      size: file.size,
      mimeType,
      base64,
      dataUrl: originalDataUrl,
    };
  }

  const img = await loadImageElement(originalDataUrl);
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;

  if (width <= 0 || height <= 0) {
    throw new Error(`Could not read dimensions of "${file.name}".`);
  }

  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    const scale = MAX_IMAGE_DIMENSION / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const { mimeType, base64 } = dataUrlToParts(originalDataUrl);
    if (base64.length > MAX_ENCODED_BASE64_BYTES) {
      throw new Error(`"${file.name}" is too large to send. Please choose a smaller image.`);
    }
    return {
      kind: 'image',
      id: generateSafeId('img'),
      name: file.name || 'photo.jpg',
      size: file.size,
      mimeType,
      base64,
      dataUrl: originalDataUrl,
    };
  }

  ctx.drawImage(img, 0, 0, width, height);

  // Prefer keeping PNG for small screenshots/graphics; otherwise compress to JPEG
  let outputDataUrl: string;
  const isPng = file.type === 'image/png';
  if (isPng && file.size <= 900 * 1024 && width <= 1280 && height <= 1280) {
    outputDataUrl = canvas.toDataURL('image/png');
    if (outputDataUrl.length > MAX_ENCODED_BASE64_BYTES) {
      outputDataUrl = canvas.toDataURL('image/jpeg', 0.84);
    }
  } else {
    outputDataUrl = canvas.toDataURL('image/jpeg', 0.82);
    if (outputDataUrl.length > MAX_ENCODED_BASE64_BYTES) {
      // Second pass at smaller resolution & quality if still large
      const downscale = 0.72;
      canvas.width = Math.max(1, Math.round(width * downscale));
      canvas.height = Math.max(1, Math.round(height * downscale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      outputDataUrl = canvas.toDataURL('image/jpeg', 0.74);
    }
  }

  const { mimeType, base64 } = dataUrlToParts(outputDataUrl);
  if (base64.length > MAX_ENCODED_BASE64_BYTES * 1.4) {
    throw new Error(`"${file.name}" is still too large after compressing. Please try a smaller photo.`);
  }

  const estimatedBytes = Math.round((base64.length * 3) / 4);
  return {
    kind: 'image',
    id: generateSafeId('img'),
    name: file.name || (mimeType === 'image/png' ? 'image.png' : 'photo.jpg'),
    size: estimatedBytes,
    mimeType,
    base64,
    dataUrl: outputDataUrl,
  };
}
