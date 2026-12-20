import React, {useEffect, useRef, useState} from 'react';
import jsQR from 'jsqr';
import {Camera, Flashlight, Upload, X} from 'lucide-react';
import {StudentTrackModal} from './StudentTrackModal';
import {useSchool} from '../context/SchoolContext';
import type {PublicVerificationPayload} from '../types/school';
import {DEFAULT_CLOUDFLARE_SYNC_URL} from '../utils/cloudSyncConfig';
import {
  computeVerificationBadge,
  extractTokenFromScannedText,
  isTokenBeforePurge,
  isTokenSupersededByReissue,
  parseVerificationToken,
  queryCloudPublicVerify,
  resolveLiveVerificationAgainstSnapshot,
  type LiveVerificationResolution,
} from '../utils/qrVerify';

interface Props {
  onClose: () => void;
  onVerified?: (payload: PublicVerificationPayload) => void;
}

export const QrScannerModal: React.FC<Props> = ({onClose, onVerified}) => {
  const {snapshot, settings} = useSchool();
  const [camActive, setCamActive] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [manualText, setManualText] = useState('');
  const [resolution, setResolution] = useState<LiveVerificationResolution | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [trackOpen, setTrackOpen] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamActive(false);
    setTorchOn(false);
    setTorchSupported(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const handleDecoded = async (text: string) => {
    const trimmed = text.trim();
    const token = extractTokenFromScannedText(trimmed);
    const parsed = parseVerificationToken(token);
    if (!parsed) {
      setResolution(null);
      setErrorMsg('QR code does not contain a valid Biftu Bari verification token.');
      return;
    }

    try {
      const parsedUrl = new URL(trimmed);
      const idParam = parsedUrl.searchParams.get('id')?.trim();
      if (idParam && idParam !== parsed.id) {
        setResolution(null);
        setErrorMsg('QR card ID mismatch — invalid verification token.');
        return;
      }
    } catch {
      // raw token or non-URL format handled via parsed.id
    }

    stopCamera();
    setErrorMsg('');

    // 1. Check live D1 cloud registry first when online
    const cloudData = await queryCloudPublicVerify(
      parsed.id,
      settings.cloudSync?.endpointUrl,
    );
    const localResult = resolveLiveVerificationAgainstSnapshot(parsed, snapshot);

    if (cloudData) {
      if (
        isTokenBeforePurge(parsed.iat, cloudData.demoDataPurgedAt) ||
        !cloudData.exists
      ) {
        setResolution({
          exists: false,
          payload: {...parsed, card: 'Revoked'},
          badge: {
            label: 'NOT FOUND • DELETED OR PURGED',
            tone: 'danger',
            valid: false,
          },
          detailNote: 'Verified live against Cloud D1: record deleted or purged.',
        });
        return;
      }

      const superseded = isTokenSupersededByReissue(
        parsed.iat,
        cloudData.cardIssuedEpoch,
        parsed.ver,
        cloudData.cardVersion,
      );
      const liveReg =
        cloudData.status === 'Transferred' ||
        cloudData.status === 'Withdrawn' ||
        cloudData.status === 'Graduated'
          ? cloudData.status
          : 'Active';
      const liveCard = superseded
        ? 'Revoked'
        : cloudData.cardStatus === 'Revoked' || cloudData.cardStatus === 'Expired'
          ? cloudData.cardStatus
          : 'Active';
      const badge = computeVerificationBadge(liveReg, liveCard);
      const cloudRes: LiveVerificationResolution = {
        exists: true,
        payload: {
          ...parsed,
          name: cloudData.fullName || localResult.payload.name,
          role: cloudData.role || parsed.role,
          detail: cloudData.gradeOrTitle || localResult.payload.detail,
          reg: liveReg,
          card: liveCard,
        },
        badge,
        detailNote: superseded
          ? 'Verified live against Cloud D1: a newer card version superseded this card.'
          : 'Verified live against Cloud D1 registry.',
      };
      setResolution(cloudRes);
      if (cloudRes.exists && cloudRes.badge.valid) {
        onVerified?.(cloudRes.payload);
      }
      return;
    }

    // 2. Offline fallback against local IndexedDB snapshot
    setResolution(localResult);
    if (localResult.exists && localResult.badge.valid) {
      onVerified?.(localResult.payload);
    }
  };

  const startRearCamera = async () => {
    setErrorMsg('');
    setResolution(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Camera unavailable on this device. Upload an image or paste the code.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {facingMode: {ideal: 'environment'}},
        audio: false,
      });
      streamRef.current = stream;
      setCamActive(true);

      const track = stream.getVideoTracks()[0];
      const caps = (track.getCapabilities?.() || {}) as {torch?: boolean};
      setTorchSupported(Boolean(caps.torch));

      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          scanLoop();
        }
      });
    } catch {
      setErrorMsg('Could not access rear camera. You can upload a QR image or paste the link.');
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({advanced: [{torch: next} as MediaTrackConstraintSet]});
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const scanLoop = async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) {
      rafRef.current = requestAnimationFrame(scanLoop);
      return;
    }

    // Try native BarcodeDetector first when supported
    const BarcodeDetectorCtor = (window as unknown as {
      BarcodeDetector?: new (opts?: {formats: string[]}) => {
        detect: (src: HTMLVideoElement) => Promise<Array<{rawValue?: string}>>;
      };
    }).BarcodeDetector;

    if (BarcodeDetectorCtor) {
      try {
        const detector = new BarcodeDetectorCtor({formats: ['qr_code']});
        const found = await detector.detect(video);
        if (found[0]?.rawValue) {
          handleDecoded(found[0].rawValue);
          return;
        }
      } catch {
        // fallback to jsQR below
      }
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height);
      if (code?.data) {
        handleDecoded(code.data);
        return;
      }
    }
    rafRef.current = requestAnimationFrame(scanLoop);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imgData.data, imgData.width, imgData.height);
        if (code?.data) {
          handleDecoded(code.data);
        } else {
          setErrorMsg('No QR code detected inside that image.');
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const badge = resolution?.badge ?? null;
  const result = resolution?.payload ?? null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Scan QR Code"
      onClick={() => {
        stopCamera();
        onClose();
      }}
    >
      <div
        className="bb-card w-full max-w-md rounded-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="px-5 py-3.5 border-b flex items-center justify-between"
          style={{borderColor: 'var(--border-subtle)'}}
        >
          <h3 className="font-bold text-base">Offline QR Verification Scanner</h3>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[var(--brand-soft)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={camActive ? stopCamera : startRearCamera}
              className="bb-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 text-xs"
            >
              <Camera className="w-4 h-4" />
              <span>{camActive ? 'Stop Camera' : 'Scan with Camera'}</span>
            </button>
            {camActive && torchSupported && (
              <button
                type="button"
                onClick={toggleTorch}
                className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs"
              >
                <Flashlight className="w-4 h-4" />
                <span>{torchOn ? 'Torch Off' : 'Torch On'}</span>
              </button>
            )}
            <label className="bb-btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>Upload Image</span>
              <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
            </label>
          </div>

          {camActive && (
            <div className="relative rounded-xl overflow-hidden bg-black aspect-square">
              <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
              <div className="absolute inset-8 border-2 border-white/80 rounded-2xl pointer-events-none" />
              <canvas ref={canvasRef} className="hidden" />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-medium">Or Paste Verification Link / Token</label>
            <div className="flex gap-2">
              <input
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder="e.g., https://biftu-bar.vercel.app/?verify=1&id=...&t=..."
                className="bb-input flex-1"
              />
              <button
                type="button"
                onClick={() => handleDecoded(manualText)}
                className="bb-btn-secondary text-xs"
              >
                Verify
              </button>
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs font-medium" style={{color: 'var(--status-danger-text)'}}>
              {errorMsg}
            </p>
          )}

          {result && badge && resolution && (
            <div
              className="p-4 rounded-xl border space-y-1.5 text-xs"
              style={{
                backgroundColor:
                  badge.tone === 'success'
                    ? 'var(--status-success-bg)'
                    : badge.tone === 'warning'
                      ? 'var(--status-warning-bg)'
                      : 'var(--status-danger-bg)',
                borderColor:
                  badge.tone === 'success'
                    ? 'var(--status-success-border)'
                    : badge.tone === 'warning'
                      ? 'var(--status-warning-border)'
                      : 'var(--status-danger-border)',
                color:
                  badge.tone === 'success'
                    ? 'var(--status-success-text)'
                    : badge.tone === 'warning'
                      ? 'var(--status-warning-text)'
                      : 'var(--status-danger-text)',
              }}
            >
              <div className="font-bold text-sm">{badge.label}</div>
              <div className="font-semibold text-base" style={{color: 'var(--text-primary)'}}>
                {result.name}
              </div>
              <div className="tabular-data" style={{color: 'var(--text-primary)'}}>
                {result.id} · {result.role} · {result.detail}
              </div>
              <div style={{color: 'var(--text-secondary)'}}>
                Academic Year {result.year} E.C. · {result.school}
              </div>
              <div className="pt-1 text-[11px] font-medium">{resolution.detailNote}</div>
              {result.role === 'Student' && (
                <button
                  type="button"
                  onClick={() => setTrackOpen(true)}
                  className="bb-btn-primary w-full min-h-[44px] mt-2 text-xs font-semibold"
                >
                  Track
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {trackOpen && result && result.role === 'Student' && (
        <StudentTrackModal
          initialEnrollmentCode={result.id}
          endpointUrl={settings.cloudSync?.endpointUrl || DEFAULT_CLOUDFLARE_SYNC_URL}
          offlineSnapshot={snapshot}
          onClose={() => setTrackOpen(false)}
        />
      )}
    </div>
  );
};
