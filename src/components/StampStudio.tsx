import React, {useEffect, useRef, useState} from 'react';
import {Eraser, RotateCcw, Sparkles, Undo2, Upload} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import type {StampTransform} from '../types/school';
import {
  buildStampedIdentityPhoto,
  DEFAULT_DIRECTOR_STAMP_TRANSFORM,
  DEFAULT_SCHOOL_STAMP_TRANSFORM,
  generateDefaultDirectorStamp,
  generateDefaultSchoolStamp,
  processStampImage,
} from '../utils/imagePipeline';
import {resolveDirectorSignatory} from '../utils/identity';

const INK_COLORS: Array<{label: string; value: StampTransform['inkColor']}> = [
  {label: 'Original', value: 'original'},
  {label: 'Royal Blue', value: '#0B3B8C'},
  {label: 'Deep Navy', value: '#0B2545'},
  {label: 'Emerald', value: '#0B3D2E'},
  {label: 'Crimson', value: '#991B1B'},
];

export const StampStudio: React.FC = () => {
  const {settings, snapshot, activeTab, updateSettings, replaceImportedData, showToast} = useSchool();
  const [activeTarget, setActiveTarget] = useState<'schoolStamp' | 'directorStamp'>('schoolStamp');

  // Switch active stamp studio tab when navigated directly from sidebar ID Studio links
  useEffect(() => {
    if (activeTab === 'school-stamp') {
      setActiveTarget('schoolStamp');
      setRawSource('');
      setEraserMode(false);
    } else if (activeTab === 'director-stamp') {
      setActiveTarget('directorStamp');
      setRawSource('');
      setEraserMode(false);
    }
  }, [activeTab]);
  const [rawSource, setRawSource] = useState<string>('');
  const [eraserMode, setEraserMode] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const eraseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isErasingRef = useRef(false);

  const transform: StampTransform =
    activeTarget === 'schoolStamp'
      ? settings.media.schoolStampTransform || DEFAULT_SCHOOL_STAMP_TRANSFORM
      : settings.media.directorStampTransform || DEFAULT_DIRECTOR_STAMP_TRANSFORM;

  const currentStamp = settings.media[activeTarget];

  // Signature Studio state
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [sigInkColor, setSigInkColor] = useState<'#0B2545' | '#0B3B8C' | '#111827'>('#0B2545');
  const [sigWidth, setSigWidth] = useState(2.8);
  const [sigTilt, setSigTilt] = useState(0);
  const [sigStrokes, setSigStrokes] = useState<string[]>([]);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{x: number; y: number} | null>(null);

  // Sync eraser canvas when active stamp changes
  useEffect(() => {
    const canvas = eraseCanvasRef.current;
    if (!canvas || !eraserMode || !currentStamp) return;
    const img = new Image();
    img.onload = () => {
      canvas.width = img.naturalWidth || 320;
      canvas.height = img.naturalHeight || 320;
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      ctx?.drawImage(img, 0, 0);
    };
    img.src = currentStamp;
  }, [eraserMode, currentStamp, activeTarget]);

  const rebuildAllStampedPhotos = async (nextStamp: string, nextTransform: StampTransform) => {
    setRebuilding(true);
    try {
      const nextStudents = await Promise.all(
        snapshot.students.map(async (s) => {
          if (!s.identityPhotoRaw) return s;
          const stamped = await buildStampedIdentityPhoto(
            s.identityPhotoRaw,
            nextStamp,
            nextTransform,
          );
          return {...s, identityPhotoStamped: stamped};
        }),
      );
      const nextTeachers = await Promise.all(
        snapshot.teachers.map(async (t) => {
          if (!t.identityPhotoRaw) return t;
          const stamped = await buildStampedIdentityPhoto(
            t.identityPhotoRaw,
            nextStamp,
            nextTransform,
          );
          return {...t, identityPhotoStamped: stamped};
        }),
      );
      await replaceImportedData({students: nextStudents, teachers: nextTeachers});
    } finally {
      setRebuilding(false);
    }
  };

  const saveStampAndTransform = (nextDataUrl: string, nextTransform: StampTransform) => {
    const key = activeTarget === 'schoolStamp' ? 'schoolStampTransform' : 'directorStampTransform';
    updateSettings({
      media: {
        ...settings.media,
        [activeTarget]: nextDataUrl,
        [key]: nextTransform,
      },
    });
    if (activeTarget === 'schoolStamp') {
      rebuildAllStampedPhotos(nextDataUrl, nextTransform);
    }
  };

  const updateTransform = async (patch: Partial<StampTransform>) => {
    const nextT: StampTransform = {...transform, ...patch};
    const key = activeTarget === 'schoolStamp' ? 'schoolStampTransform' : 'directorStampTransform';
    const srcToProcess = rawSource || currentStamp;
    if (srcToProcess && (patch.threshold !== undefined || patch.softness !== undefined || patch.inkBoost !== undefined || patch.inkColor !== undefined)) {
      const cleaned = await processStampImage(srcToProcess, nextT);
      updateSettings({
        media: {
          ...settings.media,
          [activeTarget]: cleaned,
          [key]: nextT,
        },
      });
      if (activeTarget === 'schoolStamp') {
        rebuildAllStampedPhotos(cleaned, nextT);
      }
    } else {
      updateSettings({
        media: {
          ...settings.media,
          [key]: nextT,
        },
      });
      if (activeTarget === 'schoolStamp' && currentStamp) {
        rebuildAllStampedPhotos(currentStamp, nextT);
      }
    }
  };

  const handleUploadStamp = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const raw = String(reader.result);
      setRawSource(raw);
      const cleaned = await processStampImage(raw, transform);
      saveStampAndTransform(cleaned, transform);
      showToast(`Processed ${activeTarget === 'schoolStamp' ? 'School Stamp' : 'Director Stamp'}`);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const applyPresetStamp = () => {
    const color = transform.inkColor === 'original' ? '#0B3B8C' : transform.inkColor;
    const dataUrl =
      activeTarget === 'schoolStamp'
        ? generateDefaultSchoolStamp(color)
        : generateDefaultDirectorStamp(color);
    setRawSource(dataUrl);
    saveStampAndTransform(dataUrl, transform);
    showToast(
      activeTarget === 'directorStamp'
        ? 'Applied built-in Afaan Oromo Director Stamp preset'
        : 'Applied circular School Stamp preset',
    );
  };

  const handleErasePointer = (e: React.PointerEvent<HTMLCanvasElement>, start: boolean) => {
    const canvas = eraseCanvasRef.current;
    if (!canvas) return;
    if (start) {
      isErasingRef.current = true;
      canvas.setPointerCapture(e.pointerId);
    }
    if (!isErasingRef.current) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(x, y, Math.max(10, canvas.width * 0.045), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  const finishErase = () => {
    if (!isErasingRef.current) return;
    isErasingRef.current = false;
    const canvas = eraseCanvasRef.current;
    if (canvas) {
      const dataUrl = canvas.toDataURL('image/png');
      saveStampAndTransform(dataUrl, transform);
      showToast('Saved manual eraser edits');
    }
  };

  // Signature Studio handlers (smoothed quadratic curves, touch-action: none)
  const getSigPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onSigDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    setSigStrokes((prev) => [...prev.slice(-14), canvas.toDataURL('image/png')]);
    drawingRef.current = true;
    canvas.setPointerCapture(e.pointerId);
    lastPtRef.current = getSigPoint(e);
  };

  const onSigMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPtRef.current) return;
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getSigPoint(e);
    const prev = lastPtRef.current;
    const midX = (prev.x + pt.x) / 2;
    const midY = (prev.y + pt.y) / 2;

    ctx.strokeStyle = sigInkColor;
    ctx.lineWidth = sigWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    ctx.stroke();
    lastPtRef.current = pt;
  };

  const onSigUp = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPtRef.current = null;
    const canvas = sigCanvasRef.current;
    if (canvas) {
      updateSettings({
        media: {...settings.media, directorSignature: canvas.toDataURL('image/png')},
      });
    }
  };

  const undoSigStroke = () => {
    const prev = sigStrokes[sigStrokes.length - 1];
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (prev) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0);
        updateSettings({media: {...settings.media, directorSignature: prev}});
      };
      img.src = prev;
      setSigStrokes((s) => s.slice(0, -1));
    } else {
      updateSettings({media: {...settings.media, directorSignature: ''}});
    }
  };

  const clearSignature = () => {
    const canvas = sigCanvasRef.current;
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    setSigStrokes([]);
    updateSettings({media: {...settings.media, directorSignature: ''}});
  };

  const handleUploadSignature = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const cleaned = await processStampImage(
        String(reader.result),
        {threshold: 210, softness: 16, inkBoost: 1.45, inkColor: sigInkColor},
        sigTilt,
      );
      updateSettings({media: {...settings.media, directorSignature: cleaned}});
      showToast('Cleaned & straightened uploaded signature');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Smart Stamp Studio */}
      <div id="studio-school-stamp" className="scroll-target space-y-4">
        <div id="studio-director-stamp" className="scroll-target flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold">Smart Stamp Studio</h4>
            <p className="text-xs" style={{color: 'var(--text-muted)'}}>
              Auto-removes paper backgrounds, boosts ink, recolors, trims margins (512px max), and auto-rebuilds stamped portraits.
            </p>
          </div>
          <div className="flex gap-2">
            {(['schoolStamp', 'directorStamp'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setActiveTarget(t);
                  setRawSource('');
                  setEraserMode(false);
                }}
                className="min-h-[40px] px-3 rounded-xl text-xs font-bold border"
                style={
                  activeTarget === t
                    ? {backgroundColor: 'var(--brand-primary)', color: '#FFFFFF', borderColor: 'transparent'}
                    : {borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)'}
                }
              >
                {t === 'schoolStamp' ? 'School Stamp (Circular)' : 'Director Stamp'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Checkerboard Preview & Pointer Eraser */}
          <div className="lg:col-span-5 space-y-2.5">
            <div
              className="aspect-square rounded-2xl border flex items-center justify-center overflow-hidden relative"
              style={{
                borderColor: 'var(--border-strong)',
                backgroundImage:
                  'linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)',
                backgroundSize: '20px 20px',
                backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
                backgroundColor: '#f8fafc',
              }}
            >
              {eraserMode && currentStamp ? (
                <canvas
                  ref={eraseCanvasRef}
                  onPointerDown={(e) => handleErasePointer(e, true)}
                  onPointerMove={(e) => handleErasePointer(e, false)}
                  onPointerUp={finishErase}
                  onPointerCancel={finishErase}
                  style={{touchAction: 'none'}}
                  className="max-w-full max-h-full cursor-crosshair"
                />
              ) : currentStamp ? (
                <img
                  src={currentStamp}
                  alt="Stamp preview"
                  style={{
                    transform: `translate(${transform.offsetX}px, ${transform.offsetY}px) rotate(${transform.rotationDeg}deg) scale(${transform.scale})`,
                    opacity: transform.opacity,
                    mixBlendMode: 'multiply',
                  }}
                  className="max-w-[82%] max-h-[82%] object-contain"
                />
              ) : (
                <span className="text-xs text-slate-500 px-4 text-center">
                  Upload a stamp photo or apply the built-in preset
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <label className="bb-btn-primary inline-flex items-center gap-1.5 text-xs cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Stamp</span>
                <input type="file" accept="image/*" onChange={handleUploadStamp} className="hidden" />
              </label>
              <button
                type="button"
                onClick={applyPresetStamp}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Built-in Preset</span>
              </button>
              <button
                type="button"
                disabled={!currentStamp}
                onClick={() => setEraserMode((v) => !v)}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
                style={
                  eraserMode
                    ? {backgroundColor: 'var(--status-warning-bg)', color: 'var(--status-warning-text)'}
                    : undefined
                }
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>{eraserMode ? 'Done Erasing' : 'Manual Eraser'}</span>
              </button>
            </div>
            {rebuilding && (
              <p className="text-[11px]" style={{color: 'var(--brand-primary)'}}>
                Rebuilding stamped identity portraits...
              </p>
            )}
          </div>

          {/* Controls */}
          <div className="lg:col-span-7 space-y-3 text-xs">
            <div>
              <span className="font-semibold block mb-1.5">Ink Recolor</span>
              <div className="flex flex-wrap gap-1.5">
                {INK_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => updateTransform({inkColor: c.value})}
                    className="min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5"
                    style={
                      transform.inkColor === c.value
                        ? {borderColor: 'var(--brand-primary)', backgroundColor: 'var(--brand-soft)'}
                        : {borderColor: 'var(--border-subtle)'}
                    }
                  >
                    {c.value !== 'original' && (
                      <span className="w-3 h-3 rounded-full" style={{backgroundColor: c.value}} />
                    )}
                    <span>{c.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Slider label={`Threshold (${transform.threshold})`} min={140} max={245} value={transform.threshold} onChange={(v) => updateTransform({threshold: v})} />
              <Slider label={`Edge Softness (${transform.softness})`} min={2} max={40} value={transform.softness} onChange={(v) => updateTransform({softness: v})} />
              <Slider label={`Ink Boost (${transform.inkBoost.toFixed(2)}×)`} min={0.8} max={2.2} step={0.05} value={transform.inkBoost} onChange={(v) => updateTransform({inkBoost: v})} />
              <Slider label={`Rotation (${transform.rotationDeg}°)`} min={-25} max={25} value={transform.rotationDeg} onChange={(v) => updateTransform({rotationDeg: v})} />
              <Slider label={`Scale (${Math.round(transform.scale * 100)}%)`} min={0.6} max={1.3} step={0.05} value={transform.scale} onChange={(v) => updateTransform({scale: v})} />
              <Slider label={`Opacity (${Math.round(transform.opacity * 100)}%)`} min={0.4} max={0.95} step={0.05} value={transform.opacity} onChange={(v) => updateTransform({opacity: v})} />
              <Slider label={`Offset X (${transform.offsetX}px)`} min={-20} max={20} value={transform.offsetX} onChange={(v) => updateTransform({offsetX: v})} />
              <Slider label={`Offset Y (${transform.offsetY}px)`} min={-20} max={20} value={transform.offsetY} onChange={(v) => updateTransform({offsetY: v})} />
            </div>

            <button
              type="button"
              onClick={() =>
                updateTransform(
                  activeTarget === 'schoolStamp'
                    ? DEFAULT_SCHOOL_STAMP_TRANSFORM
                    : DEFAULT_DIRECTOR_STAMP_TRANSFORM,
                )
              }
              className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Adjustments</span>
            </button>
          </div>
        </div>
      </div>

      {/* Director Signature Studio */}
      <div id="studio-director-signature" className="scroll-target pt-5 border-t space-y-4" style={{borderColor: 'var(--border-subtle)'}}>
        <div>
          <h4 className="text-sm font-bold">Director Signature Studio</h4>
          <p className="text-xs" style={{color: 'var(--text-muted)'}}>
            Draw smoothly with finger, stylus, or mouse, or upload a signature photo for background cleanup and tilt straightening.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-2.5">
            <canvas
              ref={sigCanvasRef}
              width={520}
              height={160}
              onPointerDown={onSigDown}
              onPointerMove={onSigMove}
              onPointerUp={onSigUp}
              onPointerCancel={onSigUp}
              style={{touchAction: 'none'}}
              className="w-full h-36 rounded-xl border bg-white cursor-crosshair"
            />
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(['#0B2545', '#0B3B8C', '#111827'] as const).map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setSigInkColor(hex)}
                  className="w-8 h-8 rounded-full border-2"
                  style={{
                    backgroundColor: hex,
                    borderColor: sigInkColor === hex ? '#D99B26' : 'transparent',
                  }}
                  aria-label={`Ink color ${hex}`}
                />
              ))}
              <input
                type="range"
                min={1.5}
                max={6}
                step={0.5}
                value={sigWidth}
                onChange={(e) => setSigWidth(Number(e.target.value))}
                className="w-24"
                aria-label="Pen width"
              />
              <button type="button" onClick={undoSigStroke} className="bb-btn-secondary inline-flex items-center gap-1 text-xs min-h-[38px] px-2.5">
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo Stroke</span>
              </button>
              <button type="button" onClick={clearSignature} className="bb-btn-secondary text-xs min-h-[38px] px-2.5">
                Clear
              </button>
              <label className="bb-btn-secondary inline-flex items-center gap-1 text-xs min-h-[38px] px-2.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Photo</span>
                <input type="file" accept="image/*" onChange={handleUploadSignature} className="hidden" />
              </label>
              <label className="flex items-center gap-1.5 text-[11px]">
                <span>Tilt {sigTilt}°</span>
                <input
                  type="range"
                  min={-15}
                  max={15}
                  value={sigTilt}
                  onChange={(e) => setSigTilt(Number(e.target.value))}
                  className="w-20"
                />
              </label>
            </div>
          </div>

          {/* Live Card Back Engraved Seal Band Preview */}
          <div className="lg:col-span-5 p-4 rounded-xl border bg-slate-50/70 text-slate-900 flex flex-col justify-between gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                ID Card Back Seal Band
              </div>
              <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(settings.media.includeDirectorStampOnCardBack)}
                  onChange={(e) =>
                    updateSettings({
                      media: {
                        ...settings.media,
                        includeDirectorStampOnCardBack: e.target.checked,
                      },
                    })
                  }
                  className="w-4 h-4 rounded accent-[#0B3B8C]"
                />
                <span>Include Director Stamp on Card Back</span>
              </label>
            </div>
            <div className="relative bg-white/60 border-y border-[#D99B26]/70 py-3 px-2 grid grid-cols-12 gap-2 items-center min-h-[108px]">
              {/* Delicate gold L-corner ticks */}
              <span className="pointer-events-none absolute top-0 left-0 w-3 h-2 border-t-2 border-l-2 border-[#D99B26]" aria-hidden="true" />
              <span className="pointer-events-none absolute top-0 right-0 w-3 h-2 border-t-2 border-r-2 border-[#D99B26]" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-0 left-0 w-3 h-2 border-b-2 border-l-2 border-[#D99B26]" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-0 right-0 w-3 h-2 border-b-2 border-r-2 border-[#D99B26]" aria-hidden="true" />

              <div className="col-span-5 flex flex-col items-center justify-center gap-1">
                <div className="relative flex items-center justify-center gap-1.5 min-h-[70px]">
                  <span
                    className="pointer-events-none absolute w-16 h-16 rounded-full border border-[#D99B26]/20 ring-4 ring-[#0B2545]/10"
                    aria-hidden="true"
                  />
                  {settings.media.schoolStamp ? (
                    <img
                      src={settings.media.schoolStamp}
                      alt="Circular school stamp"
                      className={
                        settings.media.includeDirectorStampOnCardBack && settings.media.directorStamp
                          ? 'relative max-h-14 max-w-[46%] object-contain'
                          : 'relative max-h-16 max-w-full object-contain'
                      }
                      style={{mixBlendMode: 'multiply', opacity: 0.78, transform: 'rotate(-8deg)', filter: 'contrast(1.18)'}}
                    />
                  ) : (
                    <span className="relative text-[10px] text-slate-400">School Seal</span>
                  )}
                  {settings.media.includeDirectorStampOnCardBack && settings.media.directorStamp && (
                    <img
                      src={settings.media.directorStamp}
                      alt="Director stamp"
                      className="relative max-h-14 max-w-[46%] object-contain"
                      style={{mixBlendMode: 'multiply', opacity: 0.84}}
                    />
                  )}
                </div>
                <span className="text-[8px] font-bold tracking-[0.2em] text-[#0B2545]/70 uppercase">
                  OFFICIAL SEAL
                </span>
              </div>

              <div className="col-span-7 flex flex-col items-center justify-end min-h-[82px]">
                <div className="w-full flex items-center justify-center -mb-1.5 min-h-[54px]">
                  {settings.media.directorSignature ? (
                    <img
                      src={settings.media.directorSignature}
                      alt="Director signature"
                      className="max-h-14 max-w-full object-contain"
                      style={{mixBlendMode: 'multiply', filter: 'contrast(1.32) brightness(0.86)'}}
                    />
                  ) : (
                    <span className="text-[10px] text-slate-400">No Signature</span>
                  )}
                </div>
                <div className="w-full h-[1px] bg-gradient-to-r from-[#D99B26]/15 via-slate-500/75 to-[#D99B26]/15" />
                <div className="text-[10px] text-center text-[#0B2545] pt-1 font-bold tracking-wide">
                  {resolveDirectorSignatory(snapshot).caption}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const Slider: React.FC<{
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (v: number) => void;
}> = ({label, min, max, step = 1, value, onChange}) => (
  <label className="space-y-1 block">
    <span className="font-medium" style={{color: 'var(--text-secondary)'}}>{label}</span>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-[var(--brand-primary)]"
    />
  </label>
);
