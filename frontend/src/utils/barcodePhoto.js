// A barcode read from a photo (file input, works over plain HTTP too): BarcodeDetector, then ZXing on scaled copies.
import { computeScaledSize, isIsbnBarcode, pickIsbnBarcode } from './scanHelpers';

// Below iOS Safari's canvas area limit (about 16.7 MP); a 12-48 MP photo drawn at full size can come out blank.
// i18n
export const NO_BARCODE_TEXT = 'Kein Barcode erkannt. Bitte fotografiere den Barcode scharf, nah und gut ausgeleuchtet auf der Buchrückseite.';
const MAX_DIM = 1600;
const RETRY_DIM = 2400;
const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];

/** createImageBitmap, or an <img> for formats it rejects (e.g. HEIC outside Safari). */
async function loadImage(file) {
  try {
    const bitmap = await createImageBitmap(file);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close?.() };
  } catch (bitmapErr) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
    } catch (_) {
      URL.revokeObjectURL(url);
      throw bitmapErr;
    }
  }
}

function drawScaled(image, maxDim) {
  const { width, height } = computeScaledSize(image.width, image.height, maxDim);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(image.source, 0, 0, width, height);
  return canvas;
}

const releaseCanvas = (canvas) => {
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
};

async function detectNative(canvas) {
  if (!('BarcodeDetector' in window)) return null;
  try {
    const detector = new window.BarcodeDetector({ formats: NATIVE_FORMATS });
    return pickIsbnBarcode(await detector.detect(canvas));
  } catch (err) {
    console.warn('Native BarcodeDetector threw, falling back to ZXing:', err);
    return null;
  }
}

/** ZXing on downscaled canvases: a quick pass, then TRY_HARDER on a larger copy. decodeFromCanvas throws on a miss. */
async function decodeWithZxing(image, firstCanvas) {
  const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library')
  ]);
  const formats = [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128];
  const hints = (tryHarder) => {
    const map = new Map([[DecodeHintType.POSSIBLE_FORMATS, formats]]);
    if (tryHarder) map.set(DecodeHintType.TRY_HARDER, true);
    return map;
  };
  const attempt = (canvas, tryHarder) => {
    try {
      return new BrowserMultiFormatReader(hints(tryHarder)).decodeFromCanvas(canvas)?.getText() || null;
    } catch (_) {
      return null;
    }
  };

  const quick = attempt(firstCanvas, false);
  if (quick) return quick;
  const larger = Math.max(image.width, image.height) > MAX_DIM ? drawScaled(image, RETRY_DIM) : null;
  try {
    return attempt(larger || firstCanvas, true);
  } finally {
    releaseCanvas(larger);
  }
}

/** The code on a photo: digits of an ISBN barcode if there is one, another barcode's text, or null. */
export async function readBarcodePhoto(file) {
  let image = null;
  let canvas = null;
  try {
    image = await loadImage(file);
    canvas = drawScaled(image, MAX_DIM);

    const native = await detectNative(canvas);
    let detectedCode = isIsbnBarcode(native) ? native : null;
    if (!detectedCode) {
      try {
        detectedCode = await decodeWithZxing(image, canvas);
      } catch (zxingErr) {
        console.warn('ZXing decode attempt finished without hit:', zxingErr?.message || zxingErr);
      }
    }
    detectedCode = detectedCode || native;
    return detectedCode ? detectedCode.replace(/[^0-9X]/gi, '') || detectedCode : null;
  } finally {
    releaseCanvas(canvas);
    image?.release();
  }
}
