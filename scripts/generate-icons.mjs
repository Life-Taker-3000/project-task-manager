import { app, BrowserWindow } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const sourcePath = path.join(projectRoot, 'resources', 'logo.svg');
const resourcesPath = path.join(projectRoot, 'resources');
const icoSizes = [16, 24, 32, 48, 64, 128, 256];

function alphaStats(bitmap, width, height) {
  let transparent = 0;
  let partial = 0;
  let opaque = 0;
  let minAlpha = 255;
  let maxAlpha = 0;
  for (let index = 3; index < bitmap.length; index += 4) {
    const alpha = bitmap[index];
    minAlpha = Math.min(minAlpha, alpha);
    maxAlpha = Math.max(maxAlpha, alpha);
    if (alpha === 0) transparent += 1;
    else if (alpha === 255) opaque += 1;
    else partial += 1;
  }
  const alphaAt = (x, y) => bitmap[(y * width + x) * 4 + 3];
  return {
    width,
    height,
    transparent,
    partial,
    opaque,
    minAlpha,
    maxAlpha,
    corners: [
      alphaAt(0, 0),
      alphaAt(width - 1, 0),
      alphaAt(0, height - 1),
      alphaAt(width - 1, height - 1),
    ],
  };
}

function assertTransparent(stats, label) {
  if (
    stats.width !== stats.height ||
    stats.transparent === 0 ||
    stats.opaque === 0 ||
    stats.partial === 0 ||
    stats.minAlpha !== 0 ||
    stats.maxAlpha !== 255 ||
    stats.corners.some((alpha) => alpha !== 0)
  ) {
    throw new Error(
      `${label} transparency check failed: ${JSON.stringify(stats)}`,
    );
  }
}

function buildIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  const directory = Buffer.alloc(frames.length * 16);
  let offset = header.length + directory.length;
  const payloads = [];
  frames.forEach((frame, index) => {
    const png = Buffer.from(frame.base64, 'base64');
    const entry = directory.subarray(index * 16, (index + 1) * 16);
    entry.writeUInt8(frame.size === 256 ? 0 : frame.size, 0);
    entry.writeUInt8(frame.size === 256 ? 0 : frame.size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    payloads.push(png);
    offset += png.length;
  });
  return Buffer.concat([header, directory, ...payloads]);
}

async function inspectPng(webContents, base64, expectedSize) {
  return webContents.executeJavaScript(
    `(async () => {
      const image = new Image();
      image.src = 'data:image/png;base64,${base64}';
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let transparent = 0;
      let partial = 0;
      let opaque = 0;
      let minAlpha = 255;
      let maxAlpha = 0;
      for (let index = 3; index < pixels.length; index += 4) {
        const alpha = pixels[index];
        minAlpha = Math.min(minAlpha, alpha);
        maxAlpha = Math.max(maxAlpha, alpha);
        if (alpha === 0) transparent += 1;
        else if (alpha === 255) opaque += 1;
        else partial += 1;
      }
      const alphaAt = (x, y) => pixels[(y * canvas.width + x) * 4 + 3];
      return {
        width: canvas.width,
        height: canvas.height,
        transparent,
        partial,
        opaque,
        minAlpha,
        maxAlpha,
        corners: [
          alphaAt(0, 0),
          alphaAt(canvas.width - 1, 0),
          alphaAt(0, canvas.height - 1),
          alphaAt(canvas.width - 1, canvas.height - 1),
        ],
        expectedSize: ${expectedSize},
      };
    })()`,
    true,
  );
}

async function generate() {
  const svg = await readFile(sourcePath, 'utf8');
  await writeFile(path.join(resourcesPath, 'icon.svg'), svg);
  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; width: 1024px; height: 1024px; overflow: hidden; background: transparent; }
      svg { display: block; width: 1024px; height: 1024px; }
    </style>
  </head>
  <body>${svg}</body>
