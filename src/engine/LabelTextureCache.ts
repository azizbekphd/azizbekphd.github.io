import * as THREE from 'three';

export interface LabelTextureEntry {
  texture: THREE.CanvasTexture;
  aspect: number;
  canvas: HTMLCanvasElement;
  label: string;
}

export const KNOWN_PORTAL_LABELS = [
  'PROJECTS',
  'SKILLS',
  'CONTACT',
  'ENDLESS',
  'HOME',
  'NEXT',
  'RETRY',
] as const;

const FONT_SPEC = '700 128px "Roboto Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const CANVAS_HEIGHT = 192;
const PADDING_X = 32;

export class LabelTextureCache {
  private readonly cache = new Map<string, LabelTextureEntry>();
  private fontLoaded = false;

  constructor() {
    if (typeof document !== 'undefined' && document.fonts) {
      void document.fonts.load('700 64px "Roboto Mono"').then(() => {
        this.fontLoaded = true;
        for (const entry of this.cache.values()) {
          this.drawLabel(entry.canvas, entry.label);
          entry.aspect = entry.canvas.width / entry.canvas.height;
          entry.texture.needsUpdate = true;
        }
      });
    }
  }

  prewarm(
    labels: readonly string[],
    maxAnisotropy: number,
    onTextureReady?: (tex: THREE.Texture) => void,
  ): void {
    for (let i = 0; i < labels.length; i++) {
      const entry = this.get(labels[i], maxAnisotropy);
      onTextureReady?.(entry.texture);
    }
  }

  get(label: string, maxAnisotropy = 4): LabelTextureEntry {
    const existing = this.cache.get(label);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    this.drawLabel(canvas, label);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(4, maxAnisotropy);
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;

    const entry: LabelTextureEntry = {
      texture,
      aspect: canvas.width / canvas.height,
      canvas,
      label,
    };
    this.cache.set(label, entry);

    if (!this.fontLoaded && typeof document !== 'undefined' && document.fonts) {
      void document.fonts.ready.then(() => {
        if (!this.cache.has(label)) return;
        this.drawLabel(canvas, label);
        entry.aspect = canvas.width / canvas.height;
        texture.needsUpdate = true;
      });
    }

    return entry;
  }

  private drawLabel(canvas: HTMLCanvasElement, label: string): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.font = FONT_SPEC;
    const metrics = ctx.measureText(label);
    const textWidth = Math.ceil(metrics.width);
    const width = Math.max(64, textWidth + PADDING_X * 2);

    if (canvas.width !== width || canvas.height !== CANVAS_HEIGHT) {
      canvas.width = width;
      canvas.height = CANVAS_HEIGHT;
    }

    ctx.clearRect(0, 0, width, CANVAS_HEIGHT);
    ctx.font = FONT_SPEC;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, width * 0.5, CANVAS_HEIGHT * 0.52);
  }

  dispose(): void {
    for (const entry of this.cache.values()) {
      entry.texture.dispose();
    }
    this.cache.clear();
  }
}
