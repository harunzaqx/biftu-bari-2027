import React, {useRef, useState} from 'react';
import {Camera, Upload, X} from 'lucide-react';
import {useSchool} from '../context/SchoolContext';
import {buildStampedIdentityPhoto, cropIdentityPhoto} from '../utils/imagePipeline';
import {compressImageForUpload} from '../utils/imageCompression';

interface Props {
  valueRaw?: string;
  valueStamped?: string;
  onChange: (raw: string, stamped: string) => void;
  label?: string;
}

export const IdentityPhotoCapture: React.FC<Props> = ({
  valueRaw,
  valueStamped,
  onChange,
  label = 'Identity Photo (19:23)',
}) => {
  const {settings, showToast} = useSchool();
  const [camOpen, setCamOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [sizeNote, setSizeNote] = useState('');
  const [uploadError, setUploadError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamOpen(false);
  };

  const applyImageSrc = async (src: string) => {
    setProcessing(true);
    try {
      const raw = await cropIdentityPhoto(src);
      const stamped = await buildStampedIdentityPhoto(
        raw,
        settings.media.schoolStamp,
        settings.media.schoolStampTransform,
      );
      onChange(raw, stamped);
    } catch {
      showToast('Could not process identity photo.');
    } finally {
      setProcessing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError('');
    setSizeNote('');
    setProcessing(true);
    try {
      const result = await compressImageForUpload(file, {
        kind: 'portrait',
        preserveAlpha: false,
      });
      await applyImageSrc(result.dataUrl);
      setSizeNote(result.summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not process identity photo.';
      setUploadError(msg);
      showToast(msg);
      setProcessing(false);
    }
  };

  const openSelfie = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      fallbackInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: 'user', width: {ideal: 640}, height: {ideal: 800}},
        audio: false,
      });
      streamRef.current = stream;
      setCamOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      // Permission denied or unsupported camera — fall back to capture input
      fallbackInputRef.current?.click();
    }
  };

  const captureFrame = () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 480;
    canvas.height = video.videoHeight || 600;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      setUploadError('');
      setSizeNote('');
      setProcessing(true);
      canvas.toBlob(
        async (rawBlob) => {
          try {
            if (!rawBlob) {
              await applyImageSrc(canvas.toDataURL('image/jpeg', 0.92));
              return;
            }
            const selfieFile = new File([rawBlob], 'selfie_portrait.png', {
              type: rawBlob.type || 'image/png',
            });
            const result = await compressImageForUpload(selfieFile, {
              kind: 'portrait',
              preserveAlpha: false,
            });
            await applyImageSrc(result.dataUrl);
            setSizeNote(result.summary);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Could not process captured selfie.';
            setUploadError(msg);
            showToast(msg);
            setProcessing(false);
          }
        },
        'image/png',
      );
    }
    stopCamera();
  };

  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold">{label}</label>
      <div className="flex flex-wrap items-center gap-3">
        <div
          className="w-[76px] h-[92px] rounded-xl border overflow-hidden flex items-center justify-center shrink-0 bg-white"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          {valueStamped || valueRaw ? (
            <img
              src={valueStamped || valueRaw}
              alt="Portrait preview"
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-[10px] text-slate-400 text-center px-1">
              304×368
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={processing}
            onClick={openSelfie}
            className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
          >
            <Camera className="w-4 h-4" />
            <span>{processing ? 'Processing...' : 'Take Selfie'}</span>
          </button>

          <label className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>Upload Photo</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
          </label>

          {/* Fallback mobile/webcam capture input */}
          <input
            ref={fallbackInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            capture="user"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />

          {(valueRaw || valueStamped) && (
            <button
              type="button"
              onClick={() => {
                onChange('', '');
                setSizeNote('');
                setUploadError('');
              }}
              className="min-h-[44px] px-2.5 rounded-xl text-xs font-medium hover:bg-[var(--status-danger-bg)]"
              style={{color: 'var(--status-danger-text)'}}
            >
              Remove
            </button>
          )}
        </div>
      </div>
      {sizeNote && (
        <p className="text-[11px] font-semibold text-emerald-700">{sizeNote}</p>
      )}
      {uploadError && (
        <p className="text-[11px] font-semibold text-red-600">{uploadError}</p>
      )}

      {/* Live Selfie Modal with Oval Framing Guide */}
      {camOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Take Selfie"
        >
          <div className="bb-card rounded-2xl w-full max-w-sm overflow-hidden">
            <div className="px-4 py-3 flex items-center justify-between border-b" style={{borderColor: 'var(--border-subtle)'}}>
              <h4 className="font-bold text-sm">Align Face Inside Oval</h4>
              <button
                type="button"
                onClick={stopCamera}
                aria-label="Close camera"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-[var(--brand-soft)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="relative bg-black aspect-[3/4] overflow-hidden">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
              />
              {/* Oval framing guide */}
              <div
                className="absolute inset-0 flex items-center justify-center pointer-events-none"
              >
                <div
                  className="w-[62%] h-[68%] rounded-[50%] border-2 border-dashed border-white/90"
                  style={{boxShadow: '0 0 0 9999px rgba(0,0,0,0.42)'}}
                />
              </div>
            </div>
            <div className="p-4 flex gap-2">
              <button type="button" onClick={stopCamera} className="bb-btn-secondary flex-1">
                Cancel
              </button>
              <button type="button" onClick={captureFrame} className="bb-btn-primary flex-1">
                Capture Photo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
