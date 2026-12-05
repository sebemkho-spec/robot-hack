// Mock camera reader. Same message contract as the Onboard Console's camera-worker.js:
// it receives { canvas, consoleInstance, mediaOrigin }, polls `${mediaOrigin}/api/media/camera`
// for NV12 frames, draws them, and posts { sequence, received, binding, width, height } per
// frame, {} on error, or { consoleChanged: true } if the Console restarted.
self.onmessage = ({ data: { canvas, consoleInstance, mediaOrigin } }) => {
  if (!canvas) return;
  const context = canvas.getContext('2d', { alpha: false });
  let lastKey = '';
  let rgba;
  async function update() {
    try {
      const response = await fetch(`${mediaOrigin}/api/media/camera`, {
        headers: { 'X-Console-Instance': consoleInstance },
        signal: AbortSignal.timeout(2000),
      });
      if (response.headers.get('X-Console-Changed') === 'true') {
        postMessage({ consoleChanged: true });
        return;
      }
      if (!response.ok) throw new Error('No current frame');
      const width = Number(response.headers.get('X-Camera-Width'));
      const height = Number(response.headers.get('X-Camera-Height'));
      const stride = Number(response.headers.get('X-Camera-Stride'));
      const sequence = response.headers.get('X-Camera-Sequence');
      const received = response.headers.get('X-Camera-Received-Ns');
      const binding = response.headers.get('X-Camera-Binding');
      const pixels = new Uint8Array(await response.arrayBuffer());
      if (sequence !== lastKey) {
        if (!rgba || canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          rgba = context.createImageData(width, height);
        }
        const chroma = stride * height;
        for (let y = 0, offset = 0; y < height; y++) {
          for (let x = 0; x < width; x++, offset += 4) {
            const luma = 1.164 * (pixels[y * stride + x] - 16);
            const uv = chroma + (y >> 1) * stride + (x & ~1);
            const u = pixels[uv] - 128;
            const v = pixels[uv + 1] - 128;
            rgba.data[offset] = luma + 1.596 * v;
            rgba.data[offset + 1] = luma - 0.392 * u - 0.813 * v;
            rgba.data[offset + 2] = luma + 2.017 * u;
            rgba.data[offset + 3] = 255;
          }
        }
        context.putImageData(rgba, 0, 0);
        lastKey = sequence;
        postMessage({ sequence, received, binding, width, height });
      }
    } catch {
      postMessage({});
    }
    setTimeout(update, 100);
  }
  update();
};
