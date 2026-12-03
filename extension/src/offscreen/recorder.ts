interface EncodeFramesMessage {
  type: 'OFFSCREEN_ENCODE_FRAMES';
  frames: string[];
  durationMs: number;
  keyframeCount: number;
}

interface CropMessage {
  type: 'OFFSCREEN_CROP_PNG';
  dataUrl: string;
  bounds: { x: number; y: number; width: number; height: number; devicePixelRatio: number };
}

chrome.runtime.onMessage.addListener(
  (msg: EncodeFramesMessage | CropMessage, _sender, sendResponse) => {
    if (msg.type === 'OFFSCREEN_ENCODE_FRAMES') {
      encodeFramesToWebm(msg.frames, msg.durationMs, msg.keyframeCount)
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }

    if (msg.type === 'OFFSCREEN_CROP_PNG') {
      cropPngDataUrl(msg.dataUrl, msg.bounds)
        .then((base64) => sendResponse({ ok: true, base64 }))
        .catch((err: unknown) =>
          sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
        );
      return true;
    }
    return false;
  },
);

async function encodeFramesToWebm(
  frames: string[],
  durationMs: number,
  keyframeCount: number,
): Promise<{ webmBase64: string; keyframes: string[] }> {
  if (frames.length === 0) {
    return { webmBase64: '', keyframes: [] };
  }

  const keyframes = pickKeyframes(frames, keyframeCount);
  const firstImg = await loadImage(`data:image/png;base64,${frames[0]}`);
  const width = Math.min(firstImg.width || 1280, 1280);
  const scale = firstImg.width ? width / firstImg.width : 1;
  const height = Math.max(1, Math.round((firstImg.height || 720) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { webmBase64: '', keyframes };
  }

  const stream = canvas.captureStream(25);
  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: BlobPart[] = [];

  const done = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = () => reject(new Error('MediaRecorder failed while encoding screencast'));
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: mimeType }));
    };
  });

  recorder.start(100);
  const frameDelay = Math.max(40, Math.round(durationMs / Math.max(1, frames.length)));
  for (const b64 of frames) {
    const img = await loadImage(`data:image/png;base64,${b64}`);
    ctx.drawImage(img, 0, 0, width, height);
    await new Promise((r) => setTimeout(r, frameDelay));
  }
  if (recorder.state !== 'inactive') {
    recorder.stop();
  }

  const blob = await done;
  const webmBase64 = await blobToBase64(blob);
  return { webmBase64, keyframes };
}

function pickKeyframes(frames: string[], count: number): string[] {
  const safeCount = Math.max(2, Math.min(count, 8));
  if (frames.length <= safeCount) return frames;
  const out: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    const idx = Math.min(
      frames.length - 1,
      Math.round((i * (frames.length - 1)) / (safeCount - 1)),
    );
    out.push(frames[idx]);
  }
  return out;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode PNG frame'));
    img.src = src;
  });
}

async function cropPngDataUrl(
  dataUrl: string,
  bounds: { x: number; y: number; width: number; height: number; devicePixelRatio: number },
): Promise<string> {
  const img = await loadImage(dataUrl);
  const dpr = bounds.devicePixelRatio || 1;
  const sx = Math.max(0, Math.round(bounds.x * dpr));
  const sy = Math.max(0, Math.round(bounds.y * dpr));
  const sw = Math.min(img.width - sx, Math.max(1, Math.round(bounds.width * dpr)));
  const sh = Math.min(img.height - sy, Math.max(1, Math.round(bounds.height * dpr)));

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl.split(',')[1] ?? '';

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return canvas.toDataURL('image/png').split(',')[1] ?? '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const str = typeof reader.result === 'string' ? reader.result : '';
      resolve(str.split(',')[1] ?? '');
    };
    reader.onerror = () => reject(new Error('Failed to encode WebM blob'));
    reader.readAsDataURL(blob);
  });
}
