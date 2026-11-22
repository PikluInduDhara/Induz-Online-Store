import jsQR from 'jsqr';

/**
 * Multi-pass scanner-style QR decoder for camera photos & video frames.
 * Mirrors ZXing-C++ / OpenCV multi-scale, rotation, contrast, and inversion passes.
 */
function runJsQrOnCanvas(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';
  const { width, height } = canvas;
  if (width === 0 || height === 0) return '';

  const imgData = ctx.getImageData(0, 0, width, height);
  const direct = jsQR(imgData.data, width, height, {
    inversionAttempts: 'attemptBoth',
  });
  if (direct?.data) return direct.data.trim();

  // High-contrast binarized grayscale pass
  const data = new Uint8ClampedArray(imgData.data);
  let sum = 0;
  const pixelCount = width * height;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += lum;
  }
  const threshold = sum / Math.max(1, pixelCount);
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const v = lum > threshold ? 255 : 0;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
  }

  const binarized = jsQR(data, width, height, {
    inversionAttempts: 'attemptBoth',
  });
  return binarized?.data?.trim() || '';
}

export async function decodeQrFromImageFile(file: File): Promise<string> {
  // 1) Try native BarcodeDetector first if supported
  try {
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (img: ImageBitmap) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;
    if (DetectorCtor) {
      const bitmap = await createImageBitmap(file);
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      const results = await detector.detect(bitmap);
      const val = results[0]?.rawValue?.trim();
      if (val) return val;
    }
  } catch {
    // Fallback to jsQR multi-pass
  }

  // 2) Multi-scale + rotation passes with jsQR
  const bitmap = await createImageBitmap(file);
  const maxDim = Math.max(bitmap.width, bitmap.height);
  const scales = maxDim < 900 ? [1, 1.8, 2.5] : maxDim > 1800 ? [0.5, 1] : [1, 1.5];
  const rotations = [0, 90, 180, 270];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';

  for (const scale of scales) {
    const targetW = Math.round(bitmap.width * scale);
    const targetH = Math.round(bitmap.height * scale);

    for (const deg of rotations) {
      if (deg === 90 || deg === 270) {
        canvas.width = targetH;
        canvas.height = targetW;
      } else {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.save();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((deg * Math.PI) / 180);
      ctx.drawImage(bitmap, -targetW / 2, -targetH / 2, targetW, targetH);
      ctx.restore();

      const decoded = runJsQrOnCanvas(canvas);
      if (decoded) return decoded;
    }
  }

  return '';
}

export function decodeQrFromVideoElement(video: HTMLVideoElement): string {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return '';
  }
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return runJsQrOnCanvas(canvas);
}
