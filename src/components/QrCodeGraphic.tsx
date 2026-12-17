import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download } from 'lucide-react';

interface QrCodeGraphicProps {
  qrToken: string;
  bookingCode: string;
  size?: number;
  showDownload?: boolean;
}

export function QrCodeGraphic({
  qrToken,
  bookingCode,
  size = 180,
  showDownload = true,
}: QrCodeGraphicProps) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    if (!qrToken) return;
    QRCode.toDataURL(qrToken, {
      width: Math.max(240, size * 2),
      margin: 2,
      color: {
        dark: '#141210',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [qrToken, size]);

  const handleDownload = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${bookingCode}-Reception-Pass-QR.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  if (!qrToken) return null;

  return (
    <div className="inline-flex flex-col items-center gap-2.5 bg-[#FFFFFF] border border-[#E6E0D6] p-3">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={`Booking QR Pass for ${bookingCode}`}
          width={size}
          height={size}
          className="block border border-[#EFEAE1]"
        />
      ) : (
        <div
          style={{ width: size, height: size }}
          className="bg-[#FAF8F5] border border-[#EFEAE1] animate-pulse"
        />
      )}
      <span className="font-mono text-[11px] font-semibold text-[#141210]">{bookingCode}</span>
      {showDownload && dataUrl && (
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold border border-[#D8D0C4] hover:border-[#141210] text-[#141210] cursor-pointer"
        >
          <Download className="w-3 h-3" />
          Download QR Pass
        </button>
      )}
    </div>
  );
}