</html>`;
  const window = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    paintWhenInitiallyHidden: true,
    transparent: true,
    frame: false,
    backgroundColor: '#00000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  try {
    await window.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
    );
    const captured = await window.webContents.capturePage({
      x: 0,
      y: 0,
      width: 1024,
      height: 1024,
    });
    const png = captured.toPNG();
    const size = captured.getSize();
    const stats = alphaStats(captured.toBitmap(), size.width, size.height);
    assertTransparent(stats, 'PNG');
    await writeFile(path.join(resourcesPath, 'icon.png'), png);
    console.log(`PASS PNG 1024x1024 RGBA ${JSON.stringify(stats)}`);

    const frames = [];
    for (const size of icoSizes) {
      const frame = await window.webContents.executeJavaScript(
        `(async () => {
          const svg = document.querySelector('svg');
          svg.setAttribute('width', '${size}');
          svg.setAttribute('height', '${size}');
          const serialized = new XMLSerializer().serializeToString(svg);
          const bytes = new TextEncoder().encode(serialized);
          let binary = '';
          bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
          const image = new Image();
          image.src = 'data:image/svg+xml;base64,' + btoa(binary);
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = ${size};
          canvas.height = ${size};
          const context = canvas.getContext('2d');
          context.clearRect(0, 0, ${size}, ${size});
          context.drawImage(image, 0, 0, ${size}, ${size});
          const pixels = context.getImageData(0, 0, ${size}, ${size}).data;
          let transparent = 0;
          let partial = 0;
          let opaque = 0;
          let minAlpha = 255;
          let maxAlpha = 0;
          for (let index = 3; index < pixels.length; index += 4) {
            const alpha = pixels[index];
            minAlpha = Math.min(minAlpha, alpha);
            maxAlpha = Math.max(maxAlpha, alpha);
            if (alpha === 0) transparent += 1;
            else if (alpha === 255) opaque += 1;
            else partial += 1;
          }
          const alphaAt = (x, y) => pixels[(y * ${size} + x) * 4 + 3];
          return {
            size: ${size},
            base64: canvas.toDataURL('image/png').split(',')[1],
            width: ${size},
            height: ${size},
            transparent,
            partial,
            opaque,
            minAlpha,
            maxAlpha,
            corners: [
              alphaAt(0, 0),
              alphaAt(${size - 1}, 0),
              alphaAt(0, ${size - 1}),
              alphaAt(${size - 1}, ${size - 1}),
            ],
          };
        })()`,
        true,
      );
      assertTransparent(frame, `ICO ${size}px render`);
      frames.push(frame);
    }

    const ico = buildIco(frames);
    await writeFile(path.join(resourcesPath, 'icon.ico'), ico);
    if (ico.readUInt16LE(2) !== 1 || ico.readUInt16LE(4) !== frames.length) {
      throw new Error('ICO directory is invalid');
    }
    for (let index = 0; index < frames.length; index += 1) {
      const entryOffset = 6 + index * 16;
      const pngLength = ico.readUInt32LE(entryOffset + 8);
      const pngOffset = ico.readUInt32LE(entryOffset + 12);
      const base64 = ico
        .subarray(pngOffset, pngOffset + pngLength)
        .toString('base64');
      const verified = await inspectPng(
        window.webContents,
        base64,
        frames[index].size,
      );
      assertTransparent(verified, `ICO ${frames[index].size}px stored frame`);
      if (
        verified.width !== frames[index].size ||
        verified.height !== frames[index].size ||
        verified.expectedSize !== frames[index].size
      ) {
        throw new Error(`ICO frame size mismatch: ${JSON.stringify(verified)}`);
      }
      console.log(
        `PASS ICO ${frames[index].size}px RGBA ${JSON.stringify(verified)}`,
      );
    }
  } finally {
    window.destroy();
  }
}

app.disableHardwareAcceleration();
app
  .whenReady()
  .then(generate)
  .catch((error) => {
    console.error(error);
    app.exitCode = 1;
  })
  .finally(() => app.quit());
