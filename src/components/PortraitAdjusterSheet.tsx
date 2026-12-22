import React, {useCallback, useEffect, useState} from 'react';
import {Check, Loader2, RefreshCw, RotateCw, Upload, X, ZoomIn} from 'lucide-react';
import {
  renderAdjustedPortrait,
  type PortraitBoundingBox,
} from '../utils/portraitProcessor';

interface Props {
  sourceDataUrl: string;
  initialAspect?: '3:4' | '1:1';
  suggestedBox?: PortraitBoundingBox;
  autoTone?: {brightness: number; contrast: number};
  title?: string;
  onCancel: () => void;
  onReplace: () => void;
  onConfirm: (result: {blob: Blob; dataUrl: string; summary: string; mimeType: string}) => void;
}

export const PortraitAdjusterSheet: React.FC<Props> = ({
  sourceDataUrl,
  initialAspect = '3:4',
  suggestedBox,
  autoTone,
  title = 'Adjust Portrait Framing',
  onCancel,
  onReplace,
  onConfirm,
}) => {
  const defaultOffsetX = suggestedBox
    ? Math.max(-0.5, Math.min(0.5, (suggestedBox.cx - 0.5) * 1.4))
    : 0;
  const defaultOffsetY = suggestedBox
    ? Math.max(-0.5, Math.min(0.5, (suggestedBox.cy - 0.48) * 1.4))
    : 0;
  const defaultZoom = suggestedBox?.source === 'face-detector' ? 1.18 : 1.08;

  const [rotationDeg, setRotationDeg] = useState(0);
  const [zoom, setZoom] = useState(defaultZoom);
  const [offsetX, setOffsetX] = useState(defaultOffsetX);
  const [offsetY, setOffsetY] = useState(defaultOffsetY);
  const [previewShape, setPreviewShape] = useState<'id' | 'circle'>('id');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const handleReset = useCallback(() => {
    setRotationDeg(0);
    setZoom(defaultZoom);
    setOffsetX(defaultOffsetX);
    setOffsetY(defaultOffsetY);
  }, [defaultOffsetX, defaultOffsetY, defaultZoom]);

  const handleRotate = () => {
    setRotationDeg((prev) => (prev + 90) % 360);
  };

  const handleApply = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await renderAdjustedPortrait(sourceDataUrl, {
        rotationDeg,
        zoom,
        offsetX,
        offsetY,
        aspect: initialAspect,
        autoTone,
        maxEdgePx: 640,
        targetMaxBytes: 70 * 1024,
      });
      onConfirm(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not crop portrait.');
    } finally {
      setBusy(false);
    }
  };

  const toneFilter = autoTone
    ? `brightness(${autoTone.brightness}) contrast(${autoTone.contrast})`
    : undefined;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onCancel}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl overflow-hidden border bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col max-h-[92dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div>
            <h3 className="text-sm font-bold text-[#0B2545] dark:text-white">{title}</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Center the face with headroom. Compressed automatically to 70 KB or less.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close adjuster"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          {/* Interactive Frame Preview */}
          <div className="flex flex-col items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setPreviewShape('id')}
                className={`min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors ${
                  previewShape === 'id'
                    ? 'bg-white dark:bg-slate-900 text-[#0B2545] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                ID Frame (3:4)
              </button>
              <button
                type="button"
                onClick={() => setPreviewShape('circle')}
                className={`min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors ${
                  previewShape === 'circle'
                    ? 'bg-white dark:bg-slate-900 text-[#0B2545] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Circle Preview
              </button>
            </div>

            <div
              className={`relative overflow-hidden bg-slate-900 border-2 border-[#D99B26] shadow-md ${
                previewShape === 'circle'
                  ? 'w-[200px] h-[200px] rounded-full'
                  : 'w-[180px] h-[240px] rounded-2xl'
              }`}
            >
              <img
                src={sourceDataUrl}
                alt="Portrait crop preview"
                className="w-full h-full object-cover select-none pointer-events-none transition-transform duration-150"
                style={{
                  filter: toneFilter,
                  transform: `translate(${-offsetX * 50}%, ${-offsetY * 50}%) scale(${zoom}) rotate(${rotationDeg}deg)`,
                }}
              />
              {/* Subtle face alignment guide */}
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                <div className="w-[58%] h-[68%] rounded-[50%] border border-dashed border-white/60" />
              </div>
            </div>
          </div>

          {/* Primary 44px Quick Controls */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={handleRotate}
              className="min-h-[44px] px-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <RotateCw className="w-4 h-4 text-[#0B2545] dark:text-[#F6C453]" />
              <span>Rotate 90°</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[44px] px-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <RefreshCw className="w-4 h-4 text-[#0B2545] dark:text-[#F6C453]" />
              <span>Re-center</span>
            </button>
            <button
              type="button"
              onClick={onReplace}
              className="min-h-[44px] px-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <Upload className="w-4 h-4 text-[#0B2545] dark:text-[#F6C453]" />
              <span>Replace</span>
            </button>
          </div>

          {/* Fine Zoom & Re-center Sliders */}
          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="flex items-center justify-between font-semibold text-slate-700 dark:text-slate-200">
                <span className="inline-flex items-center gap-1">
                  <ZoomIn className="w-3.5 h-3.5" /> Zoom
                </span>
                <span className="tabular-nums text-slate-500">{Math.round(zoom * 100)}%</span>
              </span>
              <input
                type="range"
                min={1}
                max={2.4}
                step={0.02}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="w-full accent-[#0B2545]"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Left / Right
                </span>
                <input
                  type="range"
                  min={-0.5}
                  max={0.5}
                  step={0.02}
                  value={offsetX}
                  onChange={(e) => setOffsetX(Number(e.target.value))}
                  className="w-full accent-[#0B2545]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Up / Down
                </span>
                <input
                  type="range"
                  min={-0.5}
                  max={0.5}
                  step={0.02}
                  value={offsetY}
                  onChange={(e) => setOffsetY(Number(e.target.value))}
                  className="w-full accent-[#0B2545]"
                />
              </label>
            </div>
          </div>

          {error && (
            <p className="text-xs font-semibold text-red-600 dark:text-red-400">{error}</p>
          )}
        </div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold flex-1"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleApply()}
            className="min-h-[44px] px-4 rounded-xl bg-[#0B2545] text-white text-xs font-bold flex-1 inline-flex items-center justify-center gap-1.5 hover:bg-[#13345e] disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            <span>Use This Portrait</span>
          </button>
        </div>
      </div>
    </div>
  );
};
